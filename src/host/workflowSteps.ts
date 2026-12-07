/**
 * dsh-workflow-lite — 跟随 SpecRune 任务时读 `workflow.md` 的步骤列表，并从会话事件里找当前步骤。
 *
 * 纯函数 + 一个只读的会话查询适配：不碰仓储、不写盘。任何异常都退回 `null` / 空数组——
 * 跟随失败只该让高亮退回 `phase` 级别，不该让画布报错。
 *
 * @module @xiaoso/dsh-workflow-lite/host/workflowSteps
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  collectStepSignals,
  commandSegments,
  commandText,
  effectiveCwd,
  eventTime,
  fileStepOf,
  inferCompletionCriteria,
  matchesTaskRef,
  runsCommand,
  toolName,
  writtenPaths,
} from './stepSignals.ts'

/** 命令段首判断（测试与外部只认这个入口；实现在 `stepSignals.ts`）。 */
export { effectiveCwd, runsCommand }

/** 一步：编号（`1.1`）与标题（去掉 `[required · once]` 这类方括号标记）。 */
export interface WorkflowStep {
  id: string
  title: string
}

/** 一步的触发来源：主会话自己跑的，还是子代理会话（implement / check / research）跑的。 */
export type StepVia = 'main' | 'subagent'

/** 已触发的一步：编号 + 来源；同一步两处都有时主会话优先。 */
export interface TriggeredStep {
  id: string
  via: StepVia
  /**
   * 补充证据（命令 / 派发记录），不是 `--step`。
   *
   * 区分它是因为 `shownSteps` 的补全判据是「一步 `--step` 都没有」：`task create` 命令几乎
   * 每个任务都有，算成显式进度会让图永远只画 1.0、不再按阶段补全。
   */
  signal?: true
  /** 推断出来的（1.5 / 2.4）：图上标「（推断）」/「（可能回滚）」。 */
  inferred?: true
  /** 事件时间（epoch 毫秒）：判断「哪条证据更新」（P0-3）。没有时间戳的不参与。 */
  at?: number
}

/** `#### 1.1 标题 [required · once]`。 */
const STEP_HEADING = /^####\s+(\d+\.\d+)\s+(.+?)\s*$/u

/** 步骤标题里的方括号标记（`[required · once]`、`[optional]`）不是标题的一部分。 */
const STEP_MARKER = /\s*`?\[[^\]]*\]`?\s*$/u

/** 解析 `workflow.md` 里的 `#### N.N 标题`。没有步骤时回空数组。 */
export function parseWorkflowSteps(markdown: string): WorkflowStep[] {
  const steps: WorkflowStep[] = []
  const seen = new Set<string>()
  for (const line of markdown.split(/\r?\n/u)) {
    const match = STEP_HEADING.exec(line)
    if (match === null) continue
    const id = match[1] as string
    const title = (match[2] as string).replace(STEP_MARKER, '').trim()
    if (title === '' || seen.has(id)) continue
    seen.add(id)
    steps.push({ id, title })
  }
  return steps
}

/** 读 `<repoRoot>/.specrune/workflow.md` 的步骤；读不到回空数组。 */
export async function readWorkflowSteps(repoRoot: string): Promise<WorkflowStep[]> {
  try {
    return parseWorkflowSteps(await readFile(join(repoRoot, '.specrune', 'workflow.md'), 'utf8'))
  } catch {
    return []
  }
}

/**
 * `--step` 的匹配：**必须同时有** `specrune context` 与 `--mode phase`，且 `specrune` 在命令段首
 * （见 {@link runsCommand}），否则 `echo "--step 2.1"` 或写文档的 heredoc 会误匹配。
 */
const STEP_COMMAND = /^specrune\s+context\b[^\n]*--mode\s+phase\b[^\n]*--step\s+(\d+(?:\.\d+)?)/u

/** 从一条命令原文里取 `--step`；不匹配回 `null`。 */
export function stepFromText(text: string): string | null {
  for (const segment of commandSegments(text)) {
    const match = STEP_COMMAND.exec(segment)
    if (match !== null) return match[1] as string
  }
  return null
}

