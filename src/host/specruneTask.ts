/**
 * dsh-workflow-lite — 消费 SpecRune 的 `specrune-task` 服务：任务出现时建**一次**派生实例，
 * 之后每次收到通知都重新读会话里已触发的步骤：图只画有证据的步骤、状态跟着
 * 推进（图结构只随这些步骤变，当前步骤由状态表达）。
 *
 * 依赖方向：SpecRune provide、这里 inject（可选依赖）。对方不在时这段不执行，插件照常工作。
 * 派生实例只在内存里（见 `host/runs/derived.ts`）：不写图副本、不写状态文件、不占
 * `index.current[session]`。
 *
 * 图结构来自会话事件里的 `--step`（以本任务的 `task create` 为边界；没有 create 时退回
 * `task start`；子代理会话里的 `--step` 也算，见 `readTriggeredSteps`）；一步都没触发时按任务
 * 事实的 `phase` 只画该阶段第一步（plan→1.1、execute→2.1、finish→3.4）。状态高亮另读主会话最后
 * 一次 `--step`（`readCurrentStep`），两者互不替代：重复触发同一步、回环时「最后一次」与
 * 「首次触发顺序的最后一项」不是同一个步骤（R2-1）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/specruneTask
 */

import { realpathSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { deriveDocument, markActiveStep, shownSteps, type TaskFact } from './deriveGraph.ts'
import type { FollowPort, FollowTask } from './followTasks.ts'
import type { DerivedRuns } from './runs/derived.ts'
import type { NodePatch, StatePatch } from './runs/runProgress.ts'
import {
  readCurrentStep,
  readTriggeredSteps,
  type SessionQueryLike,
  subagentActive,
  type TriggeredStep,
} from './workflowSteps.ts'

/** `specrune-task` 服务的最小面（同进程服务，不是 import 对方的代码）。 */
export interface SpecruneTaskServiceLike {
  currentTask(sessionId: string): Promise<TaskFact | null>
  /**
   * 订阅任务切换。`sessionId` 传 `'*'` = 订阅所有会话（画布不知道有哪些会话）。
   * 回调第二个参数是会话 id（通配订阅时用它建实例）。
   */
  onTaskChange(
    sessionId: string,
    cb: (task: TaskFact | null, sessionId: string) => void,
  ): () => void
}

export interface FollowDeps {
  /** 派生实例（进程内，不落盘）。 */
  derived: DerivedRuns
  follow: FollowPort
  /** 会话查询（可选）：能读到 `--step` 就精确到步骤。 */
  sessionQuery?: () => SessionQueryLike | undefined
  warn: (message: string) => void
}

/** 已经跟上的实例：图名 → 上次写过的状态签名（同一份状态不重复写）。 */
interface Tracked {
  applied: string
}
/** 两个任务目录是不是同一个（`workspaceRegistry` 的 realpath 与 assemble 的 cwd 可能差符号链接）。 */
function sameDir(left: string, right: string): boolean {
  if (left === right) return true
  try {
    return realpathSync(left) === realpathSync(right)
  } catch {
    return false
  }
}

/** `phase` → 该阶段第一个步骤的编号前缀（找不到就退回第一个步骤）。 */
const PHASE_PREFIX: Record<'plan' | 'execute', string> = { plan: '1.', execute: '2.' }

/** 按 `phase` 挑一个代表步骤：`finish` 不挑（整张图结束）。 */
function phaseStep(ids: readonly string[], phase: TaskFact['phase']): string | null {
  if (phase === 'finish') return null
  const candidates = ids.filter((id) => id.startsWith(PHASE_PREFIX[phase]))
  // `1.0 Create task` 对任何已存在的任务都已完成，plan 阶段从 1.1 起。
  if (phase === 'plan') {
    const afterCreate = candidates.find((id) => id !== '1.0')
    if (afterCreate !== undefined) return afterCreate
  }
  return candidates[0] ?? ids[0] ?? null
}

/** 触发集合里最近一次派发记录的目标步骤（事件顺序里最后一个子代理补充信号）。 */
function lastDelegatedStep(triggered: readonly TriggeredStep[]): string | null {
  for (let index = triggered.length - 1; index >= 0; index -= 1) {
    const entry = triggered[index]
    if (entry !== undefined && entry.signal === true && entry.via === 'subagent') return entry.id
  }
  return null
}

/**
 * 按当前步骤 / 阶段算出一次状态改动。`null` = 不标（只画）。
 *
 * 有 `step` 时精确到步骤：之前的步骤标 `done`、当前标 `running`；没有就按 `phase`
 * 落到该阶段第一个步骤；任务完成时整张图标 `done`。
 */
export function followPatch(
  follow: Pick<FollowTask, 'steps'>,
  task: Pick<TaskFact, 'phase'>,
  step: string | null,
  inferred = false,
): StatePatch | null {
  const ids = follow.steps.map((entry) => entry.id)
  if (ids.length === 0) return task.phase === 'finish' ? { status: 'done' } : null
  const nodes: Record<string, NodePatch> = {}
  if (task.phase === 'finish') {
    for (const id of ids) nodes[id] = { status: 'done' }
    return { status: 'done', nodes }
  }
  // 没有显式 `--step` / 活跃派发时（inferred）：触发集合本身是「做过的步骤」——全部 done，
  // 不再把 phase 的第一步标 running（否则 2.2 审查做完了还显示「还没开始」）。
  if (inferred) {
    for (const id of ids) nodes[id] = { status: 'done' }
    return { status: 'running', nodes }
  }
  const current = step !== null && ids.includes(step) ? step : phaseStep(ids, task.phase)
  if (current === null) return null
  const at = ids.indexOf(current)
  ids.forEach((id, index) => {
    if (index < at) nodes[id] = { status: 'done' }
    else if (index === at) nodes[id] = { status: 'running' }
  })
  return { status: 'running', nodes }
}

/**
 * 接线：`ctx.inject(['specrune-task'])` 订阅所有会话的任务变化。
 *
 * 每次通知都重新读已触发的步骤（SpecRune 每轮 assemble 都会推一次最新事实）：
 * `readSession` 是低频调用（每轮每个相关会话一次），换来的是同 phase 内步骤推进也能跟上。
 * 同一个图只 ensure 一次实例（内存里复用），图结构变了才换 document，状态只在 patch 变化时写。
 */
export function registerSpecruneFollow(ctx: Context, deps: FollowDeps): void {
  /** 图名 → 上次写过的状态签名。 */
  const tracked = new Map<string, Tracked>()
  /** 会话 → 它当前跟随的图名（任务消失时用来清理内存实例）。 */
  const followedBySession = new Map<string, string>()

  /** 会话离开任务：删掉它跟的那张图的派生实例（内存里，`run/list` 不再列）。 */
  const forget = (sessionId: string): void => {
    const name = followedBySession.get(sessionId)
    if (name === undefined) return
    followedBySession.delete(sessionId)
    tracked.delete(name)
    deps.derived.remove(name)
  }

  const advance = (follow: FollowTask, step: string | null, inferred = false): void => {
    const task = follow.fact
    const patch = followPatch(follow, task, step, inferred)
    if (patch === null) return
    // 签名 = 图名 + patch：同一张图里 patch 变了才写。
    // （键已经是图名，图名进签名只是让签名自描述；真正防「新实例被旧签名挡住」的是下面
    // 实例不存在时的 `tracked.delete`。）
    const signature = JSON.stringify({ workflow: follow.name, patch })
    const record = tracked.get(follow.name) ?? { applied: '' }
    if (record.applied === signature) return
    if (!deps.derived.apply(follow.name, patch)) return
    record.applied = signature
    tracked.set(follow.name, record)
  }

  const ensure = async (task: TaskFact, sessionId: string): Promise<void> => {
    // 指针失效：不建也不推；任务修好后下一轮通知会重新 ensure（内存实例留着不占盘）。
    if (task.stale) return
    // 图名由扫描任务目录分配（冲突加目录名后缀）：按 taskDir 认领，保证与 graph/list 一致。
    const index = await deps.follow.index()
    const found = index.tasks.find((entry) => sameDir(entry.fact.taskDir, task.taskDir))
    if (found === undefined) return
    followedBySession.set(sessionId, found.name)
    // 用这次送来的最新事实（phase 可能已经变了），扫描结果只提供图名与步骤表。
    const follow: FollowTask = { ...found, fact: task }
    const query = deps.sessionQuery?.()
    // 派生图只画有证据的步骤（`--step` / 命令 / 派发记录）；一步证据都没有时只画该阶段第一步，
    // 不按阶段补全。
    const triggered = await readTriggeredSteps(query, sessionId, task.taskDir)
    const base = shownSteps(follow.steps, triggered, task.phase)
    // 当前步骤与子代理活跃并行读：两者都只读会话事件，互不依赖。
    const [step, active] = await Promise.all([
      readCurrentStep(query, sessionId, task.taskDir),
      subagentActive(query, sessionId, undefined, task.taskDir),
    ])
    // 当前步骤：主会话最后一次 `--step` > 最近一次派发记录 > phase 推断。状态高亮与「[子代理]」
    // 标记用同一个当前步骤，两处不会各指一步。
    const ids = base.map((entry) => entry.id)
    const own = step !== null && ids.includes(step) ? step : null
    // 派发记录只在子代理仍活跃时当作「当前步骤」；子代理结束后它是已完成的证据（走 inferred）。
    const delegated = active ? lastDelegatedStep(triggered) : null
    const current =
      own ??
      (delegated !== null && ids.includes(delegated) ? delegated : phaseStep(ids, task.phase))
    const inferred = own === null && delegated === null
    // 主会话自己 `--step` 跑的步骤不标子代理；只有「当前步骤是 phase / 派发记录推断出来的、
    // 且子代理活跃」时才加活跃标记。子代理结束后（不再活跃）标记自然消失。
    const steps = active && own === null ? markActiveStep(base, current) : base
    const document = deriveDocument({ task, steps })
    // 图结构只随已触发步骤变：同一份图不重复写实例（画布不用重排）。
    const currentDocument = deps.derived.documentOf(follow.name)
    if (
      currentDocument === undefined ||
      JSON.stringify(currentDocument) !== JSON.stringify(document)
    ) {
      // 实例不存在（第一次 ensure 或已被回收）：旧的状态签名对新实例不成立，清掉。
      if (currentDocument === undefined) tracked.delete(follow.name)
      deps.derived.ensure({
        workflow: follow.name,
        document,
        session: sessionId,
        cwd: task.repoRoot,
      })
    }
    // 状态高亮用当前步骤（与标记同源），不是触发集合的最后一项：重复触发同一步
    // （2.2 → 2.3 → 2.2）与回环（2.3 → 2.1）时两者不同（R2-1）。图结构仍用 `triggered`。
    advance({ ...follow, steps }, current, inferred)
  }

  // `specrune-task` 不在 DSH 的服务类型表里（它是 SpecRune 自己的服务名），
  // 走可选的 ctx.inject；对方不在时这段不执行。
  const inject = ctx.inject.bind(ctx) as unknown as (
    names: string[],
    cb: (inner: Context) => void,
  ) => void
  inject(['specrune-task'], (inner) => {
    const service = inner.get('specrune-task') as SpecruneTaskServiceLike | undefined
    if (service === undefined) return
    inner.effect(() => {
      const off = service.onTaskChange('*', (task, sessionId) => {
        if (task === null) {
          forget(sessionId)
          return
        }
        void ensure(task, sessionId).catch((error: unknown) => {
          deps.warn(`跟随任务失败：${error instanceof Error ? error.message : String(error)}`)
        })
      })
      return off
    }, 'workflow-lite: specrune-task follow')
  })
}
