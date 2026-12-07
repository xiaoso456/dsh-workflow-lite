/**
 * dsh-workflow-lite — 从**工具调用留下的痕迹**推断 SpecRune 步骤（不依赖 agent 跑 `--step`）。
 *
 * agent 做事的工具调用不可避免：写 `prd.md` 就是需求探索、写 manifests 就是配置上下文、
 * 调 `specrune-break-loop` 就是调试复盘。这里把它们映射成步骤信号，由
 * `workflowSteps.readTriggeredSteps` 合并进触发集合（不改 SpecRune 核心 / 技能）。
 *
 * 纯函数为主 + 一个读任务文件做 1.5 推断的异步函数；任何异常都退回「没有信号」，不抛。
 *
 * @module @xiaoso/dsh-workflow-lite/host/stepSignals
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'

/** 步骤来源（与 `workflowSteps.StepVia` 结构一致；不 import 它，避免循环依赖）。 */
export type SignalVia = 'main' | 'subagent'

/** 一条推断出来的步骤信号。 */
export interface StepSignal {
  id: string
  via: SignalVia
  /** 补充证据（文件/技能/命令）：不是显式 `--step`，`shownSteps` 的 explicit 判定不看它。 */
  signal?: true
  /** 推断（1.5 / 2.4）：图上标「（推断）」/「（可能回滚）」。 */
  inferred?: true
  /** 事件时间（epoch 毫秒）：判断「哪条证据更新」（P0-3）。 */
  at?: number
}

/** 一个会话的事件与任务边界（`workflowSteps.SessionLog` 的结构面）。 */
export interface StepSignalLog {
  events: readonly unknown[]
  boundary: number
  /** 会话 cwd：解析相对路径用（`tool/call.arguments.file_path` 可能是相对路径）。 */
  cwd?: string
}

/** 写文件的工具：`write` / `edit` / `apply_patch`。 */
const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])

/** 事件的毫秒时间戳；没有回 `null`。 */
export function eventTime(event: unknown): number | null {
  if (typeof event !== 'object' || event === null) return null
  const time = (event as { time?: unknown }).time
  return typeof time === 'number' ? time : null
}

/** create/start 命令里有没有可识别的任务标识（`--slug` 或 `NN-NN-` 目录名）。 */
function hasTaskRef(text: string): boolean {
  return /--slug\s|\d{2}-\d{2}-/u.test(text)
}

/** 本任务在会话里有没有可识别的任务命令（create/start）——没有就不按任务切范围。 */
function hasTaskCommand(log: StepSignalLog, taskDir: string | undefined): boolean {
  if (taskDir === undefined) return false
  for (const event of log.events) {
    const text = commandText((event as { data?: unknown })?.data)
    if (
      text !== null &&
      runsCommand(text, /^specrune\s+task\s+(?:create|start)\b/u) &&
      matchesTaskRef(text, taskDir)
    ) {
      return true
    }
  }
  return false
}

/** 命令里有没有提到这个任务（完整目录名，或去掉 `NN-NN-` 日期前缀的裸名/slug）。 */
export function matchesTaskRef(text: string, taskDir: string): boolean {
  const name = basename(taskDir)
  if (name !== '' && text.includes(name)) return true
  const bare = name.replace(/^\d+-\d+-/u, '')
  return bare !== '' && bare !== name && text.includes(bare)
}

/** 一条工具调用事件里的工具名；没有回 `null`。 */
export function toolName(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const name = (data as { name?: unknown }).name
  return typeof name === 'string' && name !== '' ? name : null
}

/** 执行命令的工具名：只有它们的 `arguments.command` 才可能是命令。 */
const COMMAND_TOOLS = new Set(['bash', 'shell', 'exec'])