/**
 * 会话查询服务的最小面（`ctx.inject(['sessionQuery'])`）。
 *
 * `readSession` 的真实返回是 `SessionLogSnapshot`（`{ session, inheritedEventCount, events }`），
 * 早先的实现假设是数组；这里按 `unknown` 收，两种形状都认（见 {@link sessionEvents}）。
 *
 * `traceSession` 可选：真实服务有（返回 `SessionLineageTrace`，`descendants` 是
 * `{ session: { header: { id } }, descendants: [...] }` 的树），旧适配器没有就只读主会话。
 */
export interface SessionQueryLike {
  readSession(id: string): Promise<unknown>
  traceSession?(id: string): Promise<unknown>
}

/**
 * 这条工具调用是不是一次任务激活 / 切换（`specrune task start`，工作流 1.4）。
 *
 * **不按任务名匹配**：名字匹配在两种真实场景里不可靠——裸名
 * （`task start specrune-workflow-bridge` 对目录 `12-01-specrune-workflow-bridge`）与
 * `task rename`（目录名会变、`title` 不变）。所以只认「有 `task start` 这个动作」。
 */
function isTaskStart(text: string): boolean {
  return runsCommand(text, /^specrune\s+task\s+start\b/u)
}

/**
 * 建任务：`specrune task create`（工作流 1.0）。派生图的触发集合以它为边界——
 * `task start` 是 1.4「激活任务」，晚于 1.1/1.3，不能当边界（R1-1）。
 */
function isTaskCreate(text: string): boolean {
  return runsCommand(text, /^specrune\s+task\s+create\b/u)
}

/**
 * 派发工具 → 步骤：主会话调用这些工具，就是把该步骤交给子代理（`via: 'subagent'`）。
 *
 * `specrune_implement` 有两种含义：本任务**第一次**派它是 2.1（实现），在 `specrune_check`
 * 之后再次派它是 2.3（按审查结论修复）——与覆盖表 2.3 行一致。
 */
function delegationStep(name: string, reviewed: boolean): string | null {
  if (name === 'specrune_implement') return reviewed ? '2.3' : '2.1'
  if (name === 'specrune_check') return '2.2'
  if (name === 'specrune_research') return '1.2'
  return null
}

/** 命令类信号：主会话执行的命令对应的步骤（近似；`task create` 同时是任务边界）。 */
const COMMAND_SIGNALS: readonly { id: string; match: (text: string) => boolean }[] = [
  { id: '1.0', match: isTaskCreate },
  { id: '1.4', match: isTaskStart },
  {
    id: '3.4',
    match: (text) => runsCommand(text, /^specrune\s+task\s+(?:finish|archive)\b/u),
  },
  { id: '3.3', match: (text) => runsCommand(text, /^git\s+commit\b/u) },
]

/**
 * 本任务的边界事件下标：**被跟随任务**的 `specrune task create`（1.0）；没有匹配的 create 时
 * 退回**被跟随任务**的 `task start`（恢复已有任务）；都没有才退回最近一次 create / start。
 * `-1` = 从会话开头算（没有任何任务命令）。
 *
 * **不能永远取最近一次 create**：同一会话里继续做下一个任务后，旧任务的 create 会被新任务的
 * 覆盖——重启后打开旧任务的图只剩新任务的信号（Stage Review SR-2）。
 *
 * **不能只认 `task start`**：1.4 的 `task start` 晚于 1.1/1.3/1.4 的 `--step`，只认它会把
 * 激活前的步骤整段排除（R1-1），也会让激活窗口的当前步骤退回 `null`（R3-1）。
 */
/** create 命令里有没有可识别的任务标识（`--slug` 或 `NN-NN-` 目录名）。 */
function hasTaskRef(text: string): boolean {
  return /--slug\s|\d{2}-\d{2}-/u.test(text)
}

