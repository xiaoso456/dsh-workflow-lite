/**
 * `src/shared/graphDiff.ts`：两版图之间改了什么（含哪些变化进计划）。
 * `src/shared/runSync.ts`：图改了以后状态怎么跟着对齐。
 */

import { describe, expect, it } from 'vitest'
import { affectsPlan, describeGraphChange, graphChanges } from '../../src/shared/graphDiff.ts'
import { isStep } from '../../src/shared/model.ts'
import { graphFacts, initialRunState, type RunState } from '../../src/shared/runState.ts'
import { applySync, hasHistory, syncOps } from '../../src/shared/runSync.ts'
import {
  NODE_TYPE,
  type NodeData,
  RESOURCE_TYPE,
  type WorkflowDocument,
  type WorkflowEdge,
} from '../../src/shared/types.ts'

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
    { id: 'scan', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'a' } },
    {
      id: 'review',
      type: NODE_TYPE,
      position: { x: 100, y: 0 },
      data: { prompt: 'b', label: '审查' },
    },
    { id: 'fix', type: NODE_TYPE, position: { x: 200, y: 0 }, data: { prompt: 'c' } },
    { id: 'report', type: NODE_TYPE, position: { x: 300, y: 0 }, data: { prompt: 'd' } },
    {
      id: 'notes',
      type: RESOURCE_TYPE,
      position: { x: 100, y: 200 },
      data: { items: [{ kind: 'file', value: 'notes.md' }] },
    },
  ],
  edges: [
    edge('scan', 'review'),
    edge('review', 'report', 'pass'),
    edge('review', 'fix', 'fail'),
    edge('review', 'notes'),
  ],
  viewport: { x: 0, y: 0, zoom: 1 },
}

function patch(id: string, data: Partial<NodeData>): WorkflowDocument {
  return {
    ...BASE,
    nodes: BASE.nodes.map((node) =>
      node.id === id && isStep(node) ? { ...node, data: { ...node.data, ...data } } : node,
    ),
  }
}

describe('graphChanges', () => {
  it('忽略视口变化；改步骤字段区分进计划与仅展示（description/view）', () => {
    expect(graphChanges(BASE, { ...BASE, viewport: { x: 5, y: 5, zoom: 2 } })).toEqual([])

    const next = patch('review', { prompt: 'B', description: '看一遍' })
    const changes = graphChanges(BASE, next)
    expect(changes).toEqual([
      { object: 'step', kind: 'changed', id: 'review', fields: ['description', 'prompt'] },
    ])
    expect(affectsPlan(changes[0] as never)).toBe(true)
    expect(describeGraphChange(changes[0] as never, BASE, next)).toBeTruthy()

    const cosmetic = graphChanges(BASE, patch('review', { description: '看一遍' }))
    expect(cosmetic.map(affectsPlan)).toEqual([false])

    const viewOnly = graphChanges(BASE, {
      ...BASE,
      nodes: BASE.nodes.map((n) =>
        n.id === 'notes' && n.type === RESOURCE_TYPE
          ? { ...n, data: { ...n.data, view: { width: 480, height: 300 } } }
          : n,
      ),
    })
    expect(viewOnly).toEqual([
      { object: 'resource', kind: 'changed', id: 'notes', fields: ['view'] },
    ])
    expect(affectsPlan(viewOnly[0] as never)).toBe(false)
  })

  it('开关微停算改了这一步，要告诉模型', () => {
    const on = patch('review', { pauseAfter: true })
    const changes = graphChanges(BASE, on)
    expect(changes).toEqual([
      { object: 'step', kind: 'changed', id: 'review', fields: ['pauseAfter'] },
    ])
    expect(changes.every(affectsPlan)).toBe(true)
    expect(describeGraphChange(changes[0] as never, BASE, on)).toContain('改了本步完成后微停')
    // 关掉（字段去掉）也是一处。
    expect(graphChanges(on, BASE).map((change) => change.fields)).toEqual([['pauseAfter']])
  })

  it('增删步骤连带边合成一处，不拆成多余边改动', () => {
    const added: WorkflowDocument = {
      ...BASE,
      nodes: [
        ...BASE.nodes,
        { id: 'lint', type: NODE_TYPE, position: { x: 0, y: 300 }, data: { prompt: 'l' } },
      ],
      edges: [...BASE.edges, edge('scan', 'lint')],
    }
    expect(graphChanges(BASE, added)).toEqual([
      { object: 'step', kind: 'added', id: 'lint', fields: [] },
    ])

    const removed: WorkflowDocument = {
      ...BASE,
      nodes: BASE.nodes.filter((n) => n.id !== 'fix'),
      edges: BASE.edges.filter((e) => e.target !== 'fix'),
    }
    expect(graphChanges(BASE, removed)).toEqual([
      { object: 'step', kind: 'removed', id: 'fix', fields: [] },
    ])
  })

  it('改条件换边 id 按两端识别成一条边改动；新连、删线各算一处', () => {
    const next: WorkflowDocument = {
      ...BASE,
      edges: [
        edge('scan', 'review'),
        edge('review', 'report', 'ok'),
        edge('review', 'notes'),
        edge('fix', 'report'),
      ],
    }
    const changes = graphChanges(BASE, next)
    expect(changes).toEqual([
      { object: 'edge', kind: 'removed', id: 'review->fix#fail', fields: [] },
      {
        object: 'edge',
        kind: 'changed',
        id: 'review->report#ok',
        was: 'review->report#pass',
        fields: ['when'],
      },
      { object: 'edge', kind: 'added', id: 'fix->report', fields: [] },
    ])
    expect(describeGraphChange(changes[1] as never, BASE, next)).toBeTruthy()
  })

  it('挪卡片合成一处布局排在最后且不进计划；资源内容改动进计划', () => {
    const next = {
      ...BASE,
      nodes: BASE.nodes.map((node) =>
        node.id === 'scan'
          ? { ...node, position: { x: 9, y: 9 } }
          : node.id === 'notes' && node.type === RESOURCE_TYPE
            ? {
                ...node,
                position: { x: 1, y: 1 },
                data: { items: [{ kind: 'file' as const, value: 'notes.md', note: '只写结论' }] },
              }
            : node,
      ),
    }
    const changes = graphChanges(BASE, next)
    expect(changes).toEqual([
      { object: 'resource', kind: 'changed', id: 'notes', fields: ['items'] },
      { object: 'layout', kind: 'changed', id: '', fields: ['scan', 'notes'] },
    ])
    expect(changes.map(affectsPlan)).toEqual([true, false])
  })
})