/** 工具调用的 `arguments`（字符串 JSON 或对象）；读不出来回 `null`。 */
export function toolArguments(data: unknown): Record<string, unknown> | null {
  if (typeof data !== 'object' || data === null) return null
  const args = (data as { arguments?: unknown }).arguments
  if (typeof args === 'string') {
    try {
      const parsed = JSON.parse(args) as unknown
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  return typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : null
}

/** 只从命令执行工具里取命令原文（消息类工具里的命令不算执行过）。 */
export function commandText(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (typeof record.name !== 'string' || !COMMAND_TOOLS.has(record.name)) return null
  const args = toolArguments(data)
  const command = args?.command
  return typeof command === 'string' && command !== '' ? command : null
}

/**
 * 写入发生时的工作目录：bash 命令常带 `cd <dir> &&`（或换行、`;`）前缀，
 * 之后的重定向相对路径要按那个目录解析，否则 `cd <任务目录>\n cat > prd.md` 会把
 * `prd.md` 解析到会话根下、`1.1` 丢失。只认命令**开头**连续的 `cd`。
 */
export function effectiveCwd(command: string | null, base: string | undefined): string | undefined {
  if (command === null || base === undefined || base === '') return base
  let dir = base
  for (const raw of command.split(/&&|;|\n/u)) {
    const part = raw.trim()
    const m = /^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/u.exec(part)
    if (m === null) break
    const target = m[1] ?? m[2] ?? m[3]
    // `cd -` 回上一个目录，静态求不出来：保守起见保持当前 dir（不更新）。
    if (target === undefined || target === '-') continue
    dir = isAbsolute(target) ? target : resolve(dir, target)
  }
  return dir
}

/** `arguments` 里的字符串字段；没有回 `null`。 */
function stringArgument(data: unknown, key: string): string | null {
  const value = toolArguments(data)?.[key]
  return typeof value === 'string' && value !== '' ? value : null
}

/** 去掉 heredoc 内容：`cat > f <<'EOF' … EOF` 只留 `cat > f `。 */
function stripHeredocs(text: string): string {
  const kept: string[] = []
  let marker: string | null = null
  for (const line of text.split('\n')) {
    if (marker !== null) {
      if (line.trim() === marker) marker = null
      continue
    }
    const match = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/u.exec(line)
    if (match === null) {
      kept.push(line)
      continue
    }
    marker = match[1] as string
    kept.push(line.slice(0, match.index))
  }
  return kept.join('\n')
}

/**
 * 去掉 **`cat` / `tee` / `echo` / `printf` 的 heredoc 正文**（文档内容），保留 `python3` / `node`
 * 的 heredoc 正文（那是脚本，要扫 `open(...)`）。
 */
function stripDocumentHeredocs(text: string): string {
  const kept: string[] = []
  let marker: string | null = null
  for (const line of text.split('\n')) {
    if (marker !== null) {
      if (line.trim() === marker) marker = null
      continue
    }
    const match =
      /^\s*(?:cat|tee|echo|printf)\b[^\n]*?<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/u.exec(line)
    if (match === null) {
      kept.push(line)
      continue
    }
    marker = match[1] as string
    kept.push(line.slice(0, line.indexOf('<<')))
  }
  return kept.join('\n')
}

/** 去掉引号内的内容：`echo "specrune task add-context"` 不算执行过。 */
function unquoted(text: string): string {
  return text.replace(/'(?:[^'\\]|\\.)*'/gu, "''").replace(/"(?:[^"\\]|\\.)*"/gu, '""')
}

/** 命令按 `&&` / `||` / `;` / `|` / 换行切段（清洗 heredoc 与引号后）。 */
export function commandSegments(text: string): string[] {
  return unquoted(stripHeredocs(text))
    .split(/&&|\|\||[;|\n]/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
}

/** 命令里有没有一段真的以这个子命令开头。 */
export function runsCommand(text: string, pattern: RegExp): boolean {
  return commandSegments(text).some((segment) => pattern.test(segment))
}

/** 路径归一：绝对路径直接用；相对路径按会话 cwd 解析；解析不了回 `null`。 */
function normalizePath(path: string, cwd: string | undefined): string | null {
  if (isAbsolute(path)) return resolve(path)
  if (cwd === undefined || cwd === '') return null
  return resolve(cwd, path)
}

/**
 * 一次文件写入对应的步骤（acceptance：prd 首次写 → 1.1 / manifests → 1.3 / review → 2.2 /
 * `.specrune/spec/**` → 3.2）。路径按 `cwd` 归一后与 `taskDir` 比对。
 */
export function fileStepOf(path: string, taskDir: string, cwd?: string): string | null {
  const full = normalizePath(path, cwd)
  if (full === null) return null
  const task = resolve(taskDir)
  // 任务归档后 `taskDir` 变成 `.specrune/tasks/archive/<月>/<名>`，而会话里记录的写入路径还是
  // **归档前**的 `.specrune/tasks/<名>/…`——精确比较对不上，1.1/1.3/2.2 这些文件信号就全丢了
  //（图上缺步骤、资源卡变孤立）。按**任务目录名**兜底：路径以 `<名>/<文件>` 结尾、且确实在
  // `.specrune/tasks/` 下，就算这个任务的文件。名字前的要求防住别的项目的同名文件。
  const taskName = basename(task)
  const underTasks = (file: string): boolean => {
    if (taskName === '' || taskName === '.' || taskName === '..') return false
    if (!full.endsWith(`${sep}${taskName}${sep}${file}`)) return false
    const parts = full.split(sep)
    return parts.includes('.specrune') && parts.includes('tasks')
  }
  if (full === resolve(task, 'prd.md') || underTasks('prd.md')) return '1.1'
  if (
    full === resolve(task, 'implement.jsonl') ||
    full === resolve(task, 'check.jsonl') ||
    underTasks('implement.jsonl') ||
    underTasks('check.jsonl')
  )
    return '1.3'
  if (full === resolve(task, 'review.md') || underTasks('review.md')) return '2.2'
  const specRoot = specRootOf(task)
  if (specRoot !== null && (full === specRoot || full.startsWith(`${specRoot}${sep}`))) return '3.2'
  // 源码/配置文件的写入 = 实现活动（2.1；review 后由调用方改判 2.3）。
  // **不要求在本任务仓库内**：实现常改相邻仓库（如 workflow-lite）；排除 `.specrune/`、
  // 任务目录、非源码扩展名即可——避免把日志/图片/任务文件误报。
  if (full.includes(`${sep}.specrune${sep}`)) return null
  if (full === task || full.startsWith(`${task}${sep}`)) return null
  return SOURCE_EXTENSIONS.has(extname(full).toLowerCase()) ? '2.1' : null
}

/** 源码/配置文件的扩展名：只有这些写入才当「实现活动」。 */
const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.go',
  '.py',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.scala',
  '.sh',
  '.bash',
  '.zsh',
  '.css',
  '.scss',
  '.less',
  '.html',
  '.vue',
  '.svelte',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
])