function taskBoundary(events: readonly unknown[], taskDir?: string): number {
  let create = -1
  let createForeign = false
  let matchedCreate = -1
  let start = -1
  let matchedStart = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const text = commandText(event.data)
    if (text === null) continue
    const matched = taskDir !== undefined && matchesTaskRef(text, taskDir)
    if (isTaskCreate(text)) {
      if (create < 0) {
        create = index
        // 有明确标识却不匹配本任务：这是别的任务的 create（本任务可能是恢复的）。
        createForeign = taskDir !== undefined && hasTaskRef(text) && !matched
      }
      if (matched && matchedCreate < 0) matchedCreate = index
      continue
    }
    if (isTaskStart(text)) {
      if (start < 0) start = index
      if (matched && matchedStart < 0) matchedStart = index
    }
  }
  if (matchedCreate >= 0) return matchedCreate
  // 恢复任务：最近 create 明确属于别的任务、而本任务的 start 匹配 → 用 start。
  if (matchedStart >= 0 && (create < 0 || createForeign)) return matchedStart
  return create >= 0 ? create : start
}

/** 本任务在会话里有没有可识别的任务命令（create/start）——没有就不按任务切范围（旧日志/无 slug）。 */
function hasTaskCommand(log: SessionLog, taskDir?: string): boolean {
  if (taskDir === undefined) return false
  for (const event of log.events) {
    const text = commandText((event as { data?: unknown })?.data)
    if (
      text !== null &&
      (isTaskCreate(text) || isTaskStart(text)) &&
      matchesTaskRef(text, taskDir)
    ) {
      return true
    }
  }
  return false
}

/** 主会话的游标（最后事件的 seq/time）：投影缓存记录「处理到哪」（J）。读不到回 `null`。 */
export async function readSessionCursor(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
  taskDir?: string,
  maxAgeMs?: number,
): Promise<{ seq: number; time: number } | null> {
  if (query === undefined || sessionId === undefined || sessionId === '') return null
  const log = await readSessionLog(query, sessionId, taskDir, maxAgeMs)
  if (log === null || log.events.length === 0) return null
  const last = log.events[log.events.length - 1] as { seq?: unknown; time?: unknown }
  return {
    seq: typeof last.seq === 'number' ? last.seq : log.events.length,
    time: typeof last.time === 'number' ? last.time : 0,
  }
}

/** 本任务范围的终点：`begin` 之后第一个不属于本任务的 `task create` / `task start`。 */
function taskEndBoundary(
  events: readonly unknown[],
  taskDir: string | undefined,
  begin: number,
): number {
  if (taskDir === undefined) return events.length
  for (let index = begin; index < events.length; index += 1) {
    const event = events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const text = commandText(event.data)
    if (text === null) continue
    if (
      (isTaskCreate(text) || isTaskStart(text)) &&
      hasTaskRef(text) &&
      !matchesTaskRef(text, taskDir)
    ) {
      return index
    }
  }
  return events.length
}

/** 会话日志的两种形状：数组（旧适配器）或 `SessionLogSnapshot`（`{ events }`）。 */
function sessionEvents(log: unknown): readonly unknown[] | null {
  if (Array.isArray(log)) return log
  if (typeof log === 'object' && log !== null) {
    const events = (log as { events?: unknown }).events
    if (Array.isArray(events)) return events
  }
  return null
}

/**
 * 从会话事件里找**本任务**最后一次 `specrune context --mode phase --step N.N`。
 *
 * 边界与 {@link readTriggeredSteps} 同一套（{@link taskBoundary}）：`task create` 优先，
 * 没有 create 时退回 `task start`。**不能只认 `task start`**：1.4 的 `task start` 之后、
 * 下一个 `--step`（2.1）之前，只认它会返回 `null`，高亮退回 `phase` 的已触发子集，
 * 把 1.1 标成当前（R3-1）。边界之后没有 step 就回 `null`，调用方退回 `phase` 级高亮。
 *
 * 只认 `tool/call` 事件（形状 `{ type: 'tool/call', data: { name, arguments } }`），且只解析
 * 命令执行工具（`bash` / `shell` / `exec`）的 `arguments.command`；消息类工具一律忽略。
 * 命令原文里 `specrune` 必须在命令段首（见 {@link stepFromText}），写文档的 heredoc 不算。
 * 读不到（服务不在、会话不在、格式变了）回 `null`。
 */
