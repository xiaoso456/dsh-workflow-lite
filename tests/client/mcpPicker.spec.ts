/**
 * 资源面板里 MCP 服务的取数：清单筛选、种类图标与文案键。
 */

import { describe, expect, it } from 'vitest'
import { filterMcpServers, KIND_ICON, KIND_LABEL } from '../../src/client/ui/kit/resourceUi.ts'
import type { McpCatalog } from '../../src/shared/mcp/catalog.ts'

const CATALOG: McpCatalog = {
  available: true,
  complete: true,
  servers: [
    { name: 'pubmed', enabled: true, source: 'loader', transport: 'stdio' },
    { name: 'tmdb', enabled: false, source: 'loader', transport: 'streamable-http' },
  ],
}

describe('MCP 服务的清单', () => {
  it('筛选按名字（不分大小写）；空筛选原样返回', () => {
    expect(filterMcpServers(CATALOG.servers, '')).toEqual(CATALOG.servers)
    expect(filterMcpServers(CATALOG.servers, 'PUB')).toEqual([CATALOG.servers[0]])
    expect(filterMcpServers(CATALOG.servers, 'nope')).toEqual([])
  })

  it('画布上的 MCP 有自己的图标与文案', () => {
    expect(KIND_ICON.mcp).toBe('wrench')
    expect(KIND_LABEL.mcp).toBe('res.kind.mcp')
  })
})
