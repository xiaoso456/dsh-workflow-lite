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
 * 这条工具调用是不是一次任务切换（`specrune task start`）。
 *
 * **不按任务名匹配**：同一会话里任务切换只能通过 `task start`（工作流 1.4），最近一次就是
 * 当前任务。名字匹配在两种真实场景里不可靠：
 * - 裸名：`task start specrune-workflow-bridge` 对目录 `12-01-specrune-workflow-bridge`；
 * - `task rename`：目录名会变、`title` 不变。
 *
 * 所以「任意 `task start`」就是边界：它之后没有 step 时宁可回 `null`，也不把上一个任务的
 * `--step` 标到新任务上。
 */
function isTaskStart(text: string): boolean {
  return /specrune\s+task\s+start\b[^\n]*/u.test(text)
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
 * 从会话事件里找最后一次 `specrune context --mode phase --step N.N`，**以最近一次
 * `specrune task start` 为边界**（只扫边界之后的事件；边界之后没有 step 就回 `null`）。
 *
 * 只认 `tool/call` 事件（形状 `{ type: 'tool/call', data: { name, arguments } }`），且只解析
 * 命令执行工具（`bash` / `shell` / `exec`）的 `arguments.command`；消息类工具一律忽略。
 * 读不到（服务不在、会话不在、格式变了）回 `null`，调用方退回 `phase` 级高亮。
 */
export async function readCurrentStep(
  query: SessionQueryLike | undefined,
  sessionId: string | undefined,
): Promise<string | null> {
  if (query === undefined || sessionId === undefined || sessionId === '') return null
  try {
    const events = sessionEvents(await query.readSession(sessionId))
    if (events === null) return null
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] as { type?: unknown; data?: unknown }
      if (event?.type !== 'tool/call') continue
      const text = commandText(event.data)
      if (text === null) continue
      const step = stepFromText(text)
      if (step !== null) return step
      // 走到最近一次任务切换还没见到 step：之前的 step 属于别的任务。
      if (isTaskStart(text)) return null
    }
    return null
  } catch {
    return null
  }
}