export async function readCurrentStep(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
  taskDir?: string,
): Promise<string | null> {
  const found = await readCurrentStepAt(query, sessionId, taskDir)
  return found === null ? null : found.id
}

/**
 * 同 {@link readCurrentStep}，但带事件时间（P0-3）：判断「这条 `--step` 是不是比后续子代理
 * 证据更旧」需要时间戳。
 */
export async function readCurrentStepAt(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
  taskDir?: string,
  maxAgeMs?: number,
): Promise<{ id: string; at: number } | null> {
  if (query === undefined || sessionId === undefined || sessionId === '') return null
  try {
    // 走 readSessionLog 的缓存（R1-2）；ensure 传 3 秒，打开图用默认 5 分钟。
    const log = await readSessionLog(query, sessionId, taskDir, maxAgeMs)
    if (log === null) return null
    const events = log.events
    const begin = taskBoundary(events, taskDir) + 1
    const scoped = hasTaskCommand({ events, boundary: begin - 1 }, taskDir)
    const end = scoped ? taskEndBoundary(events, taskDir, begin) : events.length
    for (let index = end - 1; index >= begin; index -= 1) {
      const event = events[index] as { type?: unknown; data?: unknown }
      if (event?.type !== 'tool/call') continue
      const text = commandText(event.data)
      if (text === null) continue
      const step = stepFromText(text)
      if (step !== null) {
        const at = eventTime(event)
        return at === null ? { id: step, at: 0 } : { id: step, at }
      }
    }
    return null
  } catch {
    return null
  }
}

/** 一个会话的事件、它自己的任务边界（`taskBoundary` 的下标，`-1` = 没有任务命令）与 cwd。 */
interface SessionLog {
  events: readonly unknown[]
  boundary: number
  cwd?: string
}

/** 会话日志缓存（按 sessionId|taskDir）：`readSession` 在 DSH 里读 5500 事件要几秒，
 * 打开图 / 列表轮询都复用同一份（2026-12-03 载入 8.5s 的根因）。 */
let logCache = new Map<string, { at: number; log: SessionLog | null }>()

/**
 * 会话事件缓存（**只按 sessionId**）：读会话 + 解析事件只做一次，任务边界（`taskBoundary`）
 * 每次按 `taskDir` 纯内存重算。同一会话里的 N 个任务（列表恢复 / 历史实例）不再读 N 次
 * 几十 MB 的会话。`events: null` = 读不出（不是空数组，{@link readSessionLog} 据此回 `null`）。
 */
let eventsCache = new Map<string, { at: number; events: readonly unknown[] | null; cwd?: string }>()
const LOG_CACHE_TTL_MS = 300_000

/** `traceSession` 缓存（同 TTL）：298 个任务 × 43 个 descendants 不重复建对象。 */
let traceCache = new Map<string, { at: number; trace: unknown }>()

/** 清会话事件 / 日志 / 血缘缓存（测试用；生产靠 TTL）。 */
export function clearSessionCache(): void {
  logCache = new Map()
  eventsCache = new Map()
  traceCache = new Map()
}

async function traceSessionCached(query: SessionQueryLike, sessionId: string): Promise<unknown> {
  const cached = traceCache.get(sessionId)
  if (cached !== undefined && Date.now() - cached.at < LOG_CACHE_TTL_MS) return cached.trace
  const trace = await query.traceSession?.(sessionId)
  traceCache.set(sessionId, { at: Date.now(), trace })
  return trace
}

/**
 * 读一个会话的事件与 cwd（按 sessionId 缓存，TTL 同 `maxAgeMs`）。读不出 / 格式不对回
 * `events: null`——**不是空数组**：调用方据此区分「会话不在」与「会话里没有事件」。
 */
