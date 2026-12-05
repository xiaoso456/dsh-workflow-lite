/**
 * 一项 MCP 服务在界面上怎么说（`model/mcpStatus.ts`）：连接状态的色调、文字、细节，跑在哪。
 * 重点是细节可有可无：缺了只说状态，读不到连接状态就不说。
 */

import { describe, expect, it } from 'vitest'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import { mcpItemView, mcpStatusView, mcpWhere } from '../../src/client/model/mcpStatus.ts'
import type { McpServer } from '../../src/shared/mcp/catalog.ts'

const t = (key: LocaleKey): string => zh[key]
const server = (over: Partial<McpServer>): McpServer => ({
  name: 'x',
  enabled: true,
  source: 'manager',
  ...over,
})

describe('连接状态', () => {
  it('停用的说「已停用」，不看连接状态', () => {
    expect(mcpStatusView(t, server({ enabled: false, live: { state: 'connected' } }))).toEqual({
      tone: 'off',
      text: '已停用',
    })
  })

  it('读不到连接状态就不说', () => {
    expect(mcpStatusView(t, server({}))).toBeNull()
  })

  it('各状态的色调；细节有就接上，没有只说状态', () => {
    expect(mcpStatusView(t, server({ live: { state: 'connected', tools: 8 } }))).toEqual({
      tone: 'ok',
      text: '已连接',
      detail: '8 个工具',
    })
    expect(mcpStatusView(t, server({ live: { state: 'connected' } }))).toEqual({
      tone: 'ok',
      text: '已连接',
    })
    expect(
      mcpStatusView(t, server({ live: { state: 'reconnecting', attempt: 2, maxAttempts: 5 } })),
    ).toMatchObject({ tone: 'warn', detail: '第 2 / 5 次' })
    expect(
      mcpStatusView(t, server({ live: { state: 'reconnecting', error: 'boom' } })),
    ).toMatchObject({ tone: 'warn', detail: 'boom' })
    expect(mcpStatusView(t, server({ live: { state: 'reconnecting' } }))).toEqual({
      tone: 'warn',
      text: '重连中',
    })
    expect(mcpStatusView(t, server({ live: { state: 'waiting-credentials' } }))).toMatchObject({
      tone: 'warn',
      text: '等待授权',
    })
    expect(mcpStatusView(t, server({ live: { state: 'failed' } }))).toEqual({
      tone: 'bad',
      text: '连接失败',
    })
    expect(mcpStatusView(t, server({ live: { state: 'closed' } }))).toMatchObject({ tone: 'off' })
  })
})

describe('资源里写的一项', () => {
  const catalog = {
    available: true,
    complete: true,
    servers: [
      server({ name: 'pubmed', live: { state: 'connected', tools: 3 } }),
      server({ name: 'local' }),
      server({ name: 'tmdb', enabled: false }),
    ],
  }

  it('没有配是红、停用是灰；启用的看连接状态，读不到就说「已启用」', () => {
    expect(mcpItemView(t, catalog, 'nope')).toEqual({ tone: 'bad', text: '这台 DSH 没有配' })
    expect(mcpItemView(t, catalog, 'tmdb')).toEqual({ tone: 'off', text: '已停用' })
    expect(mcpItemView(t, catalog, ' pubmed ')).toEqual({
      tone: 'ok',
      text: '已连接',
      detail: '3 个工具',
    })
    expect(mcpItemView(t, catalog, 'local')).toEqual({ tone: 'ok', text: '已启用' })
  })

  it('说不准（没读到清单、没列全又没列出它）不说', () => {
    expect(mcpItemView(t, null, 'pubmed')).toBeNull()
    expect(mcpItemView(t, { ...catalog, complete: false }, 'nope')).toBeNull()
  })
})

describe('跑在哪', () => {
  it('stdio 是本地、streamable-http 是远程（悬停给原名）；插件注册的；别的原样；看不出来不说', () => {
    expect(mcpWhere(t, server({ transport: 'stdio' }))).toEqual({ text: '本地', tip: 'stdio' })
    expect(mcpWhere(t, server({ transport: 'streamable-http' }))).toEqual({
      text: '远程',
      tip: 'streamable-http',
    })
    expect(mcpWhere(t, server({ plugin: true }))).toEqual({ text: '插件提供' })
    expect(mcpWhere(t, server({ transport: 'websocket' }))).toEqual({ text: 'websocket' })
    expect(mcpWhere(t, server({}))).toBeNull()
  })
})
