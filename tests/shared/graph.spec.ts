import { describe, expect, it } from 'vitest'
import {
  analyzeGraph,
  byId,
  classifyShape,
  compareByCodepoint,
  cycleHasNoExit,
  edgeWhen,
} from '../../src/shared/graph.ts'
import type { WorkflowDocument, WorkflowEdge, WorkflowNode } from '../../src/shared/types.ts'

function node(id: string): WorkflowNode {
  return { id, type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: `prompt of ${id}` } }
}

function edge(source: string, target: string, when?: string): WorkflowEdge {
  return {
    id: when === undefined ? `${source}->${target}` : `${source}->${target}#${when}`,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(when === undefined ? {} : { data: { when } }),
  }
}

function doc(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

const golden = doc(
  [node('scan'), node('auth-review'), node('fix-auth'), node('report')],
  [
    edge('scan', 'auth-review'),
    edge('auth-review', 'fix-auth', 'fail'),
    edge('auth-review', 'report', 'pass'),
    edge('fix-auth', 'auth-review'),
  ],
)

describe('图基础工具', () => {
  it('compareByCodepoint / byId 按码位序排序（大写在小写前）', () => {
    expect(['b', 'a', 'c'].sort(byId)).toEqual(['a', 'b', 'c'])
    expect(compareByCodepoint('Z', 'a')).toBeLessThan(0)
    expect(compareByCodepoint('a', 'a')).toBe(0)
    expect(compareByCodepoint('a', 'ab')).toBeLessThan(0)
  })

  it('classifyShape 四种形态与 edgeWhen 空串归一', () => {
    expect(classifyShape([])).toBe('sequence')
    expect(classifyShape([edge('a', 'b')])).toBe('sequence')
    expect(classifyShape([edge('a', 'b'), edge('a', 'c')])).toBe('fanout')
    expect(classifyShape([edge('a', 'b', 'pass'), edge('a', 'c', 'fail')])).toBe('branch')
    expect(classifyShape([edge('a', 'b'), edge('a', 'c', 'pass')])).toBe('mixed')

    expect(edgeWhen(edge('a', 'b'))).toBeUndefined()
    expect(
      edgeWhen({
        id: 'e',
        source: 'a',
        target: 'b',
        sourceHandle: null,
        targetHandle: null,
        data: { when: '' },
      }),
    ).toBeUndefined()
    expect(edgeWhen(edge('a', 'b', 'pass'))).toBe('pass')
  })
})

describe('analyzeGraph', () => {
  it('黄金示例图：nodeIds、shapes、batches、predecessors、backEdges、cycles 与悬空边', () => {
    const analysis = analyzeGraph(golden)
    expect(analysis.nodeIds).toEqual(['auth-review', 'fix-auth', 'report', 'scan'])
    expect(analysis.shapes.get('auth-review')).toBe('branch')
    expect(analysis.shapes.get('scan')).toBe('sequence')
    expect(analysis.batches).toEqual([
      { nodes: ['scan'] },
      { nodes: ['auth-review'] },
      { nodes: ['fix-auth', 'report'] },
    ])
    expect(analysis.predecessors.get('auth-review')).toEqual(['fix-auth', 'scan'])
    expect(analysis.predecessors.get('scan')).toEqual([])
    expect([...analysis.backEdges]).toEqual(['fix-auth->auth-review'])
    expect(analysis.danglingEdges).toEqual([])
    expect(analysis.cycles).toHaveLength(1)
    const cycle = analysis.cycles[0]!
    expect(cycle.nodes).toEqual(['auth-review', 'fix-auth'])
    expect(cycle.entry).toBe('auth-review')
    expect(cycle.backEdges).toEqual(['fix-auth->auth-review'])
    expect(cycle.exits).toEqual(['auth-review->report#pass'])
    expect(cycleHasNoExit(cycle)).toBe(false)
  })

  it('自环：长度为 1 的循环体，唯一回边是自身', () => {
    const analysis = analyzeGraph(doc([node('a')], [edge('a', 'a')]))
    expect(analysis.cycles).toHaveLength(1)
    expect(analysis.cycles[0]?.nodes).toEqual(['a'])
    expect(analysis.cycles[0]?.backEdges).toEqual(['a->a'])
    expect(analysis.shapes.get('a')).toBe('sequence')
  })

  it('三节点无出口环：环外入边定入口，cycleHasNoExit 为 true', () => {
    const analysis = analyzeGraph(
      doc(
        [node('start'), node('a'), node('b'), node('c')],
        [edge('start', 'a'), edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
      ),
    )
    expect(analysis.cycles).toHaveLength(1)
    const cycle = analysis.cycles[0]!
    expect(cycle.nodes).toEqual(['a', 'b', 'c'])
    expect(cycle.entry).toBe('a')
    expect(cycle.backEdges).toEqual(['c->a'])
    expect(cycle.exits).toEqual([])
    expect(cycleHasNoExit(cycle)).toBe(true)
  })

  it('纯环入口决胜规则：先避开依赖产出后才运行的节点，其次挑条件回边目标，最后取最小 id', () => {
    // 1. 产出依赖：challenge 读 judge.md，不能当第一轮起点
    const judgeMd = {
      id: 'res-judge',
      type: 'wfResource' as const,
      position: { x: 0, y: 0 },
      data: { items: [{ kind: 'file' as const, value: 'judge.md' }] },
    }
    const withRes = analyzeGraph(
      doc(
        [...['recon', 'design', 'judge', 'challenge'].map(node), judgeMd],
        [
          edge('recon', 'design'),
          edge('design', 'judge'),
          edge('judge', 'challenge', 'pass'),
          edge('judge', 'recon', 'fail'),
          edge('challenge', 'recon', 'fail'),
          edge('judge', 'res-judge'),
          edge('res-judge', 'challenge'),
        ],
      ),
    )
    expect(withRes.cycles[0]?.entry).toBe('recon')
    expect(withRes.batches.map((b) => b.nodes)).toEqual([
      ['recon'],
      ['design'],
      ['judge'],
      ['challenge'],
    ])
    expect([...withRes.backEdges].sort()).toEqual(['challenge->recon#fail', 'judge->recon#fail'])

    // 2. 条件回边目标优先（即便 B 码位更小）
    expect(
      analyzeGraph(doc([node('a'), node('B')], [edge('a', 'B'), edge('B', 'a', 'fail')])).cycles[0]
        ?.entry,
    ).toBe('a')

    // 3. 对称无提示时取最小 id
    expect(
      analyzeGraph(doc([node('b'), node('a')], [edge('a', 'b'), edge('b', 'a')])).cycles[0]?.entry,
    ).toBe('a')
  })

  it('多环交叠的强连通分量合并为一个循环体', () => {
    const analysis = analyzeGraph(
      doc(
        [node('a'), node('b'), node('c')],
        [edge('a', 'b'), edge('b', 'a'), edge('a', 'c'), edge('c', 'a')],
      ),
    )
    expect(analysis.cycles).toHaveLength(1)
    expect(analysis.cycles[0]?.nodes).toEqual(['a', 'b', 'c'])
    expect(analysis.cycles[0]?.backEdges.length).toBeGreaterThanOrEqual(1)
  })

  it('DAG 并行扇出与按最长路径分层', () => {
    const fanout = analyzeGraph(
      doc([node('root'), node('x'), node('y')], [edge('root', 'x'), edge('root', 'y')]),
    )
    expect(fanout.shapes.get('root')).toBe('fanout')
    expect(fanout.batches).toEqual([{ nodes: ['root'] }, { nodes: ['x', 'y'] }])

    const longest = analyzeGraph(
      doc([node('a'), node('b'), node('c')], [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')]),
    )
    expect(longest.batches).toEqual([{ nodes: ['a'] }, { nodes: ['b'] }, { nodes: ['c'] }])
  })

  it('边界：空图、悬空边隔离与大小写不敏感端点解析', () => {
    const empty = analyzeGraph(doc([], []))
    expect(empty).toMatchObject({ nodeIds: [], batches: [], cycles: [] })

    const dangling = analyzeGraph(doc([node('a')], [edge('a', 'ghost')]))
    expect(dangling.danglingEdges.map((e) => e.id)).toEqual(['a->ghost'])
    expect(dangling.batches).toEqual([{ nodes: ['a'] }])
    expect(dangling.successors.get('a')).toEqual([])

    const mixedCase = analyzeGraph(doc([node('Scan'), node('fix')], [edge('fix', 'scan')]))
    expect(mixedCase.danglingEdges).toEqual([])
    expect(mixedCase.successors.get('fix')).toEqual(['Scan'])
  })
})
