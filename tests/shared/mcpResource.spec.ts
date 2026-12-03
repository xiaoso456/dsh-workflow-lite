/**
 * 资源里的 `mcp`：读入 / 起名、写法校验、按主机清单给警告、编译进计划与任务描述。
 */

import { describe, expect, it } from 'vitest'
import { buildPlan, buildTaskTexts } from '../../src/shared/compile.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { makeEdgeId, readResourceData, resourceIdFor } from '../../src/shared/model.ts'
import type {
  McpInventory,
  PlanFacts,
  ResourceItem,
  ResourceNode,
  StepNode,
  WorkflowDocument,
  WorkflowEdge,
} from '../../src/shared/types.ts'
import { itemProblem, validateDocument } from '../../src/shared/validate.ts'

function step(id: string): StepNode {
  return { id, type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: `做 ${id}` } }
}

function resource(id: string, items: ResourceItem[]): ResourceNode {
  return { id, type: 'wfResource', position: { x: 0, y: 0 }, data: { items } }
}

function edge(source: string, target: string): WorkflowEdge {
  return {
    id: makeEdgeId(source, target),
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
  }
}

function doc(nodes: WorkflowDocument['nodes'], edges: WorkflowEdge[]): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

function facts(document: WorkflowDocument): PlanFacts {
  return { name: 'g', document, cwd: '/w', payloadPaths: new Map() }
}

const PORTABLE = { skill: { bundled: new Set<string>(), needs: [], absolute: [] } }

const INVENTORY: McpInventory = {
  available: true,
  servers: [
    { name: 'pubmed', enabled: true },
    { name: 'tmdb', enabled: false },
  ],
}

/** 一张图：scan 读一个 MCP 资源。 */
function mcpGraph(items: ResourceItem[]): WorkflowDocument {
  return doc([step('scan'), resource('res-mcp', items)], [edge('res-mcp', 'scan')])
}

function mcpWarnings(document: WorkflowDocument, mcp: McpInventory | undefined) {
  return validateDocument(document, {
    workflowName: 'g',
    maxNodes: 50,
    ...(mcp ? { mcp } : {}),
  }).warning.filter((problem) => problem.code.startsWith('mcp_'))
}

describe('读入与写法', () => {
  it('mcp 项连着说明一起读进来；起名用服务名', () => {
    const data = readResourceData({
      items: [{ kind: 'mcp', value: 'pubmed', note: '查文献' }],
    })
    expect(data.items).toEqual([{ kind: 'mcp', value: 'pubmed', note: '查文献' }])
    expect(resourceIdFor(data, () => false)).toBe('res-pubmed')
  })

  it('服务名只收字母、数字、_ 和 -（最多 32 个）；@ 开头是一组服务', () => {
    expect(itemProblem({ kind: 'mcp', value: 'pubmed' })).toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'mcp_web-2' })).toBeNull()
    expect(itemProblem({ kind: 'mcp', value: '@研究' })).toBeNull()
    expect(itemProblem({ kind: 'mcp', value: '@' })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'has space' })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'x'.repeat(33) })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: '中文名' })).not.toBeNull()
  })
})

describe('按主机清单给警告', () => {
  it('服务在、已启用：不报', () => {
    expect(mcpWarnings(mcpGraph([{ kind: 'mcp', value: 'pubmed' }]), INVENTORY)).toEqual([])
  })

  it('没配过：给 mcp_server_missing，挂在资源节点上', () => {
    const warnings = mcpWarnings(mcpGraph([{ kind: 'mcp', value: 'nope' }]), INVENTORY)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ code: 'mcp_server_missing', node: 'res-mcp' })
    expect(warnings[0]?.message).toContain('nope')
  })

  it('配了但停用：给 mcp_server_disabled', () => {
    const warnings = mcpWarnings(mcpGraph([{ kind: 'mcp', value: 'tmdb' }]), INVENTORY)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ code: 'mcp_server_disabled', node: 'res-mcp' })
  })

  it('@ 分组不按单个服务查；看不出 MCP 配置时一个都不报', () => {
    expect(mcpWarnings(mcpGraph([{ kind: 'mcp', value: '@研究' }]), INVENTORY)).toEqual([])
    expect(mcpWarnings(mcpGraph([{ kind: 'mcp', value: 'nope' }]), undefined)).toEqual([])
    expect(
      mcpWarnings(mcpGraph([{ kind: 'mcp', value: 'nope' }]), {
        available: false,
        servers: [],
      }),
    ).toEqual([])
  })
})

describe('编译进计划', () => {
  it('计划总览写 MCP 服务名，任务描述交代工具名前缀', () => {
    const document = mcpGraph([{ kind: 'mcp', value: 'pubmed', note: '先查近五年' }])
    const { plan, problems } = buildPlan(facts(document), analyzeGraph(document))
    expect(problems).toEqual([])
    expect(plan).toContain('- `res-mcp`：MCP `pubmed`')
    expect(plan).not.toContain('先查近五年')

    const texts = buildTaskTexts(facts(document), analyzeGraph(document))
    const task = texts.get('scan') ?? ''
    expect(task).toContain('MCP：`pubmed`')
    expect(task).toContain('mcp__pubmed__')
    expect(task).toContain('先查近五年')
  })

  it('@ 开头写成 MCP 分组，不拼工具名前缀；通用口径不提 mcp__', () => {
    const document = mcpGraph([{ kind: 'mcp', value: '@研究' }])
    const dsh = buildTaskTexts(facts(document), analyzeGraph(document)).get('scan') ?? ''
    expect(dsh).toContain('MCP 分组：`@研究`')
    expect(dsh).not.toContain('mcp__@研究__')

    const portable =
      buildTaskTexts(facts(document), analyzeGraph(document), PORTABLE).get('scan') ?? ''
    expect(portable).toContain('MCP 分组：`@研究`')
    expect(portable).not.toContain('mcp__')
  })
})
