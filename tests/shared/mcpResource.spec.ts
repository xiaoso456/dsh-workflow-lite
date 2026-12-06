/**
 * 资源里的 `mcp`：读入 / 起名、写法校验、对着这台 DSH 的服务清单查用不用得上、编译进计划与任务描述。
 */

import { describe, expect, it } from 'vitest'
import { buildPlan, buildTaskTexts } from '../../src/shared/compile.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import type { McpCatalog } from '../../src/shared/mcp/catalog.ts'
import { mcpItemIssues, mcpNames, mcpSpots, mcpState } from '../../src/shared/mcp/check.ts'
import { makeEdgeId, readResourceData, resourceIdFor } from '../../src/shared/model.ts'
import type {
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

const CATALOG: McpCatalog = {
  available: true,
  complete: true,
  servers: [
    { name: 'pubmed', enabled: true, source: 'manager' },
    { name: 'tmdb', enabled: false, source: 'manager' },
  ],
}

/** 一张图：scan 读一个 MCP 资源。 */
function mcpGraph(items: ResourceItem[]): WorkflowDocument {
  return doc([step('scan'), resource('res-mcp', items)], [edge('res-mcp', 'scan')])
}

describe('读入与写法', () => {
  it('mcp 项连着说明一起读进来；起名用服务名', () => {
    const data = readResourceData({
      items: [{ kind: 'mcp', value: 'pubmed', note: '查文献' }],
    })
    expect(data.items).toEqual([{ kind: 'mcp', value: 'pubmed', note: '查文献' }])
    expect(resourceIdFor(data, () => false)).toBe('res-pubmed')
  })

  it('服务名只收字母、数字、_ 和 -（最多 32 个）', () => {
    expect(itemProblem({ kind: 'mcp', value: 'pubmed' })).toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'mcp_web-2' })).toBeNull()
    expect(itemProblem({ kind: 'mcp', value: '@research' })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'has space' })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: 'x'.repeat(33) })).not.toBeNull()
    expect(itemProblem({ kind: 'mcp', value: '中文名' })).not.toBeNull()
  })
})

describe('对着这台 DSH 的服务清单查', () => {
  it('服务在、已启用：不报；没配、停用各报一条，挂在资源卡上', () => {
    const document = mcpGraph([
      { kind: 'mcp', value: 'pubmed' },
      { kind: 'mcp', value: 'nope' },
      { kind: 'mcp', value: 'tmdb' },
    ])
    expect(mcpSpots(CATALOG, document)).toEqual([
      { node: 'res-mcp', title: expect.any(String), name: 'nope', kind: 'missing' },
      { node: 'res-mcp', title: expect.any(String), name: 'tmdb', kind: 'disabled' },
    ])
  })

  it('清单没读到、看不出 MCP 配置时不报（不知道）', () => {
    const items: ResourceItem[] = [{ kind: 'mcp', value: 'nope' }]
    expect(mcpItemIssues(null, items)).toEqual([])
    expect(mcpItemIssues({ available: false, complete: false, servers: [] }, items)).toEqual([])
  })

  it('清单没列全：列出来的照样分启用、停用，没列出来的说不准、不报「没有配」', () => {
    const partial: McpCatalog = { ...CATALOG, complete: false }
    expect(mcpState(partial, 'pubmed')).toBe('enabled')
    expect(mcpState(partial, 'tmdb')).toBe('disabled')
    expect(mcpState(partial, 'nope')).toBeNull()
    expect(mcpState(CATALOG, 'nope')).toBe('missing')
    expect(
      mcpItemIssues(partial, [
        { kind: 'mcp', value: 'nope' },
        { kind: 'mcp', value: 'tmdb' },
      ]),
    ).toEqual([{ name: 'tmdb', kind: 'disabled' }])
  })

  it('不进图的校验：换台机器才有的问题，图本身没错', () => {
    const report = validateDocument(mcpGraph([{ kind: 'mcp', value: 'nope' }]), {
      workflowName: 'g',
      maxNodes: 50,
    })
    expect([...report.warning, ...report.compile].map((problem) => problem.code)).not.toContain(
      'mcp_unavailable',
    )
  })

  it('图里写到的服务名：去重、排序，空的不算', () => {
    const document = mcpGraph([
      { kind: 'mcp', value: 'tmdb' },
      { kind: 'mcp', value: 'pubmed' },
      { kind: 'mcp', value: ' ' },
      { kind: 'file', value: 'a.md' },
    ])
    expect(mcpNames(document)).toEqual(['pubmed', 'tmdb'])
    expect(mcpNames(null)).toEqual([])
  })
})

describe('编译进计划', () => {
  it('计划总览写 MCP 服务名，任务描述里一项只写名字和说明', () => {
    const document = mcpGraph([{ kind: 'mcp', value: 'pubmed', note: '先查近五年' }])
    const { plan, problems } = buildPlan(facts(document), analyzeGraph(document))
    expect(problems).toEqual([])
    expect(plan).toContain('- `res-mcp`：MCP `pubmed`')
    expect(plan).not.toContain('先查近五年')

    const task = buildTaskTexts(facts(document), analyzeGraph(document)).get('scan') ?? ''
    expect(task).toContain('MCP：`pubmed`。说明：先查近五年')
  })

  it('不写工具名的拼法，也不交代用不了时怎么办（那归「检查」管）', () => {
    const document = mcpGraph([{ kind: 'mcp', value: 'pubmed' }])
    for (const options of [undefined, PORTABLE]) {
      const facts1 = facts(document)
      const texts = [
        buildPlan(facts1, analyzeGraph(document), options).plan,
        ...buildTaskTexts(facts1, analyzeGraph(document), options).values(),
      ]
      for (const text of texts) {
        expect(text).not.toContain('mcp__')
        expect(text).not.toContain('别假装用过')
      }
    }
  })

  it('导出成 skill 时约定里不提 MCP（服务配置不随包带走）', () => {
    const document = mcpGraph([{ kind: 'mcp', value: 'pubmed' }])
    const { plan } = buildPlan(facts(document), analyzeGraph(document), PORTABLE)
    expect(plan).toContain('MCP `pubmed`')
    expect(plan.split('\n').find((line) => line.includes('**资源**'))).not.toContain('MCP')
  })
})
