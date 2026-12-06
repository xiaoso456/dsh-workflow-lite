/**
 * 这台 DSH 的 MCP 服务清单：三个来源各自核对格式（`host/mcp/sources.ts`），合成时判断列没列全（`discovery.ts`）。
 * 重点是格式认不出时的退路：不猜、不错报「没有配」，日志只记一次。
 */

import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { createMcpServers, mergeSources } from '../../src/host/mcp/discovery.ts'
import {
  MCP_CLIENT_PLUGIN,
  readLoader,
  readManager,
  readToolNames,
  type SourceRead,
} from '../../src/host/mcp/sources.ts'

/**
 * `ctx.mcpManager` 的样子，照 DSH 0.2.2-rc.5 `@deepseek-ai/dsh-mcp-manager` 的类型声明写：
 * `list()` 的每项是 `McpManagedServerView`（状态带各自的附加字段），配置 `servers` 是 Volatile（`get()`）。
 */
function manager(views: unknown, servers: Record<string, unknown> = {}): unknown {
  return {
    list: () => views,
    config: { servers: { get: () => servers } },
  }
}

const RC5_VIEWS = [
  {
    name: 'pubmed',
    configured: true,
    status: { state: 'connected', toolCount: 3, connectedAt: 1764900000000 },
  },
  { name: 'tmdb', configured: true, status: { state: 'disabled' } },
  {
    name: 'flaky',
    configured: true,
    status: { state: 'failed', reason: 'load', lastError: 'spawn ENOENT' },
  },
  { name: 'gone', configured: false, status: { state: 'failed', reason: 'cleanup', result: {} } },
]

function entry(
  serverName: unknown,
  options: { disabled?: boolean; transport?: string } = {},
): Record<string, unknown> {
  return {
    options: {
      name: MCP_CLIENT_PLUGIN,
      config: { serverName, transport: options.transport ?? 'stdio' },
    },
    ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
  }
}

function loader(entries: unknown): unknown {
  return { entries: () => entries }
}

const ABSENT: SourceRead = { kind: 'absent' }

describe('MCP 管理服务', () => {
  it('按类型声明读：停用即 disabled，其余状态算启用；删掉只留记录的跳过；传输方式从配置读，不在配置里的是插件注册的', () => {
    const servers = { pubmed: { transport: 'stdio' }, tmdb: { transport: 'streamable-http' } }
    expect(readManager(manager(RC5_VIEWS, servers))).toEqual({
      kind: 'read',
      complete: true,
      servers: [
        {
          name: 'pubmed',
          enabled: true,
          source: 'manager',
          transport: 'stdio',
          live: { state: 'connected' },
        },
        { name: 'tmdb', enabled: false, source: 'manager', transport: 'streamable-http' },
        {
          name: 'flaky',
          enabled: true,
          source: 'manager',
          plugin: true,
          live: { state: 'failed', error: 'spawn ENOENT' },
        },
      ],
    })
  })

  it('连接状态：认得的才带；重连次数、错误有就带，缺了、类型不对就不带，这一项照样读得出来', () => {
    const one = (status: Record<string, unknown>) => {
      const read = readManager(manager([{ name: 'x', configured: true, status }], { x: {} }))
      return read.kind === 'read' ? read.servers[0] : undefined
    }
    expect(
      one({
        state: 'reconnecting',
        attempt: 2,
        maxAttempts: 5,
        nextRetryAtMs: 1,
        lastError: 'ECONNREFUSED',
      })?.live,
    ).toEqual({ state: 'reconnecting', attempt: 2, maxAttempts: 5, error: 'ECONNREFUSED' })
    expect(one({ state: 'reconnecting', attempt: '2', lastError: 3 })?.live).toEqual({
      state: 'reconnecting',
    })
    expect(one({ state: 'waiting-credentials', lastError: 'needs login' })?.live).toEqual({
      state: 'waiting-credentials',
      error: 'needs login',
    })
    // 以后新加的状态：算启用，但不说连接状态。
    expect(one({ state: 'hibernating' })).toEqual({ name: 'x', enabled: true, source: 'manager' })
    // 管理服务自己的工具数不读（工具数从工具名数）。
    expect(one({ state: 'connected', toolCount: 9, connectedAt: 1 })?.live).toEqual({
      state: 'connected',
    })
  })

  it('没有这项服务是 absent；格式对不上、调用抛错都是 unrecognized，不猜', () => {
    expect(readManager(undefined)).toEqual(ABSENT)
    const shapes: unknown[] = [
      {},
      { list: () => ({ pubmed: {} }) },
      manager([{ name: 'pubmed', configured: true, status: 'connected' }]),
      manager([{ name: 'pubmed', status: { state: 'connected' } }]),
      manager([{ id: 'pubmed', configured: true, status: { state: 'connected' } }]),
      {
        list: () => {
          throw new Error('disposed')
        },
      },
    ]
    for (const shape of shapes) expect(readManager(shape).kind).toBe('unrecognized')
  })

  it('配置读不出来只是不显示传输方式', () => {
    const read = readManager({ list: () => RC5_VIEWS.slice(0, 1), config: {} })
    expect(read).toMatchObject({ kind: 'read', servers: [{ name: 'pubmed', enabled: true }] })
    // 配置读不出来时也看不出哪些是插件注册的：不标。
    expect(read.kind === 'read' ? read.servers[0] : undefined).not.toHaveProperty('plugin')
  })
})

