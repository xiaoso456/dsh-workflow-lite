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

/** 一步：编号（`1.1`）与标题（去掉 `[required · once]` 这类方括号标记）。 */
export interface WorkflowStep {
  id: string
  title: string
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
 * `--step` 的匹配：**必须同时有** `specrune context` 与 `--mode phase`，
 * 否则 `echo "--step 2.1"` 之类会误匹配。
 */
const STEP_COMMAND = /specrune\s+context\b[^\n]*--mode\s+phase\b[^\n]*--step\s+(\d+(?:\.\d+)?)/u

/** 从一条命令原文里取 `--step`；不匹配回 `null`。 */
export function stepFromText(text: string): string | null {
  const match = STEP_COMMAND.exec(text)
  return match === null ? null : (match[1] as string)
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
  return /specrune\s+task\s+start\b[^\n]*/u.test(text)
}

/**
 * 建任务：`specrune task create`（工作流 1.0）。派生图的触发集合以它为边界——
 * `task start` 是 1.4「激活任务」，晚于 1.1/1.3，不能当边界（R1-1）。
 */
function isTaskCreate(text: string): boolean {
  return /specrune\s+task\s+create\b[^\n]*/u.test(text)
}

/**
 * 本任务的边界事件下标：最近一次 `specrune task create`（1.0）；没有 create 时退回最近一次
 * `specrune task start`（恢复已有任务）。`-1` = 从会话开头算（没有任何任务命令）。
 *
 * **不能只认 `task start`**：1.4 的 `task start` 晚于 1.1/1.3/1.4 的 `--step`，只认它会把
 * 激活前的步骤整段排除（R1-1），也会让激活窗口的当前步骤退回 `null`（R3-1）。
 */
function taskBoundary(events: readonly unknown[]): number {
  let create = -1
  let start = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const text = commandText(event.data)
    if (text === null) continue
    if (isTaskCreate(text)) {
      create = index
      break
    }
    if (start < 0 && isTaskStart(text)) start = index
  }
  return create >= 0 ? create : start
}

/** 执行命令的工具名：只有它们的 `arguments.command` 才可能是 specrune 命令。 */
const COMMAND_TOOLS = new Set(['bash', 'shell', 'exec'])

/** 一条命令参数里的 `command` 字段。 */
function commandOf(args: unknown): string | null {
  if (typeof args !== 'object' || args === null) return null
  const command = (args as { command?: unknown }).command
  return typeof command === 'string' && command !== '' ? command : null
}

/**
 * 只从**命令执行工具**里取命令原文：`send_message` / `subagent` 的 message / prompt
 * 里出现 `specrune task start` 或 `--step 2.1` 时不能被当成真的执行过（R5-1）。
 */
function commandText(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (typeof record.name !== 'string' || !COMMAND_TOOLS.has(record.name)) return null
  const args = record.arguments
  if (typeof args === 'string') {
    try {
      return commandOf(JSON.parse(args) as unknown)
    } catch {
      return null
    }
  }
  return commandOf(args)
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
 * 读不到（服务不在、会话不在、格式变了）回 `null`。
 */
export async function readCurrentStep(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
): Promise<string | null> {
  if (query === undefined || sessionId === undefined || sessionId === '') return null
  try {
    const events = sessionEvents(await query.readSession(sessionId))
    if (events === null) return null
    const begin = taskBoundary(events) + 1
    for (let index = events.length - 1; index >= begin; index -= 1) {
      const event = events[index] as { type?: unknown; data?: unknown }
      if (event?.type !== 'tool/call') continue
      const text = commandText(event.data)
      if (text === null) continue
      const step = stepFromText(text)
      if (step !== null) return step
    }
    return null
  } catch {
    return null
  }
}

/** 一个会话的事件与它自己的任务边界（`taskBoundary` 的下标，`-1` = 没有任务命令）。 */
interface SessionLog {
  events: readonly unknown[]
  boundary: number
}

/** 读一个会话的事件与边界；读不到（服务不在、会话不在、格式变了）回 `null`。 */
async function readSessionLog(
  query: SessionQueryLike,
  sessionId: string,
): Promise<SessionLog | null> {
  try {
    const events = sessionEvents(await query.readSession(sessionId))
    return events === null ? null : { events, boundary: taskBoundary(events) }
  } catch {
    return null
  }
}

/** 事件的毫秒时间戳（`SessionEvent.time`）；没有就回 `null`。 */
function eventTime(event: unknown): number | null {
  if (typeof event !== 'object' || event === null) return null
  const time = (event as { time?: unknown }).time
  return typeof time === 'number' ? time : null
}

/**
 * 日志里**本任务**范围内的 `--step`（去重、按首次触发顺序）。
 *
 * 起点取两者中较晚的：会话自己的任务边界（`task create` / `task start`）与本任务的起点时间
 * `since`。**子代理会话一般没有自己的边界**（它不 `task create`），只有 `since` 能证明它的
 * `--step` 属于本任务；没有 `time` 的事件证明不了，一律不收。
 */
function stepsFrom(log: SessionLog, since: number | null): string[] {
  const own = log.boundary < 0 ? null : eventTime(log.events[log.boundary])
  const floor = own === null ? since : since === null ? own : Math.max(own, since)
  const seen = new Set<string>()
  const steps: string[] = []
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
    steps.push(step)
  }
  return steps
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
 * `traceSession` 返回的是该会话**有史以来**的全部 descendants，所以先用创建时间挡掉早于本任务
 * 起点的（它们只可能属于上一个任务）；挡不掉的再由 {@link stepsFrom} 按事件时间判一次。
 * 服务不在、追踪失败（会话不在、血缘成环）回空数组——主会话的步骤照常可用。
 */
async function childSessionIds(
  query: SessionQueryLike,
  sessionId: string,
  since: number | null,
): Promise<string[]> {
  if (query.traceSession === undefined) return []
  try {
    return descendantSessions(await query.traceSession(sessionId))
      .filter((child) => since === null || child.createdAt === null || child.createdAt >= since)
      .map((child) => child.id)
  } catch {
    return []
  }
}

/**
 * 从会话事件里收集**已触发过的步骤**（去重），只收**本任务**范围内的。
 *
 * 步骤分散在多个会话里：`specrune-implement` / `specrune-check` / `specrune-research` 是独立
 * 子会话，它们的 `--step` 不在主会话事件里。所以主会话之外再并上 `traceSession` 追到的
 * descendants——但只收主会话最近一次 `task create`（没有则 `task start`）之后的事件：子代理
 * 没有自己的任务边界，不按时间认领就会把上一个任务的步骤画进来（R1-1）。
 *
 * 派生图按这个集合决定画哪些步骤（对话进行到哪画到哪）；顺序由调用方按 `workflow.md` 排。
 * 读不到（服务不在、会话不在、格式变了）回空数组。
 */
export async function readTriggeredSteps(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
): Promise<string[]> {
  if (query === undefined || sessionId === undefined || sessionId === '') return []
  const main = await readSessionLog(query, sessionId)
  if (main === null) return []
  const since = main.boundary < 0 ? null : eventTime(main.events[main.boundary])
  const steps = stepsFrom(main, since)
  const children = await childSessionIds(query, sessionId, since)
  // 子会话互不依赖：一起读，别串行等（67 个 descendants 时串行是几百毫秒）。
  const logs = await Promise.all(children.map((child) => readSessionLog(query, child)))
  for (const log of logs) {
    if (log === null) continue
    for (const step of stepsFrom(log, since)) {
      if (!steps.includes(step)) steps.push(step)
    }
  }
  return steps
}
