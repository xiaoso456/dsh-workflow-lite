/**
 * 资源卡的画布展示：可展示种类、默认项回落、缩放尺寸计算与布局让位。
 */
import { describe, expect, it } from 'vitest'
import {
  DISPLAY_HEAD,
  displayableItems,
  displayCardSize,
  displayKindOf,
  displayOf,
  dragZoom,
  snapView,
  stepZoom,
} from '../../src/client/model/display.ts'
import {
  COL_STEP,
  cardSize,
  NODE_H,
  RES_DX,
  RES_W,
  resourceSpot,
  tidy,
} from '../../src/client/model/layout.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import type { ResourceData, ResourceNode, WorkflowDocument } from '../../src/shared/types.ts'

const file = (value: string) => ({ kind: 'file' as const, value })

describe('可展示项与默认回落', () => {
  it('displayKindOf / displayableItems / displayOf（排除记忆卡与不可展示项）', () => {
    expect(displayKindOf(file('a/shot.PNG'))).toBe('image')
    expect(displayKindOf(file('board.html'))).toBe('html')
    expect(displayKindOf(file('report.md'))).toBe('markdown')
    expect(displayKindOf({ kind: 'text', value: '# 说明' })).toBe('markdown')
    expect(displayKindOf(file('run.log'))).toBe('text')
    expect(displayKindOf(file('data.json'))).toBe('text')
    expect(displayKindOf({ kind: 'folder', value: 'shots' })).toBe('gallery')
    for (const nope of [
      file('a.zip'),
      file(''),
      { kind: 'url' as const, value: 'https://x.dev' },
      { kind: 'skill' as const, value: 'impeccable' },
    ]) {
      expect(displayKindOf(nope)).toBeNull()
    }
    expect(
      displayableItems([{ kind: 'url', value: 'x' }, file('a.png'), file('b.zip'), file('c.md')]),
    ).toEqual([1, 3])

    const items = [{ kind: 'url' as const, value: 'x' }, file('a.png'), file('b.html')]
    const base: ResourceData = { items, view: { width: 360, height: 240 } }
    expect(displayOf(base)?.item).toBe(1)
    expect(displayOf({ ...base, view: { width: 480, height: 300, item: 2 } })).toMatchObject({
      item: 2,
      kind: 'html',
      width: 480,
      height: 300,
      zoom: 100,
    })
    expect(displayOf({ ...base, view: { width: 360, height: 240, item: 0 } })?.item).toBe(1)
    expect(displayOf({ items })).toBeNull()
    expect(displayOf({ items: [{ kind: 'url', value: 'x' }], view: base.view })).toBeNull()
    expect(displayOf({ ...base, preset: { kind: 'memory', memory: 'm', type: 'step' } })).toBeNull()
  })
})

describe('展示尺寸与缩放', () => {
  it('displayCardSize 与 cardSize（HTML 乘缩放，最窄不小于 RES_W）', () => {
    expect(displayCardSize({ kind: 'image', width: 360, height: 240, zoom: 50 })).toEqual({
      w: 360,
      h: DISPLAY_HEAD + 240,
    })
    expect(displayCardSize({ kind: 'html', width: 320, height: 176, zoom: 50 })).toEqual({
      w: 160,
      h: DISPLAY_HEAD + 88,
    })
    const node = (data: ResourceData): ResourceNode => ({
      id: 'r',
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data,
    })
    expect(cardSize(node({ items: [file('a.png')], view: { width: 480, height: 300 } }))).toEqual({
      w: 480,
      h: DISPLAY_HEAD + 300,
    })
    expect(cardSize(node({ items: [file('a.png')], view: { width: 160, height: 100 } })).w).toBe(
      RES_W,
    )
  })

  it('snapView / stepZoom / dragZoom（对角线投影、吸附与夹限）', () => {
    expect(snapView(363, 241)).toEqual({ width: 360, height: 240 })
    expect(snapView(20, 5000)).toEqual({ width: 160, height: 1200 })
    expect(stepZoom(50, 1)).toBe(67)
    expect(stepZoom(50, -1)).toBe(33)
    expect(stepZoom(55, -1)).toBe(50)
    expect(stepZoom(200, 1)).toBe(200)
    expect(stepZoom(25, -1)).toBe(25)

    const from = { width: 320, height: 176 }
    expect(dragZoom(100, from, { width: 438.4, height: 241.12 })).toBe(137)
    expect(dragZoom(100, from, { width: 397, height: 218 })).toBe(125)
    expect(dragZoom(100, from, { width: 420, height: 176 })).toBe(125)
    expect(dragZoom(150, from, { width: 160, height: 88 })).toBe(75)
    expect(dragZoom(100, from, { width: 5000, height: 3000 })).toBe(400)
    expect(dragZoom(100, from, { width: -50, height: -50 })).toBe(25)
  })
})

describe('宽展示卡布局避让', () => {
  it('tidy 撑开列宽且 resourceSpot 按实际尺寸避开右侧卡片', async () => {
    const mk = (view?: ResourceData['view']): WorkflowDocument => ({
      nodes: [
        { id: 'a', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'a' } },
        { id: 'b', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'b' } },
        {
          id: 'board',
          type: 'wfResource',
          position: { x: 0, y: 0 },
          data: { items: [file('board.html')], ...(view === undefined ? {} : { view }) },
        },
      ],
      edges: [
        { id: 'a->b', source: 'a', target: 'b', sourceHandle: null, targetHandle: null },
        { id: 'a->board', source: 'a', target: 'board', sourceHandle: null, targetHandle: null },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
    })
    const plain = await tidy(mk(), analyzeGraph(mk()))
    expect((plain.b?.x ?? 0) - (plain.a?.x ?? 0)).toBe(COL_STEP)

    const wide = await tidy(
      mk({ width: 720, height: 450 }),
      analyzeGraph(mk({ width: 720, height: 450 })),
    )
    expect(wide.b!.x).toBeGreaterThan(wide.board!.x + 720)

    const below = NODE_H + 22
    const placed: WorkflowDocument = {
      nodes: [
        { id: 'a', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'a' } },
        {
          id: 'b',
          type: 'wfNode',
          position: { x: RES_DX + RES_W + 40, y: below },
          data: { prompt: 'b' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    expect(resourceSpot(placed, { x: 0, y: 0 }).y).toBe(below)
    expect(resourceSpot(placed, { x: 0, y: 0 }, undefined, { w: 492, h: 344 }).y).toBeGreaterThan(
      below,
    )
  })
})
