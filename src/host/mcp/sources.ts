/**
 * dsh-workflow-lite — 从 DSH 里读 MCP 服务的三个来源。DSH 没有公开的「列出 MCP 服务」接口，
 * 这里读的都是它的内部结构，**认得这些结构的代码只在这个文件里**：
 *
 * 1. **MCP 管理服务**（`ctx.mcpManager`，DSH 0.2.2 起网页版带它）：`list()` 给出配好的和插件注册的服务、
 *    各自的状态（`disabled` 即停用，其余是连接状态），传输方式从它的配置 `servers` 里读（不在配置里的是插件注册的）；
 * 2. **loader 条目**：`ctx.loader.entries()` 里 `name` 是 `@deepseek-ai/dsh-mcp-client` 的那些（早先的 DSH、
 *    直接写在配置里的），从条目的 `options.config.serverName` 读服务名，`entry.disabled` 读启用状态；
 * 3. **已注册的工具名**：工具名以 `mcp__<serverName>__` 开头，说明这个服务在跑；看不到没在跑的。
 *    各服务的工具数也从这里数（工具注册是公开接口），不读管理服务里的计数。
 *
 * 每个来源读出来是三种结果之一：这个 DSH 没有它（`absent`）、有但格式认不出（`unrecognized`，带一句原因）、
 * 读到了（`read`，带「列全了没有」）。**格式对不上就当认不出，不猜**：宁可少提醒，不错报。
 * 状态值只认 `disabled` 是停用，其余（含以后新加的）都算启用——认错的方向是不提醒。
 * 连接状态（`live`）只是给人看的：认得的状态名才带上，重连次数、错误这些附带字段有一样带一样，
 * 缺了、类型不对就不带，不影响这一项读不读得出来。
 *
 * 只读：不连接、不启动、不改任何配置。纯函数，传进来的都是 `unknown`。
 *
 * @module @xiaoso/dsh-workflow-lite/host/mcp/sources
 */

import type { McpLive, McpLiveState, McpServer } from '../../shared/mcp/catalog.ts'

/** mcp-client 的包名（一个条目连一台服务）。 */
export const MCP_CLIENT_PLUGIN = '@deepseek-ai/dsh-mcp-client'

/** 工具名的服务名前缀：`mcp__<serverName>__<tool>`。 */
const MCP_TOOL_PREFIX = /^mcp__([A-Za-z0-9_-]{1,32})__/u

/** 一个来源读出来的样子。 */
export type SourceRead =
  | { kind: 'absent' }
  | { kind: 'unrecognized'; note: string }
  | {
      kind: 'read'
      servers: McpServer[]
      /** 这个来源管的服务是不是都列出来了（工具名只看得到在跑的，永远不全）。 */
      complete: boolean
      /** 列全了但有读不懂的地方（`complete` 因此为假）。 */
      note?: string
    }

type RecordLike = Record<string, unknown>

function recordOf(value: unknown): RecordLike | undefined {
  return typeof value === 'object' && value !== null ? (value as RecordLike) : undefined
}

function unrecognized(note: string): SourceRead {
  return { kind: 'unrecognized', note }
}

/** 调一个方法；不是函数、调用抛错都回 `undefined`。 */
function call(owner: RecordLike, method: string): { value: unknown } | undefined {
  const fn = owner[method]
  if (typeof fn !== 'function') return undefined
  try {
    return { value: (fn as () => unknown).call(owner) }
  } catch {
    return undefined
  }
}

// ── 1. MCP 管理服务 ─────────────────────────────────────────

/** `ctx.mcpManager`：`list()` 的每一项要有 `name`、`configured`、`status.state`。 */
export function readManager(manager: unknown): SourceRead {
  const owner = recordOf(manager)
  if (owner === undefined) return { kind: 'absent' }
  const listed = call(owner, 'list')
  if (listed === undefined || !Array.isArray(listed.value)) {
    return unrecognized('MCP 管理服务的 list() 读不出列表')
  }
  const configured = managerConfig(owner)
  const servers: McpServer[] = []
  for (const raw of listed.value) {
    const view = recordOf(raw)
    const state = recordOf(view?.status)?.state
    if (
      view === undefined ||
      typeof view.name !== 'string' ||
      typeof view.configured !== 'boolean' ||
      typeof state !== 'string'
    ) {
      return unrecognized('MCP 管理服务 list() 的格式认不出（要 name、configured、status.state）')
    }
    // 配置里删掉、只因收尾失败还留着记录的，不算配着。
    if (!view.configured) continue
    const config = configured?.get(view.name)
    const live = state === 'disabled' ? undefined : liveOf(state, recordOf(view.status) ?? {})
    servers.push({
      name: view.name,
      enabled: state !== 'disabled',
      source: 'manager',
      ...(config?.transport === undefined ? {} : { transport: config.transport }),
      // 配置读得出来、里面又没有它：插件注册的。
      ...(configured !== undefined && config === undefined ? { plugin: true as const } : {}),
      ...(live === undefined ? {} : { live }),
    })
  }
  return { kind: 'read', servers, complete: true }
}

