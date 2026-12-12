/**
 * dsh-workflow-lite — 这台 DSH 配了哪些 MCP 服务：把三个来源（见 `sources.ts`）合成一份清单。
 *
 * 合并规则：
 * - 同名的只留可信的那条：管理服务 > loader 条目 > 工具名；名字按字典序排。
 * - **列全了**（`complete`）：能放服务配置的两处（管理服务、loader 条目）这台 DSH 有的都读懂了、
 *   且至少读到一处。只有列全了，才能说某个服务「没有配」；只剩工具名兜底时不下这个结论。
 * - **读得到**（`available`）：哪一处读到了都算，选服务时就列出来（不全也比没有强）。
 * - **工具数**从工具名来：已连接的服务带上自己的工具数；没有连接状态（早先的 DSH）但有工具在的，算已连接。
 *
 * 认不出的格式记一条宿主日志（每种只记一次），提醒 DSH 的内部结构变了、这里要跟着改。
 *
 * @module @xiaoso/dsh-workflow-lite/host/mcp/discovery
 */

import type { Context } from '@deepseek-ai/cordis'
// 只借类型：`ctx.tools` 的 Context 合并。
import type {} from '@deepseek-ai/dsh-tools'
import type { McpCatalog, McpServer } from '../../shared/mcp/catalog.ts'
import { readLoader, readManager, readToolNames, type SourceRead } from './sources.ts'

export interface McpSources {
  manager: SourceRead
  loader: SourceRead
  tools: SourceRead
}

/** 合成一份清单，外加这次读到的格式问题（给日志）。 */
export function mergeSources(sources: McpSources): { response: McpCatalog; notes: string[] } {
  const ordered = [sources.manager, sources.loader, sources.tools]
  const servers = new Map<string, McpServer>()
  const notes: string[] = []
  for (const source of ordered) {
    if (source.kind === 'unrecognized') notes.push(source.note)
    if (source.kind !== 'read') continue
    if (source.note !== undefined) notes.push(source.note)
    for (const server of source.servers) {
      if (!servers.has(server.name)) servers.set(server.name, server)
    }
  }
  const counted = sources.tools.kind === 'read' ? sources.tools.servers : []
  for (const { name, live } of counted) {
    const server = servers.get(name)
    if (server !== undefined && live?.tools !== undefined) {
      servers.set(name, withTools(server, live.tools))
    }
  }
  const configSources = [sources.manager, sources.loader]
  const complete =
    configSources.some((source) => source.kind === 'read') &&
    configSources.every(
      (source) => source.kind === 'absent' || (source.kind === 'read' && source.complete),
    )
  return {
    response: {
      available: ordered.some((source) => source.kind === 'read'),
      complete,
      servers: [...servers.values()].sort((a, b) => a.name.localeCompare(b.name)),
    },
    notes,
  }
}

/** 带上工具数：已连接的补上计数；没有连接状态而工具在，说明连着。停用的、别的状态不动。 */
function withTools(server: McpServer, tools: number): McpServer {
  if (!server.enabled) return server
  if (server.live === undefined) return { ...server, live: { state: 'connected', tools } }
  if (server.live.state !== 'connected') return server
  return { ...server, live: { ...server.live, tools } }
}

/** 一项服务（取不到当没有）。 */
function service(ctx: Context, name: string): unknown {
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}

/** 宿主当前登记的工具名（MCP 服务的工具名带 `mcp__<服务>__` 前缀）。 */
function toolNames(ctx: Context): readonly unknown[] | undefined {
  try {
    return ctx.tools.getAll().map((tool) => tool.name)
  } catch {
    return undefined
  }
}

/**
 * 现读这台 DSH 的 MCP 服务（服务随时会加、停用，每次都现读）。
 * @param warn - 认不出格式时记一条日志；同一句只记一次。
 */
export function createMcpServers(ctx: Context, warn: (message: string) => void): () => McpCatalog {
  const reported = new Set<string>()
  return () => {
    const { response, notes } = mergeSources({
      manager: readManager(service(ctx, 'mcpManager')),
      loader: readLoader(service(ctx, 'loader')),
      tools: readToolNames(toolNames(ctx)),
    })
    for (const note of notes) {
      if (reported.has(note)) continue
      reported.add(note)
      warn(`MCP 服务清单：${note}，清单可能不全，「检查」不提醒「没有配」`)
    }
    return response
  }
}
