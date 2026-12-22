import { describe, expect, it } from 'vitest'
import {
  NODE_TYPE,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'
import { versionChanges } from '../../src/shared/versionChanges.ts'

function step(id: string, data: { label?: string; prompt?: string } = {}, x = 0): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x, y: 0 }, data }
}

function doc(nodes: WorkflowNode[], extra: Partial<WorkflowDocument> = {}): WorkflowDocument {
  return { nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, ...extra }
}

function edge(source: string, target: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, sourceHandle: null, targetHandle: null }
}

describe('versionChanges', () => {
  it('加、改、删各点名（删掉的名字取自前一版），连线只数条数', () => {
    const base = doc([step('a', { label: '拆解' }), step('b', { label: '实现' }), step('c')], {
      edges: [edge('a', 'b')],
    })
    const next = doc(
      [
        step('a', { label: '拆解', prompt: '改过' }),
        step('b', { label: '实现' }),
        step('d', { label: '评审' }),
      ],
      {
        edges: [edge('b', 'a')],
      },
    )
    expect(versionChanges(base, next)).toEqual({
      added: { names: ['评审'], total: 1 },
      changed: { names: ['拆解'], total: 1 },
      removed: { names: ['c'], total: 1 },
      edges: 2,
    })
  })

  it('一类里太多时只点前几个名，总数照给', () => {
    const many = Array.from({ length: 11 }, (_, index) => step(`s${index}`))
    const { added } = versionChanges(doc([]), doc(many)) ?? {}
    expect(added?.total).toBe(11)
    expect(added?.names).toEqual(many.slice(0, 8).map((node) => node.id))
  })

  it('设置不同要说；只挪了卡片才说布局；只动视口没得说', () => {
    const base = doc([step('a')])
    expect(versionChanges(base, doc([step('a')], { settings: { runState: true } }))).toEqual({
      settings: true,
    })
    expect(versionChanges(base, doc([step('a', {}, 40)]))).toEqual({ layout: true })
    expect(versionChanges(base, doc([step('a', { prompt: 'x' }, 40)]))).toEqual({
      changed: { names: ['a'], total: 1 },
    })
    expect(versionChanges(base, { ...base, viewport: { x: 9, y: 9, zoom: 2 } })).toBeNull()
  })
})
