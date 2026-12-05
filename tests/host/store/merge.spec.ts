import { describe, expect, it } from 'vitest'

import { mergeDocuments } from '../../../src/host/store/merge.ts'
import {
  type EdgeData,
  NODE_TYPE,
  type NodeData,
  type Point,
  type Viewport,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../../src/shared/types.ts'

function node(id: string, data: NodeData = {}, position: Point = { x: 0, y: 0 }): WorkflowNode {
  return { id, type: NODE_TYPE, position, data }
}

function edge(id: string, source: string, target: string, data?: EdgeData): WorkflowEdge {
  return {
    id,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(data === undefined ? {} : { data }),
  }
}

function doc(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[] = [],
  viewport: Viewport = { x: 0, y: 0, zoom: 1 },
  settings?: WorkflowDocument['settings'],
): WorkflowDocument {
  return { nodes, edges, viewport, ...(settings === undefined ? {} : { settings }) }
}

function promptOf(document: WorkflowDocument, id: string): string | undefined {
  const found = document.nodes.find((item) => item.id === id)
  return found !== undefined && found.type === 'wfNode' ? found.data.prompt : undefined
}

describe('mergeDocuments', () => {
  it('不同节点/边各自修改、各自新增及单方删除均自动合并无冲突', () => {
    const base = doc(
      [node('a', { prompt: 'A' }), node('b', { prompt: 'B' }), node('drop', { prompt: 'D' })],
      [edge('a->b', 'a', 'b'), edge('b->a', 'b', 'a')],
    )
    const mine = doc(
      [
        node('a', { prompt: 'A2' }),
        node('b', { prompt: 'B' }),
        node('drop', { prompt: 'D' }),
        node('mine'),
      ],
      [edge('a->b', 'a', 'b', { when: 'pass' }), edge('b->a', 'b', 'a')],
    )
    const theirs = doc(
      [node('a', { prompt: 'A' }), node('b', { prompt: 'B2' }), node('theirs')],
      [edge('a->b', 'a', 'b'), edge('b->a', 'b', 'a', { when: 'fail', handoff: { note: 'n' } })],
    )

    const result = mergeDocuments(base, mine, theirs)
    expect(result.conflictIds).toEqual([])
    expect(promptOf(result.document, 'a')).toBe('A2')
    expect(promptOf(result.document, 'b')).toBe('B2')
    expect(result.document.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'mine', 'theirs'])
    const edgesById = new Map(result.document.edges.map((e) => [e.id, e]))
    expect(edgesById.get('a->b')?.data).toEqual({ when: 'pass' })
    expect(edgesById.get('b->a')?.data).toEqual({ when: 'fail', handoff: { note: 'n' } })
  })

  it('同节点、增删冲突、同增不同内容、同边及资源节点均按本地优先报冲突', () => {
    const clashNode = mergeDocuments(
      doc([node('a', { prompt: 'A' })]),
      doc([node('a', { prompt: 'mine' })]),
      doc([node('a', { prompt: 'theirs' })]),
    )
    expect(clashNode.conflictIds).toEqual(['a'])
    expect(promptOf(clashNode.document, 'a')).toBe('mine')

    expect(
      mergeDocuments(
        doc([node('a', { prompt: 'A' })]),
        doc([]),
        doc([node('a', { prompt: 'theirs' })]),
      ).conflictIds,
    ).toEqual(['a'])

    expect(
      mergeDocuments(
        doc([]),
        doc([node('a', { prompt: 'mine' })]),
        doc([node('a', { prompt: 'theirs' })]),
      ).conflictIds,
    ).toEqual(['a'])

    const clashEdge = mergeDocuments(
      doc([node('a'), node('b')], [edge('a->b', 'a', 'b')]),
      doc([node('a'), node('b')], [edge('a->b', 'a', 'b', { handoff: false })]),
      doc([node('a'), node('b')], [edge('a->b', 'a', 'b', { update: true })]),
    )
    expect(clashEdge.conflictIds).toEqual(['a->b'])
    expect(clashEdge.document.edges[0]?.data?.handoff).toBe(false)

    const resNode = (path: string): WorkflowNode => ({
      id: 'f',
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { items: [{ kind: 'file', value: path }] },
    })
    expect(
      mergeDocuments(doc([resNode('a')]), doc([resNode('b')]), doc([resNode('c')])).conflictIds,
    ).toEqual(['f'])
    expect(
      mergeDocuments(doc([resNode('a')]), doc([resNode('a')]), doc([resNode('b')])).conflictIds,
    ).toEqual([])
  })

  it('viewport、节点位置不报冲突（本地优先），且 data 与坐标修改可正交合并', () => {
    const base = doc([node('a', { prompt: 'A' }, { x: 0, y: 0 })], [], { x: 0, y: 0, zoom: 1 })
    const orthogonal = mergeDocuments(
      base,
      doc([node('a', { prompt: 'A2' }, { x: 0, y: 0 })], [], { x: 10, y: 10, zoom: 1.5 }),
      doc([node('a', { prompt: 'A' }, { x: 8, y: 9 })], [], { x: -5, y: -5, zoom: 2 }),
    )
    expect(orthogonal.conflictIds).toEqual([])
    expect(orthogonal.document.viewport).toEqual({ x: 10, y: 10, zoom: 1.5 })
    expect(promptOf(orthogonal.document, 'a')).toBe('A2')
    expect(orthogonal.document.nodes[0]?.position).toEqual({ x: 8, y: 9 })

    const bothMoved = mergeDocuments(
      base,
      doc([node('a', { prompt: 'A' }, { x: 5, y: 5 })]),
      doc([node('a', { prompt: 'A' }, { x: 100, y: 40 })]),
    )
    expect(bothMoved.conflictIds).toEqual([])
    expect(bothMoved.document.nodes[0]?.position).toEqual({ x: 5, y: 5 })
  })

  it('settings 按字段合并与清除，同一设置项异值冲突', () => {
    const base = doc([node('a')], [], undefined, { outputRoot: 'out' })
    const merged = mergeDocuments(
      base,
      doc([node('a')], [], undefined, { outputRoot: 'build/out', reuse: 'fresh' }),
      doc([node('a')], [], undefined, {
        outputRoot: 'out',
        mode: 'team',
        setGoal: false,
        runState: true,
      }),
    )
    expect(merged.conflictIds).toEqual([])
    expect(merged.document.settings).toEqual({
      outputRoot: 'build/out',
      reuse: 'fresh',
      mode: 'team',
      setGoal: false,
      runState: true,
    })

    const clash = mergeDocuments(
      base,
      doc([node('a')], [], undefined, { outputRoot: 'mine' }),
      doc([node('a')], [], undefined, { outputRoot: 'theirs' }),
    )
    expect(clash.conflictIds).toEqual(['settings'])
    expect(clash.document.settings).toEqual({ outputRoot: 'mine' })

    expect(mergeDocuments(base, base, doc([node('a')])).document.settings).toBeUndefined()
  })
})
