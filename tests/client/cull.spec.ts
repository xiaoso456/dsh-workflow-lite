/**
 * `src/client/model/cull.ts`、`canvasGeometry.ts`、`useCanvasGeometry.ts`：
 * 大图视口裁剪、卡片矩形与整图外框、尺寸表共享与换文档清空。
 */

import { describe, expect, it } from 'vitest'
import { boundsOf, cardRect } from '../../src/client/model/canvasGeometry.ts'
import {
  covers,
  decide,
  MARGIN,
  MIN_MARGIN,
  marginFor,
  mountedIn,
  regionFor,
  viewOf,
} from '../../src/client/model/cull.ts'
import { cardSize, NODE_H, NODE_W, tidy } from '../../src/client/model/layout.ts'
import { sizeTableOf } from '../../src/client/ui/canvas/hooks/useCanvasGeometry.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { idKey } from '../../src/shared/model.ts'
import type { WorkflowDocument, WorkflowNode } from '../../src/shared/types.ts'
import { bigGraph } from '../perf/bigGraph.ts'

const step = (id: string, x: number, y: number): WorkflowNode => ({
  id,
  type: 'wfNode',
  position: { x, y },
  data: { prompt: 'p' },
})

const NONE = new Set<string>()
const noPath = (): undefined => undefined

describe('视口与区域（cull）', () => {
  it('viewOf / regionFor：画布坐标换算、正常留白与缩小时收敛留白', () => {
    const view = viewOf([-200, -100, 2], 1000, 600)
    expect(view).toEqual({ x: 100, y: 50, w: 500, h: 300, zoom: 2 })
    const region = regionFor(view)
    expect(region.x).toBe(100 - 500 * MARGIN)
    expect(region.w).toBe(500 * (1 + 2 * MARGIN))
    expect(region.zoom).toBe(2)

    const far = viewOf([0, 0, 0.25], 1000, 600)
    expect(marginFor(0.25)).toBe(MIN_MARGIN)
    const farRegion = regionFor(far)
    expect(farRegion.w).toBe(far.w * (1 + 2 * MIN_MARGIN))
  })

  it('decide：null→now，区域中心 keep，偏移/放大/温和缩小→later，逼近边缘/大幅缩小超出→now', () => {
    const view = viewOf([0, 0, 1], 1000, 600)
    expect(decide(view, null)).toBe('now')
    const region = regionFor(view)
    expect(decide(view, region)).toBe('keep')
    expect(decide(viewOf([-100, -50, 1], 1000, 600), region)).toBe('keep')
    expect(decide(viewOf([-400, 0, 1], 1000, 600), region)).toBe('later')
    expect(decide(viewOf([-600, 0, 1], 1000, 600), region)).toBe('now')
    expect(decide(viewOf([-500, -300, 2], 1000, 600), region)).toBe('later')
    // 缩小但视野仍完全留在区域内（有余量）：延后到停稳再换，避免缩放中途插拔 DOM。
    expect(decide(viewOf([250, 150, 0.5], 1000, 600), region)).toBe('later')
    // 继续缩小到逼近或超出区域边缘：当场换，不露出空白。
    expect(decide(viewOf([300, 180, 0.4], 1000, 600), region)).toBe('now')

    // covers：整个可见视口在已挂区域内时为真，任一边越界或区域为空为假。
    expect(covers(view, null)).toBe(false)
    expect(covers(view, region)).toBe(true)
    expect(covers(viewOf([-600, 0, 1], 1000, 600), region)).toBe(true)
    expect(covers(viewOf([-800, 0, 1], 1000, 600), region)).toBe(false)
  })
})