describe('runSync', () => {
  function state(): RunState {
    const base = initialRunState({
      instance: 'i',
      workflow: 'w',
      plan: 'p1',
      graph: '/g.json',
      mode: 'auto',
      now: '2026-10-04T10:00:00+08:00',
      steps: ['scan', 'review', 'fix', 'report'],
    })
    return {
      ...base,
      next: ['fix', 'report'],
      nodes: {
        ...base.nodes,
        scan: { status: 'done', round: 1, finishedAt: '2026-10-04T10:01:00+08:00' },
        review: { status: 'done', round: 1, verdict: 'pass' },
      },
      log: [{ at: '2026-10-04T10:01:00+08:00', node: 'scan', event: 'done', round: 1 }],
    }
  }

  it('补新步骤、删消失步骤、剪掉 next 与失效 verdict、换新 plan，且不改原件', () => {
    const next: WorkflowDocument = {
      ...BASE,
      nodes: [
        ...BASE.nodes.filter((n) => n.id !== 'fix'),
        { id: 'lint', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'l' } },
      ],
      edges: [edge('scan', 'review'), edge('review', 'report'), edge('review', 'lint')],
    }
    const ops = syncOps(state(), graphFacts(next), 'p2')
    expect(ops).toEqual([
      { path: ['plan'], to: 'p2' },
      { path: ['nodes', 'lint'], to: { status: 'pending' } },
      { path: ['nodes', 'review', 'verdict'], to: null },
      { path: ['nodes', 'fix'], to: null },
      { path: ['next'], to: ['report'] },
    ])
    const synced = applySync(state(), ops)
    expect(Object.keys(synced.nodes).sort()).toEqual(['lint', 'report', 'review', 'scan'])
    expect(synced.nodes.review).toEqual({ status: 'done', round: 1 })
    expect(synced.plan).toBe('p2')
    expect(state().nodes.fix).toEqual({ status: 'pending' })
  })

  it('无改动返回空操作，hasHistory 识别非 pending 或流水有记录的步骤', () => {
    expect(syncOps(state(), graphFacts(BASE))).toEqual([])
    expect(hasHistory(state(), 'scan')).toBe(true)
    expect(hasHistory(state(), 'review')).toBe(true)
    expect(hasHistory(state(), 'fix')).toBe(false)
  })
})