async function readSessionEvents(
  query: SessionQueryLike,
  sessionId: string,
  maxAgeMs: number,
): Promise<{ at: number; events: readonly unknown[] | null; cwd?: string }> {
  const cached = eventsCache.get(sessionId)
  if (cached !== undefined && Date.now() - cached.at < maxAgeMs) return cached
  try {
    const log = await query.readSession(sessionId)
    const events = sessionEvents(log)
    const cwd = sessionCwd(log)
    const entry = { at: Date.now(), events, ...(cwd === undefined ? {} : { cwd }) }
    eventsCache.set(sessionId, entry)
    return entry
  } catch {
    const entry = { at: Date.now(), events: null }
    eventsCache.set(sessionId, entry)
    return entry
  }
}

/**
 * 读一个会话的事件与边界；读不到（服务不在、会话不在、格式变了）回 `null`。
 *
 * 事件本身按 sessionId 缓存（同一会话的多个任务只读一次），每次只按 `taskDir` 重算 boundary
 * （纯内存遍历，不读盘）。
 */
async function readSessionLog(
  query: SessionQueryLike,
  sessionId: string,
  taskDir?: string,
  maxAgeMs: number = LOG_CACHE_TTL_MS,
): Promise<SessionLog | null> {
  const key = `${sessionId}|${taskDir ?? ''}`
  const cached = logCache.get(key)
  if (cached !== undefined && Date.now() - cached.at < maxAgeMs) return cached.log
  const events = await readSessionEvents(query, sessionId, maxAgeMs)
  if (events.events === null) {
    logCache.set(key, { at: Date.now(), log: null })
    return null
  }
  const result: SessionLog = {
    events: events.events,
    boundary: taskBoundary(events.events, taskDir),
    ...(events.cwd === undefined ? {} : { cwd: events.cwd }),
  }
  logCache.set(key, { at: Date.now(), log: result })
  return result
}