describe('loader 条目', () => {
  it('读出服务名、传输方式与启用状态；别的插件、坏条目跳过；动态配置看解析后的 config', () => {
    const read = readLoader(
      loader([
        entry('pubmed'),
        entry('tmdb', { disabled: true, transport: 'streamable-http' }),
        { options: { name: '@deepseek-ai/dsh-other', config: { serverName: 'nope' } } },
        null,
        {
          options: { name: MCP_CLIENT_PLUGIN, config: { serverName: { __jsExpr: 'x' } } },
          fiber: { config: { serverName: 'resolved', transport: 'streamable-http' } },
        },
      ]),
    )
    expect(read).toEqual({
      kind: 'read',
      complete: true,
      servers: [
        { name: 'pubmed', enabled: true, source: 'loader', transport: 'stdio' },
        { name: 'tmdb', enabled: false, source: 'loader', transport: 'streamable-http' },
        { name: 'resolved', enabled: true, source: 'loader', transport: 'streamable-http' },
      ],
    })
  })

  it('有 mcp-client 条目读不出服务名：列出读得到的，但不算列全', () => {
    const read = readLoader(loader([entry('pubmed'), { options: { name: MCP_CLIENT_PLUGIN } }]))
    expect(read).toMatchObject({ kind: 'read', complete: false, servers: [{ name: 'pubmed' }] })
    expect(read.kind === 'read' ? read.note : undefined).toContain('读不出服务名')
  })

  it('没有 loader 是 absent；entries 不是可迭代的、迭代时抛错是 unrecognized', () => {
    expect(readLoader(undefined)).toEqual(ABSENT)
    expect(readLoader(loader({ pubmed: {} })).kind).toBe('unrecognized')
    const broken = {
      entries: () => ({
        *[Symbol.iterator]() {
          yield entry('pubmed')
          throw new Error('loader is reloading')
        },
      }),
    }
    expect(readLoader(broken).kind).toBe('unrecognized')
  })
})

describe('工具名', () => {
  it('从 mcp__<服务>__ 前缀读，一律算启用且已连接、带上工具数，永远不算列全', () => {
    expect(readToolNames(['mcp__pubmed__search', 'mcp__pubmed__fetch', 'read_file', 3])).toEqual({
      kind: 'read',
      complete: false,
      servers: [
        { name: 'pubmed', enabled: true, source: 'tools', live: { state: 'connected', tools: 2 } },
      ],
    })
    expect(readToolNames(undefined)).toEqual(ABSENT)
  })
})