describe('mountedIn', () => {
  const doc = {
    nodes: [step('a', 0, 0), step('b', 400, 0), step('far', 9000, 0), step('far2', 9400, 0)],
    edges: [
      { id: 'a->b', source: 'a', target: 'b' },
      { id: 'far->far2', source: 'far', target: 'far2' },
    ],
  } as WorkflowDocument
  const region = { x: -100, y: -100, w: 1000, h: 600 }

  it('挂区域内卡片/线与钉住的卡片/线（含线两端）', () => {
    const inView = mountedIn({
      doc,
      sizes: new Map(),
      region,
      pinnedNodes: NONE,
      pinnedEdges: NONE,
      pathOf: noPath,
    })
    expect([...inView.nodes].sort()).toEqual(['a', 'b'])
    expect([...inView.edges]).toEqual(['a->b'])

    const pinned = mountedIn({
      doc,
      sizes: new Map(),
      region,
      pinnedNodes: new Set(['far']),
      pinnedEdges: new Set(['far->far2']),
      pathOf: noPath,
    })
    expect(pinned.nodes.has('far') && pinned.nodes.has('far2')).toBe(true)
    expect(pinned.edges.has('far->far2')).toBe(true)
  })

  it('横穿长线、lane/bend 走廊伸入与量测大尺寸节点均挂上', () => {
    const across = {
      nodes: [step('l', -5000, 100), step('r', 5000, 100)],
      edges: [{ id: 'l->r', source: 'l', target: 'r' }],
    } as WorkflowDocument
    const gotAcross = mountedIn({
      doc: across,
      sizes: new Map(),
      region,
      pinnedNodes: NONE,
      pinnedEdges: NONE,
      pathOf: noPath,
    })
    expect([...gotAcross.nodes].sort()).toEqual(['l', 'r'])
    expect([...gotAcross.edges]).toEqual(['l->r'])

    const below = {
      nodes: [step('p', 0, -3000), step('q', 400, -3000)],
      edges: [{ id: 'p->q', source: 'p', target: 'q' }],
    } as WorkflowDocument
    const base = { doc: below, sizes: new Map(), region, pinnedNodes: NONE, pinnedEdges: NONE }
    expect(mountedIn({ ...base, pathOf: noPath }).edges.size).toBe(0)
    expect(mountedIn({ ...base, pathOf: () => ({ lane: 200 }) }).edges.has('p->q')).toBe(true)
    expect(
      mountedIn({ ...base, pathOf: () => ({ bend: [[100, 100] as const] }) }).edges.has('p->q'),
    ).toBe(true)

    const tall = { nodes: [step('t', 0, -2000)], edges: [] } as unknown as WorkflowDocument
    const tallBase = { doc: tall, region, pinnedNodes: NONE, pinnedEdges: NONE, pathOf: noPath }
    expect(mountedIn({ ...tallBase, sizes: new Map() }).nodes.size).toBe(0)
    expect(
      mountedIn({ ...tallBase, sizes: new Map([['t', { width: 300, height: 2000 }]]) }).nodes.size,
    ).toBe(1)
  })

  it('大图逐视口不变式：挂着的每条线两头都挂着', async () => {
    const graph = bigGraph(4) as WorkflowDocument
    const positions = await tidy(graph, analyzeGraph(graph))
    const laid = {
      ...graph,
      nodes: graph.nodes.map((node) => ({
        ...node,
        position: positions[node.id] ?? node.position,
      })),
    }
    let partial = 0
    for (let x = -2000; x < 12000; x += 1700) {
      for (let y = -1500; y < 6000; y += 1300) {
        const got = mountedIn({
          doc: laid,
          sizes: new Map(),
          region: regionFor(viewOf([-x, -y, 1], 1400, 900)),
          pinnedNodes: NONE,
          pinnedEdges: NONE,
          pathOf: noPath,
        })
        for (const edge of laid.edges) {
          if (!got.edges.has(edge.id)) continue
          expect(got.nodes.has(idKey(edge.source))).toBe(true)
          expect(got.nodes.has(idKey(edge.target))).toBe(true)
        }
        if (got.nodes.size > 0 && got.nodes.size < laid.nodes.length) partial += 1
      }
    }
    expect(partial).toBeGreaterThan(3)
  })
})

describe('canvasGeometry 与 sizeTableOf', () => {
  it('cardRect（量测尺寸、标称兜底、拖动坐标）与 boundsOf（整图外框/空图 null）', () => {
    const node = step('a', 10, 20)
    expect(cardRect(node, new Map())).toEqual({ x: 10, y: 20, w: NODE_W, h: NODE_H })
    expect(cardRect(node, new Map([['a', { width: 300, height: 90 }]]))).toEqual({
      x: 10,
      y: 20,
      w: 300,
      h: 90,
    })
    expect(cardRect(node, new Map(), { x: -5, y: 7 })).toMatchObject({ x: -5, y: 7 })
    expect(cardSize(node)).toEqual({ w: NODE_W, h: NODE_H })

    const sizes = new Map([['b', { width: 100, height: 400 }]])
    expect(boundsOf([step('a', 0, 0), step('b', 500, -100)], sizes)).toEqual({
      x: 0,
      y: -100,
      w: 600,
      h: Math.max(NODE_H + 100, 400),
    })
    expect(boundsOf([], sizes)).toBeNull()
  })

  it('sizeTableOf 按 getState 共用同一张表，换 loadKey 时清空', () => {
    const getState = (): void => {}
    sizeTableOf({ getState }).set('a', { width: 200, height: 80 })
    expect(sizeTableOf({ getState }).get('a')).toEqual({ width: 200, height: 80 })
    expect(sizeTableOf({ getState: (): void => {} }).size).toBe(0)

    const store = { getState: (): void => {} }
    sizeTableOf(store, 'a#1').set('s1', { width: 216, height: 76 })
    expect(sizeTableOf(store).get('s1')).toEqual({ width: 216, height: 76 })
    expect(sizeTableOf(store, 'a#1').size).toBe(1)
    expect(sizeTableOf(store, 'run:x').size).toBe(0)
  })
})