/** `SessionLogSnapshot.session.cwd`（会话工作区）：解析相对路径用；没有回 `undefined`。 */
function sessionCwd(log: unknown): string | undefined {
  if (typeof log !== 'object' || log === null) return undefined
  const session = (log as { session?: unknown }).session
  if (typeof session !== 'object' || session === null) return undefined
  const cwd = (session as { cwd?: unknown }).cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/**
 * 日志里**本任务**范围内的 `--step`（去重、按首次触发顺序），带上来源。
 *
 * 起点取两者中较晚的：会话自己的任务边界（`task create` / `task start`）与本任务的起点时间
 * `since`。**子代理会话一般没有自己的边界**（它不 `task create`），只有 `since` 能证明它的
 * `--step` 属于本任务；没有 `time` 的事件证明不了，一律不收。
 */
function stepsFrom(log: SessionLog, since: number | null, via: StepVia): TriggeredStep[] {
  const own = log.boundary < 0 ? null : eventTime(log.events[log.boundary])
  const floor = own === null ? since : since === null ? own : Math.max(own, since)
  const seen = new Set<string>()
  const steps: TriggeredStep[] = []
  for (let index = log.boundary + 1; index < log.events.length; index += 1) {
    const event = log.events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const time = eventTime(event)
    if (floor !== null && (time === null || time < floor)) continue
    const text = commandText(event.data)
    if (text === null) continue
    const step = stepFromText(text)
    if (step === null || seen.has(step)) continue
    seen.add(step)
    steps.push({ id: step, via, at: time ?? undefined })
  }
  return steps
}

/**
 * 主会话里**本任务**范围内的步骤信号：`--step`、命令类信号与派发记录，按事件顺序去重。
 *
 * 与 {@link stepsFrom} 的差别：起点含边界事件本身（`task create` / `task start` 自己就是
 * 1.0 / 1.4 的信号），并且认两类非 `--step` 证据：
 * - 命令类（`via: 'main'`）：`specrune task create` → 1.0、`task start` → 1.4、
 *   `task finish` / `task archive` → 3.4、`git commit` → 3.3（近似：任何 commit 都算）；
 * - 派发记录（`via: 'subagent'`）：主会话调用 `specrune_implement` / `specrune_check` /
 *   `specrune_research`，分别对应 2.1 / 2.2 / 1.2。子代理不跑 `--step` 时，图上仍能出现
 *   这些步骤。
 *
 * 同一步在事件顺序里第一次出现决定来源：主会话自己先跑过就标 `main`，不会被后来的派发改掉。
 */
function mainStepsFrom(log: SessionLog, since: number | null, taskDir?: string): TriggeredStep[] {
  const own = log.boundary < 0 ? null : eventTime(log.events[log.boundary])
  const floor = own === null ? since : since === null ? own : Math.max(own, since)
  const steps: TriggeredStep[] = []
  /** 本任务内派过审查没有：`specrune_implement` 在它之后是 2.3（修复）。 */
  let reviewed = false
  /** 会话里能认出本任务：只有认得出才按任务切范围（SR-2）。 */
  const scoped = hasTaskCommand(log, taskDir)
  const add = (id: string, via: StepVia, signal?: true, at?: number): void => {
    const index = steps.findIndex((entry) => entry.id === id)
    if (index >= 0) {
      // 同一步先被命令信号占住、后来真的跑了 `--step`：升级成显式进度，补全判据才准。
      if (signal !== true && steps[index]?.signal === true) {
        steps[index] = at === undefined ? { id, via } : { id, via, at }
      }
      return
    }
    steps.push({
      id,
      via,
      ...(signal === true ? { signal: true as const } : {}),
      ...(at === undefined ? {} : { at }),
    })
  }
  for (let index = Math.max(0, log.boundary); index < log.events.length; index += 1) {
    const event = log.events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const time = eventTime(event)
    if (floor !== null && (time === null || time < floor)) continue
    // review.md 写入（主会话写 Verdict / 子代理写报告）也是审查证据：之后 implement → 2.3。
    if (
      taskDir !== undefined &&
      writtenPaths(event).some(
        (path) =>
          fileStepOf(path, taskDir, effectiveCwd(commandText(event.data), log.cwd)) === '2.2',
      )
    ) {
      reviewed = true
    }
    const name = toolName(event.data)
    const delegated = name === null ? null : delegationStep(name, reviewed)
    if (delegated !== null) {
      if (name === 'specrune_check') reviewed = true
      add(delegated, 'subagent', true, time ?? undefined)
      continue
    }
    const text = commandText(event.data)
    if (text === null) continue
    // 下一个任务的 create / start：本任务的范围到此为止（旧任务的图不该串进新任务的步骤，SR-2）。
    if (
      scoped &&
      taskDir !== undefined &&
      (isTaskCreate(text) || isTaskStart(text)) &&
      hasTaskRef(text) &&
      !matchesTaskRef(text, taskDir)
    ) {
      break
    }
    for (const signal of COMMAND_SIGNALS) {
      if (signal.match(text)) add(signal.id, 'main', true, time ?? undefined)
    }
    const step = stepFromText(text)
    if (step !== null) {
      // 显式 `--step 2.2` 也算审查过：之后 implement → 2.3。
      if (step === '2.2') reviewed = true
      add(step, 'main', undefined, time ?? undefined)
    }
  }
  return steps
}

/** 子代理活跃的默认窗口：最近 2 分钟内有过工具调用（子代理每轮都会调工具）。 */
export const SUBAGENT_WINDOW_MS = 2 * 60 * 1000

/**
 * 当前会话的 descendants 里有没有**近期活动**的子代理。
 *
 * 子代理（implement / check / research）实际不跑 `--step`，但一定会调工具；窗口内最近的
 * `tool/call` 是「它还在干活」的可靠近似。只读 descendants 的事件，不读主会话自己——主会话
 * 自己执行时不误标。服务不在、追踪失败、没有 descendants、子会话读不到都回 `false`。
 *
 * 只看**本任务**范围内：`traceSession` 返回的是有史以来全部 descendants，上一个任务派的子代理
 * 近期还在跑（或被复用）时不能算到新任务头上——用**被跟随任务**的边界（`task create`，
 * 没有则 `task start`；认不出时回退最近一次）的 `time` 过滤。窗口是启发式：子代理跑完后的 `windowMs` 内仍会算活跃
 * （见 design.md 的取舍；窗口取 2 分钟，子代理每轮都会调工具）。
 */
export async function subagentActive(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
  windowMs: number = SUBAGENT_WINDOW_MS,
  taskDir?: string,
  maxAgeMs?: number,
): Promise<boolean> {
  if (query === undefined || sessionId === undefined || sessionId === '') return false
  if (query.traceSession === undefined) return false
  // 本任务的边界时间：上一个任务的子代理活动不算（R1-3）。
  const main = await readSessionLog(query, sessionId, taskDir, maxAgeMs)
  if (main === null) return false
  const since = main.boundary < 0 ? null : eventTime(main.events[main.boundary])
  let children: { id: string; createdAt: number | null }[]
  try {
    children = descendantSessions(await query.traceSession(sessionId))
  } catch {
    return false
  }
  if (children.length === 0) return false
  const floor = Date.now() - windowMs
  const logs = await Promise.all(
    children.map(async (child) => {
      try {
        return sessionEvents(await query.readSession(child.id))
      } catch {
        return null
      }
    }),
  )
  for (const events of logs) {
    if (events === null) continue
    for (const event of events) {
      if ((event as { type?: unknown })?.type !== 'tool/call') continue
      const time = eventTime(event)
      if (time === null) continue
      if (since !== null && time < since) continue
      if (time >= floor) return true
    }
  }
  return false
}

/** 血缘节点里的会话：`SessionRecord.header` 的 `id` 与 `createdAt`。 */
function lineageSession(session: unknown): { id: string; createdAt: number | null } | null {
  if (typeof session !== 'object' || session === null) return null
  const header = (session as { header?: unknown }).header
  if (typeof header !== 'object' || header === null) return null
  const { id, createdAt } = header as { id?: unknown; createdAt?: unknown }
  if (typeof id !== 'string' || id === '') return null
  return { id, createdAt: typeof createdAt === 'number' ? createdAt : null }
}

/** `traceSession` 返回的 descendants 树里的全部会话（深度优先、按 id 去重）。 */
function descendantSessions(trace: unknown): { id: string; createdAt: number | null }[] {
  const found = new Map<string, { id: string; createdAt: number | null }>()
  const walk = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes as ({ session?: unknown; descendants?: unknown } | null)[]) {
      const session = lineageSession(node?.session)
      if (session !== null && !found.has(session.id)) found.set(session.id, session)
      walk(node?.descendants)
    }
  }
  walk((trace as { descendants?: unknown } | null)?.descendants)
  return [...found.values()]
}

