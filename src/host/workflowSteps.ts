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
 */
export interface SessionQueryLike {
  readSession(id: string): Promise<unknown>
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

/**
 * 从会话事件里收集**已触发过的步骤**（去重、按首次触发顺序），只扫**本任务**范围内的事件。
 *
 * 边界是**最近一次 `specrune task create`（1.0）**；会话里没有 create 时退回最近一次
 * `specrune task start`（恢复已有任务）。**不能只认 `task start`**：1.4 的 `task start`
 * 晚于 1.1/1.3，只认它会把这两步排除，图从 3 步缩回 2 步（R1-1）。
 *
 * 派生图按这个集合决定画哪些步骤（对话进行到哪画到哪）；顺序由调用方按 `workflow.md` 排。
 * 读不到（服务不在、会话不在、格式变了）回空数组。
 */
export async function readTriggeredSteps(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
): Promise<string[]> {
  if (query === undefined || sessionId === undefined || sessionId === '') return []
  try {
    const events = sessionEvents(await query.readSession(sessionId))
    if (events === null) return []
    const begin = taskBoundary(events) + 1
    const seen = new Set<string>()
    const steps: string[] = []
    for (let index = begin; index < events.length; index += 1) {
      const event = events[index] as { type?: unknown; data?: unknown }
      if (event?.type !== 'tool/call') continue
      const text = commandText(event.data)
      if (text === null) continue
      const step = stepFromText(text)
      if (step === null || seen.has(step)) continue
      seen.add(step)
      steps.push(step)
    }
    return steps
  } catch {
    return []
  }
}