/**
 * 管理服务配置里的各服务（`config.servers.get()`）与传输方式；只用来显示。
 * 读不出来是 `undefined`（这时也看不出哪些是插件注册的）。
 */
function managerConfig(owner: RecordLike): Map<string, { transport?: string }> | undefined {
  const servers = recordOf(recordOf(owner.config)?.servers)
  const entries = recordOf(servers === undefined ? undefined : call(servers, 'get')?.value)
  if (entries === undefined) return undefined
  const configured = new Map<string, { transport?: string }>()
  for (const [name, entry] of Object.entries(entries)) {
    const transport = recordOf(entry)?.transport
    configured.set(name, typeof transport === 'string' && transport !== '' ? { transport } : {})
  }
  return configured
}

const LIVE_STATES: ReadonlySet<string> = new Set<McpLiveState>([
  'connected',
  'connecting',
  'reconnecting',
  'waiting-credentials',
  'failed',
  'closed',
])

/** 连接状态：认得的状态名才算；附带的字段（重连次数、错误）有就带、类型不对就丢。 */
function liveOf(state: string, status: RecordLike): McpLive | undefined {
  if (!LIVE_STATES.has(state)) return undefined
  const live: McpLive = { state: state as McpLiveState }
  const attempt = countOf(status.attempt)
  const maxAttempts = countOf(status.maxAttempts)
  const error = status.lastError
  if (state === 'reconnecting' && attempt !== undefined && maxAttempts !== undefined) {
    live.attempt = attempt
    live.maxAttempts = maxAttempts
  }
  if (typeof error === 'string' && error.trim() !== '') live.error = error.trim()
  return live
}

function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

// ── 2. loader 条目 ──────────────────────────────────────────

/** `ctx.loader`：`entries()` 里 mcp-client 的条目；有条目读不出服务名就不算列全。 */
export function readLoader(loader: unknown): SourceRead {
  const owner = recordOf(loader)
  if (owner === undefined) return { kind: 'absent' }
  const listed = call(owner, 'entries')
  const iterable = listed?.value
  if (
    iterable === null ||
    typeof iterable !== 'object' ||
    typeof (iterable as Partial<Iterable<unknown>>)[Symbol.iterator] !== 'function'
  ) {
    return unrecognized('loader 的 entries() 读不出条目')
  }
  const servers: McpServer[] = []
  let unnamed = 0
  try {
    for (const raw of iterable as Iterable<unknown>) {
      const entry = recordOf(raw)
      if (recordOf(entry?.options)?.name !== MCP_CLIENT_PLUGIN || entry === undefined) continue
      const name = configField(entry, 'serverName')
      if (name === undefined) {
        unnamed += 1
        continue
      }
      const transport = configField(entry, 'transport')
      servers.push({
        name,
        enabled: enabledOf(entry),
        source: 'loader',
        ...(transport === undefined ? {} : { transport }),
      })
    }
  } catch {
    return unrecognized('loader 的条目读到一半出错')
  }
  return unnamed === 0
    ? { kind: 'read', servers, complete: true }
    : {
        kind: 'read',
        servers,
        complete: false,
        note: `有 ${unnamed} 个 mcp-client 条目读不出服务名`,
      }
}

/** 条目配置里的一个字符串字段：先看原始配置，再看插件解析后的配置（`!!js` 表达式只有后者是值）。 */
function configField(entry: RecordLike, field: string): string | undefined {
  const raw = recordOf(recordOf(entry.options)?.config)
  const resolved = recordOf(recordOf(entry.fiber)?.config)
  for (const value of [raw?.[field], resolved?.[field]]) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/** 条目的启用状态：`disabled` 是 getter（会把 `!!js` 表达式算出来）；读不到就看原始配置。 */
function enabledOf(entry: RecordLike): boolean {
  if (typeof entry.disabled === 'boolean') return !entry.disabled
  return recordOf(entry.options)?.disabled !== true
}

// ── 3. 已注册的工具名 ────────────────────────────────────────

/** 工具名里的服务名与工具数：只看得到在跑的，所以永远不算列全、一律算启用且已连接。 */
export function readToolNames(names: readonly unknown[] | undefined): SourceRead {
  if (names === undefined) return { kind: 'absent' }
  const counts = new Map<string, number>()
  for (const tool of names) {
    if (typeof tool !== 'string') continue
    const name = MCP_TOOL_PREFIX.exec(tool)?.[1]
    if (name !== undefined) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return {
    kind: 'read',
    servers: [...counts].map(([name, tools]) => ({
      name,
      enabled: true,
      source: 'tools',
      live: { state: 'connected', tools },
    })),
    complete: false,
  }
}