/**
 * 本任务派出去的子代理会话 id。
 *
 * `traceSession` 返回的是该会话**有史以来**的全部 descendants；不按 `createdAt` 预过滤——
 * 子代理会话可能跨任务复用（继续同一个 implement 子代理），创建时间早于本任务边界不代表
 * 它没有本任务的活动，归属由 {@link stepsFrom} 的事件时间判。
 * 服务不在、追踪失败（会话不在、血缘成环）回空数组——主会话的步骤照常可用。
 */
async function childSessionIds(query: SessionQueryLike, sessionId: string): Promise<string[]> {
  if (query.traceSession === undefined) return []
  try {
    // 不复用 createdAt 预过滤：子代理会话可能跨任务复用（如继续同一个 implement 子代理），
    // createdAt 早于本任务边界不代表它没有本任务的活动——由 stepsFrom 的事件时间 `since` 兜底。
    const trace = await traceSessionCached(query, sessionId)
    return descendantSessions(trace).map((child) => child.id)
  } catch {
    return []
  }
}

/**
 * 从会话事件里收集**已触发过的步骤**（去重），只收**本任务**范围内的，并记下来源。
 *
 * 步骤分散在多个会话里：`specrune-implement` / `specrune-check` / `specrune-research` 是独立
 * 子会话，它们的 `--step` 不在主会话事件里。所以主会话之外再并上 `traceSession` 追到的
 * descendants——但只收**被跟随任务**的 `task create`（没有则 `task start`；认不出时回退最近一次）
 * 之后、下一个任务开始之前的事件：子代理
 * 没有自己的任务边界，不按时间认领就会把上一个任务的步骤画进来（R1-1）。
 *
 * 主会话除 `--step` 外还认两类非 `--step` 证据（见 {@link mainStepsFrom}）：命令类信号与
 * 派发记录。子代理不跑 `--step` 时，派了 `specrune_check` 图上也会出现 2.2。
 *
 * 来源按会话分：主会话命中的标 `main`，子会话与派发记录标 `subagent`；同一步两处都有时先到
 * 的优先（主会话的 `--step` 先收集，子会话只补缺）。派生图据此给子代理跑的步骤加标记。
 *
 * 派生图按这个集合决定画哪些步骤（对话进行到哪画到哪）；顺序由调用方按 `workflow.md` 排。
 * 读不到（服务不在、会话不在、格式变了）回空数组。
 */