/** 从任务目录向上找 `.specrune`，返回它的父目录（仓库根）。 */
/**
 * 从任务目录向上找 `.specrune`，返回它的 `spec` 目录。
 * 活跃任务在 `.specrune/tasks/<task>`、归档在 `.specrune/tasks/archive/<YYYY-MM>/<task>`——
 * 不能固定上两级（归档会算成 `tasks/archive/spec`）。
 */
function specRootOf(taskDir: string): string | null {
  let dir = resolve(taskDir)
  for (let depth = 0; depth < 6; depth += 1) {
    if (basename(dir) === '.specrune') return join(dir, 'spec')
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * 命令里的文件写入目标（bash 重定向）：`cat > f <<EOF` / `cat >> f` / `tee f` / `tee -a f` /
 * `echo ... > f` / `printf ... > f`。只认写文件命令，`cat file`（读）不产生目标；
 * `2>&1` 的 `&1` 不是文件；`echo x > /dev/null` 的目标会被 `fileStepOf` 判为不相关。
 */
export function redirectTargets(text: string): string[] {
  const targets: string[] = []
  // python/node 脚本写文件：只在**真的写**时扫——`write_text` / `writeFileSync` / `writeFile(`
  // 或 `open(x, 'w'|'a')` 的写模式；`open(x).read()`（默认读）不算。
  // 扫的是剥掉 heredoc 正文后的文本：`cat > prd.md <<EOF … open(...) … EOF` 的正文是文档，
  // 不是执行（否则会从正文里捡出假目标）。
  const script = stripDocumentHeredocs(text)
  const writes =
    /write_text|writeFileSync|writeFile\(/u.test(script) ||
    /open\([^)]*,\s*['"](?:w|a|wb|ab)['"]/u.test(script)
  if (writes) {
    const scriptWrites =
      /['"]([^'"]+\.(?:md|jsonl?|ya?ml|toml|ts|tsx|js|mjs|go|py|css|html|sh))['"]/gu
    let match = scriptWrites.exec(script)
    while (match !== null) {
      if (match[1] !== undefined) targets.push(match[1])
      match = scriptWrites.exec(script)
    }
  }
  for (const segment of commandSegments(text)) {
    if (/^tee\b/u.test(segment)) {
      const match = /^tee\s+(?:-a\s+)?(['"]?)([^\s'";|&]+)\1/u.exec(segment)
      if (match !== null) targets.push(match[2] as string)
      continue
    }
    if (!/^(?:cat|echo|printf)\b/u.test(segment)) continue
    const re = /(?:^|[^<])(>>?)\s*(['"]?)([^\s'";|&]+)\2/gu
    let match = re.exec(segment)
    while (match !== null) {
      const target = match[3] as string
      if (!target.startsWith('&')) targets.push(target)
      match = re.exec(segment)
    }
  }
  return targets
}

/**
 * 一条事件写到的文件路径：`write`/`edit`/`apply_patch` 的 `file_path`，或 bash 重定向目标。
 * `tool/result.meta.path` 的兜底由 `collectStepSignals` 处理（它要知道 callId 对应的工具）。
 */
export function writtenPaths(event: unknown): string[] {
  if (typeof event !== 'object' || event === null) return []
  if ((event as { type?: unknown }).type !== 'tool/call') return []
  const data = (event as { data?: unknown }).data
  const name = toolName(data)
  if (name !== null && WRITE_TOOLS.has(name)) {
    const path = stringArgument(data, 'file_path')
    return path === null ? [] : [path]
  }
  const text = commandText(data)
  return text === null ? [] : redirectTargets(text)
}

/** 这条写入是不是任务文档（`.specrune/tasks/**`）：不算「源码活动」。 */
function isTaskDoc(path: string, cwd: string | undefined): boolean {
  const full = normalizePath(path, cwd)
  return full?.includes(`${sep}.specrune${sep}tasks${sep}`) === true
}

/** `skill` 工具调用对应的步骤：调用即证据。 */
export function skillStepOf(name: string): string | null {
  if (name === 'specrune-brainstorm') return '1.1'
  if (name === 'specrune-before-dev') return '2.1'
  if (name === 'specrune-review') return '2.2'
  if (name === 'specrune-break-loop') return '3.1'
  if (name === 'specrune-update-spec') return '3.2'
  if (name === 'specrune-finish-work') return '3.4'
  return null
}

/** 用户直接调用的斜杠 skill（`/specrune-*`）：与 `skill` 工具同义，也是明确意图。 */
export function slashStepOf(text: string): string | null {
  const first = text.trim().split(/\s+/u)[0] ?? ''
  if (first === '/specrune-break-loop') return '3.1'
  if (first === '/specrune-brainstorm') return '1.1'
  if (first === '/specrune-before-dev') return '2.1'
  if (first === '/specrune-review') return '2.2'
  if (first === '/specrune-update-spec') return '3.2'
  if (first === '/specrune-finish-work') return '3.4'
  return null
}

/** 命令类补充信号（其余命令走 `workflowSteps` 的既有命令表）。 */
export function commandStepOf(text: string): string | null {
  for (const segment of commandSegments(text)) {
    const match = /^specrune\s+task\s+add-context\b(.*)$/u.exec(segment)
    if (match === null) continue
    const args = (match[1] ?? '')
      .trim()
      .split(/\s+/u)
      .filter((arg) => arg !== '')
    // 只查帮助 / 版本、或什么都没给：命令没有真的执行，不算配置上下文。
    if (args.length === 0) continue
    if (args.some((arg) => arg === '--help' || arg === '-h' || arg === '--version')) continue
    if (!args.some((arg) => !arg.startsWith('-'))) continue
    return '1.3'
  }
  return null
}

/** 回滚命令的置信度（design 的 2.4 分档）。 */
export type RollbackConfidence = 'high' | 'medium-high' | 'medium' | 'low-medium'

/**
 * 一条命令是不是回滚（2.4），以及置信度。
 *
 * 排除：`git checkout -b`（建分支）、`git stash pop/apply`（恢复现场）、`git reset HEAD <file>`
 * （取消暂存）、`git restore --staged`（取消暂存）；`git stash list/show/drop/clear` 也不是回滚。
 */
export function rollbackCommandOf(text: string): RollbackConfidence | null {
  const segments = commandSegments(text)
  // 同一条命令里出现 `git stash pop/apply`：这次 stash 是恢复现场，不是回滚。
  const stashRestored = segments.some((segment) => /^git\s+stash\s+(?:pop|apply)\b/u.test(segment))
  for (const segment of segments) {
    if (/^git\s+revert\b/u.test(segment)) return 'high'
    if (/^git\s+reset\s+--hard\b/u.test(segment)) return 'medium-high'
    if (/^git\s+restore\b/u.test(segment) && !/--staged\b/u.test(segment)) return 'medium'
    if (/^git\s+checkout\s+--\s+\S/u.test(segment)) return 'medium'
    if (
      /^git\s+stash\b/u.test(segment) &&
      !stashRestored &&
      !/^git\s+stash\s+(?:pop|apply|list|show|drop|clear)\b/u.test(segment)
    ) {
      return 'low-medium'
    }
  }
  return null
}

/** 任务是否已开始（`task create` 自动激活，`task start` 也认）。 */
function startsTask(text: string): boolean {
  return runsCommand(text, /^specrune\s+task\s+(?:create|start)\b/u)
}

/** 任务是否已结束（`task finish` / `task archive`）。 */
function finishesTask(text: string): boolean {
  return runsCommand(text, /^specrune\s+task\s+(?:finish|archive)\b/u)
}

/**
 * 扫一个会话的 write / edit / skill / bash 事件，推断步骤。
 *
 * 只收本任务范围（`task create` / `task start` 边界 + `since`）。2.4 是**组合信号**：
 * 任务已开始、未结束、之前有 `specrune_implement` 或源码 write/edit，且出现回滚命令；
 * `git stash` 要求它之后没有 `git stash pop/apply`。3.1 只在 `skill specrune-break-loop`
 * 被调用时出现（没调用不显示）。
 */
export function collectStepSignals(
  log: StepSignalLog,
  since: number | null,
  via: SignalVia,
  taskDir?: string,
): StepSignal[] {
  const own = log.boundary < 0 ? null : eventTime(log.events[log.boundary])
  const floor = own === null ? since : since === null ? own : Math.max(own, since)
  const signals: StepSignal[] = []
  const seen = new Set<string>()
  const add = (id: string, inferred?: true, at?: number): void => {
    if (seen.has(id)) return
    seen.add(id)
    signals.push({
      id,
      via,
      signal: true,
      ...(inferred === true ? { inferred: true as const } : {}),
      ...(at === undefined ? {} : { at }),
    })
  }

  // callId → 工具名（`tool/result.meta.path` 兜底路径时要知道是哪次写入）。
  const callTool = new Map<string, string>()
  // `git stash` 之后有没有 `stash pop/apply`：有就不算回滚（恢复现场，不是回滚）。
  const stashAt: number[] = []
  const stashRestoreAt: number[] = []
  for (let index = Math.max(0, log.boundary); index < log.events.length; index += 1) {
    const event = log.events[index] as { type?: unknown; data?: unknown }
    if (event?.type !== 'tool/call') continue
    const name = toolName(event.data)
    if (name !== null) {
      const callId = (event.data as { callId?: unknown }).callId
      if (typeof callId === 'string') callTool.set(callId, name)
    }
    const text = commandText(event.data)
    if (text === null) continue
    if (commandSegments(text).some((segment) => /^git\s+stash\b/u.test(segment))) {
      if (
        commandSegments(text).some((segment) => /^git\s+stash\s+(?:pop|apply)\b/u.test(segment))
      ) {
        stashRestoreAt.push(index)
      } else {
        stashAt.push(index)
      }
    }
  }

  // 子代理没有自己的 task create/start：主会话有边界（since 非 null）就说明任务已开始，
  // 而且它被派出来本身就是「做过实现」的证据（主会话的 implement 派发不在子会话日志里）。
  const scoped = hasTaskCommand(log, taskDir)
  let started = log.boundary < 0 && since !== null
  let finished = false
  let hadWork = log.boundary < 0 && since !== null
  // 本任务是否已经过审查（review.md 写入或显式 --step 2.2）：此后的源码写入算 2.3 修复。
  let reviewed = false
  for (let index = Math.max(0, log.boundary); index < log.events.length; index += 1) {
    const event = log.events[index] as { type?: unknown; data?: unknown }
    const time = eventTime(event)
    if (floor !== null && (time === null || time < floor)) continue
    if (event?.type === 'tool/result') {
      // 路径兜底：`tool/result.meta.path`（规范绝对路径），只在 call 没给 file_path 时用。
      const data = event.data as
        | { meta?: { path?: unknown }; message?: { toolCallId?: unknown } }
        | undefined
      const path = typeof data?.meta?.path === 'string' ? data.meta.path : null
      const callId = typeof data?.message?.toolCallId === 'string' ? data.message.toolCallId : null
      const tool = callId === null ? undefined : callTool.get(callId)
      if (path !== null && tool !== undefined && WRITE_TOOLS.has(tool) && taskDir !== undefined) {
        const step = fileStepOf(path, taskDir, log.cwd)
        if (step === '2.2') reviewed = true
        if (step !== null) {
          if (step === '2.1') hadWork = true
          // 只给子代理的文件证据补时间（主会话写 prd.md 是常规动作，不该压过 --step，R1-6）。
          add(
            step === '2.1' && reviewed ? '2.3' : step,
            undefined,
            via === 'subagent' ? (time ?? undefined) : undefined,
          )
        } else if (!isTaskDoc(path, log.cwd)) hadWork = true
      }
      continue
    }
    if (event?.type === 'user/message') {
      const content = (event.data as { content?: unknown } | undefined)?.content
      const text = Array.isArray(content)
        ? content
            .filter(
              (part): part is { type?: unknown; text?: unknown } =>
                typeof part === 'object' && part !== null,
            )
            .filter((part) => part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text as string)
            .join('\n')
        : ''
      const step = slashStepOf(text)
      if (step !== null) add(step, undefined, time ?? undefined)
      continue
    }
    if (event?.type !== 'tool/call') continue
    const name = toolName(event.data)
    if (name === null) continue
    if (WRITE_TOOLS.has(name) || name === 'bash' || name === 'shell' || name === 'exec') {
      // 文件写入：write/edit 的 file_path 或 bash 重定向（cat > prd.md <<EOF 这类）。
      // bash 常带 `cd <目录> &&`，重定向的相对路径要按那个目录解析。
      const cmdCwd = effectiveCwd(commandText(event.data), log.cwd)
      for (const path of writtenPaths(event)) {
        if (taskDir === undefined) continue
        const step = fileStepOf(path, taskDir, cmdCwd)
        if (step === '2.2') reviewed = true
        if (step !== null) {
          if (step === '2.1') hadWork = true
          // 只给子代理的文件证据补时间（主会话写 prd.md 是常规动作，不该压过 --step，R1-6）。
          add(
            step === '2.1' && reviewed ? '2.3' : step,
            undefined,
            via === 'subagent' ? (time ?? undefined) : undefined,
          )
        } else if (!isTaskDoc(path, cmdCwd)) hadWork = true
      }
      if (WRITE_TOOLS.has(name)) continue
    }
    if (name === 'skill') {
      const skill = stringArgument(event.data, 'name')
      const step = skill === null ? null : skillStepOf(skill)
      if (step !== null) add(step, undefined, time ?? undefined)
      continue
    }
    if (name === 'specrune_implement') {
      hadWork = true
      continue
    }
    const text = commandText(event.data)
    if (text === null) continue
    // 下一个任务的 create / start：本任务的范围到此为止（不把新任务的写入算进来，SR-2）。
    if (
      scoped &&
      taskDir !== undefined &&
      runsCommand(text, /^specrune\s+task\s+(?:create|start)\b/u) &&
      hasTaskRef(text) &&
      !matchesTaskRef(text, taskDir)
    ) {
      break
    }
    if (startsTask(text)) started = true
    if (finishesTask(text)) finished = true
    const commandStep = commandStepOf(text)
    if (commandStep !== null) add(commandStep, undefined, time ?? undefined)
    const confidence = rollbackCommandOf(text)
    if (confidence !== null && started && !finished && hadWork) {
      // `git stash` 要确认它之后没有 `stash pop/apply`（有就是恢复现场，不是回滚）。
      if (confidence === 'low-medium') {
        const restored = stashRestoreAt.some((at) => at >= index)
        if (!restored) add('2.4', true, time ?? undefined)
      } else {
        add('2.4', true, time ?? undefined)
      }
    }
  }
  return signals
}

/** 一个 jsonl 文件里的非空条目数；读不到回 0。 */
async function jsonlCount(path: string): Promise<number> {
  try {
    const text = await readFile(path, 'utf8')
    return text.split(/\r?\n/u).filter((line) => line.trim() !== '').length
  } catch {
    return 0
  }
}

/**
 * 1.5 完成标准推断：`prd.md` 有「验收标准」/「Acceptance Criteria」小节、且有非 `TBD` 的
 * `- [ ]` 条目，且 `implement.jsonl` / `check.jsonl` 都非空。
 *
 * 任务还没开始（没有 1.0/1.4 信号）时调用方不该调它——规划期的空壳 prd 不该算完成标准。
 */
export async function inferCompletionCriteria(taskDir: string): Promise<boolean> {
  // 任务目录没有 prd.md（规划空壳 / 目录不存在）：同步跳过，不做一次注定失败的异步读。
  if (!existsSync(join(taskDir, 'prd.md'))) return false
  try {
    const prd = await readFile(join(taskDir, 'prd.md'), 'utf8')
    if (!/^##\s+(?:验收标准|Acceptance Criteria)\s*$/mu.test(prd)) return false
    if (!/^-\s*\[\s*\]\s*(?!TBD\b)\S/mu.test(prd)) return false
    const [implement, check] = await Promise.all([
      jsonlCount(join(taskDir, 'implement.jsonl')),
      jsonlCount(join(taskDir, 'check.jsonl')),
    ])
    return implement > 0 && check > 0
  } catch {
    return false
  }
}
