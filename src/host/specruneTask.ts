/**
 * dsh-workflow-lite — 消费 SpecRune 的 `specrune-task` 服务：任务出现时建**一次**派生实例，
 * 之后每次收到通知都重新读会话里已触发的步骤：图只画已触发（或按阶段补全）的步骤、状态跟着
 * 推进（图结构只随这些步骤变，当前步骤由状态表达）。
 *
 * 依赖方向：SpecRune provide、这里 inject（可选依赖）。对方不在时这段不执行，插件照常工作。
 * 派生实例只在内存里（见 `host/runs/derived.ts`）：不写图副本、不写状态文件、不占
 * `index.current[session]`。
 *
 * 图结构来自会话事件里的 `--step`（以本任务的 `task create` 为边界；没有 create 时退回
 * `task start`；子代理会话里的 `--step` 也算，见 `readTriggeredSteps`）；一步都没触发时按任务
 * 事实的 `phase` 补全已完成的步骤（finish 全部、execute 到 2.1）。状态高亮另读主会话最后
 * 一次 `--step`（`readCurrentStep`），两者互不替代：重复触发同一步、回环时「最后一次」与
 * 「首次触发顺序的最后一项」不是同一个步骤（R2-1）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/specruneTask
 */

import { realpathSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { deriveDocument, shownSteps, type TaskFact } from './deriveGraph.ts'
import type { FollowPort, FollowTask } from './followTasks.ts'
import type { DerivedRuns } from './runs/derived.ts'
import type { NodePatch, StatePatch } from './runs/runProgress.ts'
import { readCurrentStep, readTriggeredSteps, type SessionQueryLike } from './workflowSteps.ts'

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
): StatePatch | null {
  const ids = follow.steps.map((entry) => entry.id)
  if (ids.length === 0) return task.phase === 'finish' ? { status: 'done' } : null
  const nodes: Record<string, NodePatch> = {}
  if (task.phase === 'finish') {
    for (const id of ids) nodes[id] = { status: 'done' }
    return { status: 'done', nodes }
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

  const advance = (follow: FollowTask, step: string | null): void => {
    const task = follow.fact
    const patch = followPatch(follow, task, step)
    if (patch === null) return
    const signature = JSON.stringify(patch)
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
    // 派生图只画已触发的步骤；一步都没触发时按阶段补全已完成的步骤（finish 全部、execute 到
    // 2.1），避免任务完成时只剩一个汇总节点。
    const triggered = await readTriggeredSteps(deps.sessionQuery?.(), sessionId)
    const steps = shownSteps(follow.steps, triggered, task.phase)
    const document = deriveDocument({ task, steps })
    // 图结构只随已触发步骤变：同一份图不重复写实例（画布不用重排）。
    const current = deps.derived.documentOf(follow.name)
    if (current === undefined || JSON.stringify(current) !== JSON.stringify(document)) {
      deps.derived.ensure({
        workflow: follow.name,
        document,
        session: sessionId,
        cwd: task.repoRoot,
      })
    }
    // 状态高亮用「最后一次 --step」，不是触发集合的最后一项：重复触发同一步（2.2 → 2.3 →
    // 2.2）与回环（2.3 → 2.1）时两者不同（R2-1）。图结构仍用 `triggered`。
    const step = await readCurrentStep(deps.sessionQuery?.(), sessionId)
    advance({ ...follow, steps }, step)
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
