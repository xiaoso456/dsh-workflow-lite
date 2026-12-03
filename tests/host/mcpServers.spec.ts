/**
 * `src/host/mcpServers.ts`：从 loader 条目读 MCP 服务名与启用状态，工具名前缀兜底。
 */

import { describe, expect, it } from 'vitest'
import { discoverMcpServers, MCP_CLIENT_PLUGIN } from '../../src/host/mcpServers.ts'

function entry(
  serverName: unknown,
  options: { disabled?: boolean; transport?: string; fiberName?: string } = {},
): Record<string, unknown> {
  return {
    options: {
      name: MCP_CLIENT_PLUGIN,
      config: { serverName, transport: options.transport ?? 'stdio' },
      ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
    },
    ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
    ...(options.fiberName === undefined
      ? {}
      : { fiber: { config: { serverName: options.fiberName, transport: 'streamable-http' } } }),
  }
}

describe('discoverMcpServers', () => {
  it('loader 条目：读出服务名、传输方式与启用状态；别的插件、坏条目跳过', () => {
    const catalog = discoverMcpServers({
      entries: () =>
        [
          entry('pubmed'),
          entry('tmdb', { disabled: true, transport: 'streamable-http' }),
          { options: { name: '@deepseek-ai/dsh-other', config: { serverName: 'nope' } } },
          { options: { name: MCP_CLIENT_PLUGIN, config: {} } },
          null,
        ] as unknown[],
    })
    expect(catalog.available).toBe(true)
    expect(catalog.servers).toEqual([
      { name: 'pubmed', enabled: true, source: 'loader', transport: 'stdio' },
      {
        name: 'tmdb',
        enabled: false,
        source: 'loader',
        transport: 'streamable-http',
      },
    ])
  })

  it('动态配置：原始 config 里读不出名字时看插件解析后的 config', () => {
    const catalog = discoverMcpServers({
      entries: () => [
        {
          options: {
            name: MCP_CLIENT_PLUGIN,
            config: { serverName: { __jsExpr: 'someName' }, transport: 'streamable-http' },
          },
          fiber: { config: { serverName: 'resolved', transport: 'streamable-http' } },
        },
      ],
    })
    expect(catalog.servers).toEqual([
      { name: 'resolved', enabled: true, source: 'loader', transport: 'streamable-http' },
    ])
  })

  it('兜底：已注册的 mcp__<服务>__ 工具名补上 loader 没给出的；已有的以 loader 状态为准', () => {
    const catalog = discoverMcpServers({
      entries: () => [entry('pubmed', { disabled: true })],
      toolNames: () => ['mcp__pubmed__search', 'mcp__web__fetch', 'read_file'],
    })
    expect(catalog.servers).toEqual([
      { name: 'pubmed', enabled: false, source: 'loader', transport: 'stdio' },
      { name: 'web', enabled: true, source: 'tools' },
    ])
  })

  it('没有 loader 时也能只靠工具名列出服务；两路都读不到就是 available: false', () => {
    const tools = discoverMcpServers({
      toolNames: () => ['mcp__alpha__run'],
    })
    expect(tools.available).toBe(true)
    expect(tools.servers).toEqual([{ name: 'alpha', enabled: true, source: 'tools' }])
    expect(discoverMcpServers({})).toEqual({ available: false, servers: [] })
  })

  it('loader 或工具表读的时候抛错：不往上冒，另一路照常', () => {
    const catalog = discoverMcpServers({
      entries: () => {
        throw new Error('loader is not ready')
      },
      toolNames: () => ['mcp__alpha__run'],
    })
    expect(catalog.servers.map((server) => server.name)).toEqual(['alpha'])
  })
})