describe('合成清单', () => {
  const managerRead = readManager(manager(RC5_VIEWS))
  const tools = readToolNames(['mcp__pubmed__x', 'mcp__web__y'])

  it('同名的留可信的那条：管理服务 > loader > 工具名；按名字排', () => {
    const { response } = mergeSources({
      manager: managerRead,
      loader: readLoader(loader([entry('pubmed'), entry('local')])),
      tools,
    })
    expect(response.complete).toBe(true)
    expect(response.servers.map(({ name, enabled, source }) => [name, enabled, source])).toEqual([
      ['flaky', true, 'manager'],
      ['local', true, 'loader'],
      ['pubmed', true, 'manager'],
      ['tmdb', false, 'manager'],
      ['web', true, 'tools'],
    ])
  })

  it('工具数从工具名补上：已连接的带上；没有连接状态而工具在的算已连接；停用、别的状态不动', () => {
    const { response } = mergeSources({
      manager: readManager(
        manager([
          { name: 'pubmed', configured: true, status: { state: 'connected', toolCount: 99 } },
          { name: 'web', configured: true, status: { state: 'reconnecting', attempt: 1 } },
          { name: 'tmdb', configured: true, status: { state: 'disabled' } },
        ]),
      ),
      loader: readLoader(loader([entry('local')])),
      tools: readToolNames(['mcp__pubmed__a', 'mcp__pubmed__b', 'mcp__web__c', 'mcp__local__d']),
    })
    expect(
      Object.fromEntries(response.servers.map((server) => [server.name, server.live])),
    ).toEqual({
      local: { state: 'connected', tools: 1 },
      pubmed: { state: 'connected', tools: 2 },
      tmdb: undefined,
      web: { state: 'reconnecting' },
    })
  })

  it('网页版（管理服务读懂、loader 里没有 mcp-client 条目）算列全', () => {
    const { response, notes } = mergeSources({
      manager: managerRead,
      loader: readLoader(loader([])),
      tools,
    })
    expect(response).toMatchObject({ available: true, complete: true })
    expect(notes).toEqual([])
  })

  it('早先的 DSH（没有管理服务、loader 读懂）算列全', () => {
    const { response } = mergeSources({
      manager: ABSENT,
      loader: readLoader(loader([entry('pubmed')])),
      tools: ABSENT,
    })
    expect(response).toMatchObject({ available: true, complete: true })
  })

  it('管理服务认不出：哪怕 loader 读懂了也不算列全（服务配在管理服务里），照样列出读到的', () => {
    const { response, notes } = mergeSources({
      manager: readManager({ list: () => 'changed' }),
      loader: readLoader(loader([])),
      tools,
    })
    expect(response).toMatchObject({ available: true, complete: false })
    expect(response.servers.map((server) => server.name)).toEqual(['pubmed', 'web'])
    expect(notes).toHaveLength(1)
  })

  it('只有工具名：读得到、不算列全；哪儿都读不到：available 为假', () => {
    expect(mergeSources({ manager: ABSENT, loader: ABSENT, tools }).response).toMatchObject({
      available: true,
      complete: false,
    })
    expect(mergeSources({ manager: ABSENT, loader: ABSENT, tools: ABSENT }).response).toEqual({
      available: false,
      complete: false,
      servers: [],
    })
  })
})

describe('接到宿主上', () => {
  it('每次现读；认不出的格式记一条日志，同一句只记一次', () => {
    let views: unknown = RC5_VIEWS
    const services: Record<string, unknown> = {
      mcpManager: { list: () => views, config: {} },
    }
    const ctx = {
      get: (name: string) => services[name],
      tools: { schemas: () => [{ name: 'mcp__web__fetch' }] },
    } as unknown as Context
    const logged: string[] = []
    const read = createMcpServers(ctx, (message) => logged.push(message))

    expect(read()).toMatchObject({ complete: true })
    expect(logged).toEqual([])

    views = { changed: true }
    expect(read()).toMatchObject({ available: true, complete: false })
    read()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('list()')
  })
})
