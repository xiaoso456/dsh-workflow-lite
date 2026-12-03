/**
 * dsh-workflow-lite — 主机上的 MCP 服务：资源节点里的 `mcp` 怎么落到真实的服务名上。
 *
 * 两个来源，按可信度取：
 * 1. **loader 条目**（首选）：`ctx.loader.entries()` 里 `name` 是 `@deepseek-ai/dsh-mcp-client` 的那些，
 *    从条目的 `options.config.serverName` 读服务名，`entry.disabled` 读启用状态；
 * 2. **已注册的工具名**（兜底）：工具名以 `mcp__<serverName>__` 开头，说明这个服务在跑——
 *    loader 读不到、或条目用了动态配置时，至少还能列出这些服务（一律算启用）。
 *
 * 只读：不连接、不启动、不改任何配置。读不出来是 `available: false`，不是报错——
 * 界面上还能手写服务名，校验也不按名字报警。
 *
 * @module @xiaoso/dsh-workflow-lite/host/mcpServers
 */

import type { Context } from '@deepseek-ai/cordis'
// 只借类型：`ctx.tools` 的 Context 合并。
import type {} from '@deepseek-ai/dsh-tools'
import type { HostMcpResponse, HostMcpServer } from '../shared/wire/host.ts'

/** mcp-client 的包名（一个条目连一台服务）。 */
export const MCP_CLIENT_PLUGIN = '@deepseek-ai/dsh-mcp-client'

/** 工具名的服务名前缀：`mcp__<serverName>__<tool>`。 */
const MCP_TOOL_PREFIX = /^mcp__([A-Za-z0-9_-]{1,32})__/u

/** 读出来源：loader 条目是惰性序列，工具名是一次快照。 */
export interface McpDiscoverySource {
  /** `ctx.loader.entries()`（读不到就不给）。 */
  entries?: () => Iterable<unknown>
  /** 当前已注册的工具名（读不到就不给）。 */
  toolNames?: () => readonly string[]
}

type RecordLike = Record<string, unknown>

function recordOf(value: unknown): RecordLike | undefined {
  return typeof value === 'object' && value !== null ? (value as RecordLike) : undefined
}

/** 条目配置里的 `serverName`：先看原始配置，再看插件解析后的配置（`!!js` 表达式只有后者是值）。 */
function serverNameOf(entry: RecordLike): string | undefined {
  const options = recordOf(entry.options)
  const config = recordOf(options?.config)
  const resolved = recordOf(recordOf(entry.fiber)?.config)
  for (const value of [config?.serverName, resolved?.serverName]) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/** 条目的启用状态：`disabled` 是 getter（会把 `!!js` 表达式算出来）；读不到就看原始配置。 */
function enabledOf(entry: RecordLike): boolean {
  if (typeof entry.disabled === 'boolean') return !entry.disabled
  const options = recordOf(entry.options)
  return options?.disabled !== true
}

function transportOf(entry: RecordLike): string | undefined {
  const options = recordOf(entry.options)
  const config = recordOf(options?.config)
  const resolved = recordOf(recordOf(entry.fiber)?.config)
  for (const value of [config?.transport, resolved?.transport]) {
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/**
 * 列出这个主机上配好的 MCP 服务：loader 条目为准，`mcp__` 工具前缀补上 loader 没给出的。
 * 名字按字典序排，同一个服务两种来源都有时只留 loader 那条（带启用状态）。
 */
export function discoverMcpServers(source: McpDiscoverySource): HostMcpResponse {
  let available = false
  const servers = new Map<string, HostMcpServer>()

  if (source.entries !== undefined) {
    available = true
    try {
      for (const raw of source.entries()) {
        const entry = recordOf(raw)
        if (entry === undefined) continue
        const options = recordOf(entry.options)
        if (options?.name !== MCP_CLIENT_PLUGIN) continue
        const name = serverNameOf(entry)
        if (name === undefined) continue
        const transport = transportOf(entry)
        servers.set(name, {
          name,
          enabled: enabledOf(entry),
          source: 'loader',
          ...(transport === undefined ? {} : { transport }),
        })
      }
    } catch {
      // loader 读不了（还没起来、被卸载）：当成没这一路，下面还有工具名。
    }
  }

  if (source.toolNames !== undefined) {
    available = true
    try {
      for (const tool of source.toolNames()) {
        if (typeof tool !== 'string') continue
        const name = MCP_TOOL_PREFIX.exec(tool)?.[1]
        if (name === undefined || servers.has(name)) continue
        servers.set(name, { name, enabled: true, source: 'tools' })
      }
    } catch {
      // 工具表读不了：只留 loader 那边读到的。
    }
  }

  return {
    available,
    servers: [...servers.values()].sort((a, b) => a.name.localeCompare(b.name)),
  }
}

/** `ctx.loader.entries()` 的惰性读取；这个 DSH 没有 loader 服务就不给。 */
export function loaderEntriesOf(ctx: Context): (() => Iterable<unknown>) | undefined {
  let loader: unknown
  try {
    loader = ctx.get('loader')
  } catch {
    return undefined
  }
  const entries = recordOf(loader)?.entries
  if (typeof entries !== 'function') return undefined
  return () => (entries as () => Iterable<unknown>).call(loader)
}

/** 已注册的工具名；工具表读不了就是空的。 */
export function toolNamesOf(ctx: Context): readonly string[] {
  try {
    return ctx.tools.schemas().map((schema) => schema.name)
  } catch {
    return []
  }
}

/** 这个主机上的 MCP 服务（RPC 与校验共用）。 */
export function hostMcpOf(ctx: Context): HostMcpResponse {
  const entries = loaderEntriesOf(ctx)
  return discoverMcpServers({
    ...(entries === undefined ? {} : { entries }),
    toolNames: () => toolNamesOf(ctx),
  })
}
