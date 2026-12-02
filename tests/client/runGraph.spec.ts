import { describe, expect, it } from 'vitest'
import { initialState, reduce } from '../../src/client/model/editor.ts'
import { lockedSteps, revertChange } from '../../src/client/model/runGraph.ts'
import { graphChanges } from '../../src/shared/graphDiff.ts'
import { initialRunState } from '../../src/shared/runState.ts'
import { NODE_TYPE, type WorkflowDocument, type WorkflowEdge } from '../../src/shared/types.ts'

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

const BASE: WorkflowDocument = {
  nodes: [
    { id: 'a', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'a' } },
    { id: 'b', type: NODE_TYPE, position: { x: 100, y: 0 }, data: { prompt: 'b' } },
    { id: 'c', type: NODE_TYPE, position: { x: 200, y: 0 }, data: { prompt: 'c' } },
  ],
  edges: [edge('a', 'b'), edge('b', 'c', 'pass')],
  viewport: { x: 0, y: 0, zoom: 1 },
}

describe('runGraph', () => {
  it('revertChange 逐处撤回节点与条件连线改动并恢复删掉的步骤连线', () => {
    const edited: WorkflowDocument = {
      ...BASE,
      nodes: [
        { ...BASE.nodes[0], position: { x: 50, y: 50 } } as WorkflowDocument['nodes'][number],
        { ...BASE.nodes[1], data: { prompt: 'B' } } as WorkflowDocument['nodes'][number],
        { id: 'd', type: NODE_TYPE, position: { x: 0, y: 200 }, data: { prompt: 'd' } },
      ],
      edges: [edge('a', 'b'), edge('a', 'd')],
    }
    const changes = graphChanges(BASE, edited)
    let doc = edited
    for (const change of changes) {
      const reverted = revertChange(BASE, doc, change)
      expect(graphChanges(BASE, reverted)).toHaveLength(graphChanges(BASE, doc).length - 1)
      doc = reverted
    }
    expect(graphChanges(BASE, doc)).toEqual([])
    expect(doc.edges.map((item) => item.id).sort()).toEqual(['a->b', 'b->c#pass'])

    const condEdited: WorkflowDocument = {
      ...BASE,
      edges: [edge('a', 'b'), edge('b', 'c', 'fail')],
    }
    const [condChange] = graphChanges(BASE, condEdited)
    if (condChange === undefined) throw new Error('no change')
    expect(revertChange(BASE, condEdited, condChange).edges).toEqual(BASE.edges)
  })

  it('lockedSteps 锁住已启动/完成的步骤，未运行与无状态运行不锁', () => {
    const state = {
      ...initialRunState({
        instance: 'i',
        workflow: 'w',
        plan: 'p',
        graph: '/g',
        mode: 'auto',
        now: '2026-10-04T10:00:00+08:00',
        steps: ['a', 'b', 'c'],
      }),
      log: [{ at: '2026-10-04T10:00:00+08:00', node: 'b', event: 'start' as const }],
    }
    const locked = lockedSteps({
      ...state,
      nodes: { ...state.nodes, a: { status: 'done', round: 1 } },
    })
    expect(['a', 'b', 'c'].map(locked)).toEqual([true, true, false])
    expect(lockedSteps(null)('a')).toBe(false)
  })

  it('editor replaceDoc 整张替换进撤销栈并释放失效选中', () => {
    let state = reduce(initialState, {
      type: 'loaded',
      name: 'x',
      doc: BASE,
      baseHash: 'h',
      problems: [],
    })
    state = reduce(state, { type: 'select', selection: { kind: 'node', id: 'c' } })
    const smaller = { ...BASE, nodes: BASE.nodes.slice(0, 2), edges: [edge('a', 'b')] }
    state = reduce(state, { type: 'replaceDoc', doc: smaller })
    expect(state.doc).toBe(smaller)
    expect(state.selection).toBeNull()
    expect(reduce(state, { type: 'undo' }).doc).toBe(BASE)
  })
})
