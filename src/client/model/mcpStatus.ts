/**
 * dsh-workflow-lite — 一项 MCP 服务在界面上怎么说：连接状态（点的色调 + 一句话 + 可有可无的细节）、
 * 跑在哪（本地 / 远程 / 插件提供）。「选择 MCP 服务」列清单里的服务，运行实例右栏说资源里写的那一项
 * （还要说「没有配」，配没配按「检查」的规则 `shared/mcp/check.ts` 判断）。
 *
 * 连接状态读不到（早先的 DSH、认不出的新状态）就不说；工具数、重连次数、错误这些细节有就接在后面，没有就只说状态。
 * 纯计算。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/mcpStatus
 */

import type { McpCatalog, McpLiveState, McpServer } from '../../shared/mcp/catalog.ts'
import { mcpState } from '../../shared/mcp/check.ts'
import type { LocaleKey, T } from '../i18n.ts'

/** 点的色调：能用、一时用不了、出错、关着。 */
export type McpTone = 'ok' | 'warn' | 'bad' | 'off'

export interface McpStatusView {
  tone: McpTone
  text: string
  /** 接在状态后的细节（工具数、重连次数、错误、该做什么）；没有就不带。 */
  detail?: string
}

const LIVE_LOOK: Record<McpLiveState, { tone: McpTone; key: LocaleKey }> = {
  connected: { tone: 'ok', key: 'mcp.live.connected' },
  connecting: { tone: 'warn', key: 'mcp.live.connecting' },
  reconnecting: { tone: 'warn', key: 'mcp.live.reconnecting' },
  'waiting-credentials': { tone: 'warn', key: 'mcp.live.credentials' },
  failed: { tone: 'bad', key: 'mcp.live.failed' },
  closed: { tone: 'off', key: 'mcp.live.closed' },
}

/** 一项服务的状态；启用了但读不到连接状态是 `null`（不说）。 */
export function mcpStatusView(t: T, server: McpServer): McpStatusView | null {
  if (!server.enabled) return { tone: 'off', text: t('mcp.disabled') }
  const live = server.live
  if (live === undefined) return null
  const look = LIVE_LOOK[live.state]
  const detail = liveDetail(t, server)
  return { tone: look.tone, text: t(look.key), ...(detail === undefined ? {} : { detail }) }
}

function liveDetail(t: T, server: McpServer): string | undefined {
  const live = server.live
  switch (live?.state) {
    case 'connected':
      return live.tools === undefined
        ? undefined
        : t('mcp.live.tools').replace('{n}', String(live.tools))
    case 'reconnecting':
      return live.attempt !== undefined && live.maxAttempts !== undefined
        ? t('mcp.live.attempt')
            .replace('{n}', String(live.attempt))
            .replace('{max}', String(live.maxAttempts))
        : live.error
    case 'waiting-credentials':
      return t('mcp.live.login')
    case 'failed':
      return live.error
    default:
      return undefined
  }
}

/**
 * 资源里写的一项服务：没有配（红）、停用（灰）、启用的再看连接状态；
 * 读不到连接状态就说「已启用」。说不准（清单没读到、没列全又没列出它）是 `null`。
 */
export function mcpItemView(t: T, catalog: McpCatalog | null, name: string): McpStatusView | null {
  const state = mcpState(catalog, name)
  if (state === null) return null
  if (state === 'missing') return { tone: 'bad', text: t('mcp.missing') }
  const server = catalog?.servers.find((entry) => entry.name === name.trim())
  const view = server === undefined ? null : mcpStatusView(t, server)
  return view ?? { tone: 'ok', text: t('mcp.enabled') }
}

/** 跑在哪：本地进程、远程服务、插件提供；看不出来是 `null`。`tip` 是原样的传输方式。 */
export function mcpWhere(t: T, server: McpServer): { text: string; tip?: string } | null {
  if (server.plugin === true) return { text: t('mcp.where.plugin') }
  const transport = server.transport
  if (transport === undefined) return null
  if (transport === 'stdio') return { text: t('mcp.where.local'), tip: transport }
  if (transport === 'streamable-http') return { text: t('mcp.where.remote'), tip: transport }
  return { text: transport }
}