/** 往触发集合里补一步：同 id 已有就不动（先到的主会话 / 显式信号优先）。 */
function pushStep(steps: TriggeredStep[], step: TriggeredStep): void {
  const index = steps.findIndex((known) => known.id === step.id)
  if (index < 0) {
    steps.push(step)
    return
  }
  // 先到的没有事件时间、后来的有：补上（甘特条要真实区间）。来源 / 信号标记保留先到的——
  // 主会话先命中时不该被子代理的 `--step` 改写成 `subagent`（R1-2 的另一半语义不变）。
  const known = steps[index] as TriggeredStep
  if (known.at === undefined && step.at !== undefined) {
    steps[index] = { ...known, at: step.at }
  }
}

export async function readTriggeredSteps(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
  taskDir?: string,
  options: { skipChildren?: boolean; maxAgeMs?: number; requireScoped?: boolean } = {},
): Promise<TriggeredStep[]> {
  if (query === undefined || sessionId === undefined || sessionId === '') return []
  const main = await readSessionLog(query, sessionId, taskDir, options.maxAgeMs)
  if (main === null) return []
  // 会话里没有**本任务**的 create / start 时，`hasTaskCommand` 为假，下面的边界会回退到整段会话——
  // 那会把**别的任务**的 `--step` 时间当成本任务的（历史实例显示别的任务的耗时）。
  // 调用方要「只信本任务的记录」时传 `requireScoped`：认不出就返回空。
  if (options.requireScoped === true && !hasTaskCommand(main, taskDir)) return []
  const since = main.boundary < 0 ? null : eventTime(main.events[main.boundary])
  const steps = mainStepsFrom(main, since, taskDir)
  // 文件写入 / 技能 / add-context：agent 做事时必然留下的痕迹（不依赖 --step）。
  for (const signal of collectStepSignals(main, since, 'main', taskDir)) pushStep(steps, signal)
  // 1.5 完成标准：任务已 **task start**（1.4）才推断——planning 期（只有 task create）不报。
  if (
    taskDir !== undefined &&
    steps.some((step) => step.id === '1.4') &&
    (await inferCompletionCriteria(taskDir))
  ) {
    pushStep(steps, { id: '1.5', via: 'main', inferred: true })
  }
  // 打开图（graph/load）只要主会话的信号：43 个子代理会话读起来要几秒，会把图卡在「加载中」。
  if (options.skipChildren === true) return steps
  const children = await childSessionIds(query, sessionId)
  // 子会话互不依赖：一起读，别串行等（67 个 descendants 时串行是几百毫秒）。
  const logs = await Promise.all(
    children.map((child) => readSessionLog(query, child, taskDir, options.maxAgeMs)),
  )
  for (const log of logs) {
    if (log === null) continue
    // 子代理的 write/edit/skill/bash 同样算（文件信号标 subagent）。
    for (const signal of collectStepSignals(log, since, 'subagent', taskDir))
      pushStep(steps, signal)
    for (const step of stepsFrom(log, since, 'subagent')) pushStep(steps, step)
  }
  return steps
}
