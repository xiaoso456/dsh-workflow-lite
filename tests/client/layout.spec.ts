import { describe, expect, it } from 'vitest'
import { busPoints, findBuses } from '../../src/client/model/bus.ts'
import {
  COL_STEP,
  freeSpot,
  memorySpot,
  NODE_H,
  NODE_W,
  nextTo,
  placeMissing,
  RES_DX,
  RES_H,
  RES_W,
  TRIGGER_H,
  TRIGGER_W,
  tidy,
} from '../../src/client/model/layout.ts'
import {
  FILE_SPOTS,
  routeFileLink,
  STEP_SPOTS,
  spotOf,
  writePoints,
} from '../../src/client/model/route.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { edgeKind, nodeIndex } from '../../src/shared/resources.ts'
import { DEFAULT_TRIGGER } from '../../src/shared/trigger.ts'
import type { Point, WorkflowDocument, WorkflowEdge } from '../../src/shared/types.ts'
import { need } from '../support/need.ts'

const graph = (
  ids: string[],
  links: [string, string][],
  at: Record<string, Point> = {},
): WorkflowDocument => ({
  nodes: ids.map((id) => ({
    id,
    type: 'wfNode',
    position: at[id] ?? { x: 0, y: 0 },
    data: { prompt: id },
  })),
  edges: links.map(([source, target]) => ({
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
  })),
  viewport: { x: 0, y: 0, zoom: 1 },
})

function withFiles(
  ids: string[],
  links: [string, string][],
  files: [string, string | null, ...string[]][],
): WorkflowDocument {
  const doc = graph(ids, links)
  for (const [file, writer, ...readers] of files) {
    doc.nodes.push({
      id: file,
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { items: [{ kind: 'file', value: file }] },
    })
    const edge = (source: string, target: string) => ({
      id: `${source}->${target}`,
      source,
      target,
      sourceHandle: null,
      targetHandle: null,
    })
    if (writer !== null) doc.edges.push(edge(writer, file))
    for (const reader of readers) doc.edges.push(edge(file, reader))
  }
  return doc
}

interface Box {
  id: string
  x: number
  y: number
  w: number
  h: number
}

const boxes = (doc: WorkflowDocument, placed: Record<string, Point>): Box[] =>
  doc.nodes.map((node) => {
    const at = placed[node.id] as Point
    const file = node.type === 'wfResource'
    return { id: node.id, x: at.x, y: at.y, w: file ? RES_W : NODE_W, h: file ? RES_H : NODE_H }
  })

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function crosses(a: [number, number], b: [number, number], box: Box): boolean {
  const pad = 1
  return (
    Math.max(a[0], b[0]) > box.x + pad &&
    Math.min(a[0], b[0]) < box.x + box.w - pad &&
    Math.max(a[1], b[1]) > box.y + pad &&
    Math.min(a[1], b[1]) < box.y + box.h - pad
  )
}

function busLines(doc: WorkflowDocument, placed: Record<string, Point>) {
  const rects = new Map(boxes(doc, placed).map((box) => [box.id, box]))
  const index = nodeIndex(doc)
  const buses = findBuses(doc, index, rects)
  const lines: { id: string; step: string; file: string; points: [number, number][] }[] = []
  for (const edge of doc.edges) {
    const kind = edgeKind(index, edge)
    if (kind !== 'read' && kind !== 'write') continue
    const [step, file] = kind === 'write' ? [edge.source, edge.target] : [edge.target, edge.source]
    const bus = buses.get(file)
    if (bus === undefined || !(kind === 'write' ? bus.writes : bus.reads).has(step)) continue
    const stepEnd = spotOf(
      need(rects.get(step)),
      STEP_SPOTS[kind === 'write' ? 'fileUp' : 'readTop'],
    )
    const fileEnd = spotOf(need(rects.get(file)), FILE_SPOTS[kind === 'write' ? 'inBus' : 'outBus'])
    lines.push({ id: edge.id, step, file, points: busPoints(fileEnd, stepEnd, bus.trunk) })
  }
  return lines.sort((a, b) => a.id.localeCompare(b.id))
}

function expectClear(doc: WorkflowDocument, placed: Record<string, Point>): void {
  const all = boxes(doc, placed)
  for (const line of busLines(doc, placed)) {
    for (let i = 1; i < line.points.length; i += 1) {
      for (const box of all.filter((item) => item.id !== line.step && item.id !== line.file)) {
        expect(crosses(line.points[i - 1], line.points[i], box), `${line.id} 穿过 ${box.id}`).toBe(
          false,
        )
      }
    }
  }
}

describe('tidy', () => {
  it('按执行批次分列、不重叠、不落原点且多次布局幂等', async () => {
    const doc = graph(
      ['a', 'b', 'c', 'd'],
      [
        ['a', 'b'],
        ['a', 'c'],
        ['b', 'd'],
        ['c', 'd'],
      ],
    )
    const placed = await tidy(doc, analyzeGraph(doc))
    expect(placed.b?.x).toBe((placed.a?.x ?? 0) + COL_STEP)
    expect(placed.b?.x).toBe(placed.c?.x)
    expect(placed.d?.x).toBe((placed.b?.x ?? 0) + COL_STEP)
    const all = boxes(doc, placed)
    expect(all.some((a, i) => all.slice(i + 1).some((b) => overlap(a, b)))).toBe(false)
    expect(Object.values(placed).some((p) => p.x === 0 && p.y === 0)).toBe(false)

    const cyc = graph(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'a'],
      ],
    )
    expect(await tidy(cyc, analyzeGraph(cyc))).toEqual(await tidy(cyc, analyzeGraph(cyc)))
  })

  it('步骤下挂多份文件竖列缩进、只读文件在左侧且写线不穿卡', async () => {
    const doc = withFiles(
      ['code', 'scout', 'scout2', 'split', 'fix', 'fix2'],
      [
        ['code', 'split'],
        ['scout', 'split'],
        ['scout2', 'split'],
        ['split', 'fix'],
        ['split', 'fix2'],
      ],
      [
        ['scan', 'code', 'split'],
        ['notes', 'code'],
        ['extra', 'code'],
        ['plan', 'split', 'fix'],
        ['fixA', 'fix'],
        ['fixB', 'fix'],
        ['fixC', 'fix2'],
      ],
    )
    const placed = await tidy(doc, analyzeGraph(doc))
    const all = boxes(doc, placed)
    expect(all.some((a, i) => all.slice(i + 1).some((b) => overlap(a, b)))).toBe(false)
    const code = placed.code
    const files = ['scan', 'notes', 'extra'].map((id) => placed[id])
    for (const [row, file] of files.entries()) {
      expect(file.x).toBe(code.x + RES_DX)
      expect(file.y).toBeGreaterThan(code.y + NODE_H)
      if (row > 0) expect(file.y).toBeGreaterThan(files[row - 1].y + RES_H)
    }
    expect(Math.min(placed.scout.y, placed.scout2.y)).toBeGreaterThan(files[2].y + RES_H)
    for (const edge of doc.edges) {
      const file = all.find((b) => b.id === edge.target && b.w === RES_W)
      const step = all.find((b) => b.id === edge.source)
      if (!file || !step) continue
      const route = routeFileLink('write', step, file)
      const pts = writePoints(
        spotOf(step, STEP_SPOTS[route.step]),
        { x: file.x, y: file.y + file.h / 2 },
        file.h,
      )
      for (const box of all.filter((b) => b.id !== step.id && b.id !== file.id)) {
        for (let i = 1; i < pts.length; i += 1) expect(crosses(pts[i - 1], pts[i], box)).toBe(false)
      }
    }

    const readOnly = withFiles(['a', 'b'], [['a', 'b']], [['input', null, 'a']])
    const roPlaced = await tidy(readOnly, analyzeGraph(readOnly))
    expect(roPlaced.a?.x).toBe((roPlaced.input?.x ?? 0) - RES_DX + COL_STEP)
    expect((roPlaced.input?.x ?? 0) + RES_W).toBeLessThan(roPlaced.a?.x ?? 0)
  })

  it('主线拉直：上游文件串、跳过步骤的分支及跨列长读线均不挤歪主线', async () => {
    const fileChain = withFiles(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
      [
        ['f1', 'a'],
        ['f2', 'a'],
        ['f3', 'a'],
      ],
    )
    const fcPlaced = await tidy(fileChain, analyzeGraph(fileChain))
    expect(fcPlaced.b?.y).toBe(fcPlaced.a?.y)
    expect(fcPlaced.c?.y).toBe(fcPlaced.a?.y)

    const skip = graph(
      ['a', 'b', 'c', 'd', 'e'],
      [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'd'],
        ['d', 'e'],
        ['a', 'e'],
        ['b', 'e'],
        ['c', 'e'],
      ],
    )
    const skPlaced = await tidy(skip, analyzeGraph(skip))
    for (const id of ['b', 'c', 'd', 'e']) expect(skPlaced[id]?.y, id).toBe(skPlaced.a?.y)

    const longReads = withFiles(
      ['a', 'b', 'c', 'd', 'e'],
      [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'd'],
        ['d', 'e'],
      ],
      [
        ['shared', null, 'a', 'c', 'e'],
        ['notes', null, 'a', 'd'],
        ['a.md', 'a', 'e'],
        ['b.md', 'b', 'e'],
      ],
    )
    const lrPlaced = await tidy(longReads, analyzeGraph(longReads))
    for (const id of ['b', 'c', 'd', 'e']) expect(lrPlaced[id]?.y, id).toBe(lrPlaced.a?.y)
  })

  it('贯穿多步的共享文档走顶部总线，例外仍按常规放置', async () => {
    const update = (step: string, file: string): WorkflowEdge => ({
      id: `${step}->${file}`,
      source: step,
      target: file,
      sourceHandle: null,
      targetHandle: null,
      data: { update: true },
    })
    const chain: [string, string][] = [
      ['a', 'b'],
      ['b', 'c'],
    ]

    const doc = withFiles(['a', 'b', 'c'], chain, [['ledger', null, 'a']])
    doc.edges.push(update('c', 'ledger'))
    const placed = await tidy(doc, analyzeGraph(doc))
    expect(placed.ledger?.x).toBe(placed.a?.x)
    expect((placed.ledger?.y ?? 0) + RES_H).toBeLessThan(placed.a?.y ?? 0)
    expect(busLines(doc, placed).map((l) => l.id)).toEqual(['c->ledger', 'ledger->a'])
    expectClear(doc, placed)

    const spec = withFiles(['a', 'b', 'c'], chain, [['spec', null, 'a', 'b', 'c']])
    const laidSpec = await tidy(spec, analyzeGraph(spec))
    expect((laidSpec.spec?.y ?? 0) + RES_H).toBeLessThan(laidSpec.a?.y ?? 0)
    expect(busLines(spec, laidSpec)).toHaveLength(3)

    const made = withFiles(['a', 'b'], [['a', 'b']], [['out', 'b', 'a']])
    expect((await tidy(made, analyzeGraph(made))).out?.x).toBe(
      (await tidy(made, analyzeGraph(made))).b.x + RES_DX,
    )

    const pair = withFiles(['a', 'b'], [['a', 'b']], [['ref', null, 'a', 'b']])
    const laidPair = await tidy(pair, analyzeGraph(pair))
    expect(laidPair.ref?.x).toBe(laidPair.a.x - COL_STEP + RES_DX)
  })

  it('多条顶部总线文档并排底边对齐且互不穿卡', async () => {
    const doc = withFiles(
      ['a', 'b', 'c', 'd'],
      [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'd'],
      ],
      [
        ['queue', null, 'a', 'd'],
        ['archive', null, 'd'],
      ],
    )
    for (const [step, file] of [
      ['a', 'queue'],
      ['c', 'queue'],
      ['b', 'archive'],
      ['c', 'archive'],
    ] as const) {
      doc.edges.push({
        id: `${step}->${file}`,
        source: step,
        target: file,
        sourceHandle: null,
        targetHandle: null,
        data: { update: true },
      })
    }
    const placed = await tidy(doc, analyzeGraph(doc))
    expect(placed.queue.y).toBe(placed.archive.y)
    expect(placed.queue.x + RES_W).toBeLessThan(placed.archive.x)
    expect(busLines(doc, placed)).toHaveLength(7)
    expectClear(doc, placed)
  })

  it('触发卡片：单卡居中对齐首步左侧，多卡每列最多 4 张左扩且不重叠', async () => {
    const single = graph(['a', 'b'], [['a', 'b']])
    single.nodes.push({
      id: 'when',
      type: 'wfTrigger',
      position: { x: 0, y: 0 },
      data: DEFAULT_TRIGGER,
    })
    const sPlaced = await tidy(single, analyzeGraph(single))
    expect(sPlaced.when.x + TRIGGER_W).toBeLessThan(sPlaced.a.x)
    expect(
      Math.abs(sPlaced.when.y + TRIGGER_H / 2 - (sPlaced.a.y + NODE_H / 2)),
    ).toBeLessThanOrEqual(1)

    const many = graph(['a', 'b'], [['a', 'b']])
    for (let i = 0; i < 10; i += 1) {
      many.nodes.push({
        id: `t${i}`,
        type: 'wfTrigger',
        position: { x: 0, y: 0 },
        data: DEFAULT_TRIGGER,
      })
    }
    const laid = await tidy(many, analyzeGraph(many))
    const cards = many.nodes.filter((n) => n.type === 'wfTrigger').map((n) => laid[n.id])
    const cols = new Map<number, number>()
    for (const c of cards) {
      expect(c.x + TRIGGER_W).toBeLessThan(laid.a.x)
      expect(c.y).toBeGreaterThanOrEqual(laid.a.y - TRIGGER_H)
      cols.set(c.x, (cols.get(c.x) ?? 0) + 1)
    }
    expect(Math.max(...cols.values())).toBe(4)
    for (const [i, p] of cards.entries()) {
      for (const q of cards.slice(i + 1)) {
        expect(
          overlap(
            { id: '', ...p, w: TRIGGER_W, h: TRIGGER_H },
            { id: '', ...q, w: TRIGGER_W, h: TRIGGER_H },
          ),
        ).toBe(false)
      }
    }
  })

  it('长条件签放宽所在列空隙且不影响其余列', async () => {
    const doc = graph(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
    )
    doc.edges[0].data = { when: '审查结论里没有阻塞项时才往下走' }
    const placed = await tidy(doc, analyzeGraph(doc))
    const first = placed.b.x - placed.a.x
    expect(first).toBeGreaterThan(COL_STEP)
    expect(first - NODE_W).toBeGreaterThanOrEqual(120 + 18 + 28)
    expect(placed.c.x - placed.b.x).toBe(COL_STEP)
  })

  it('按实测卡片高度把下方文件下推', async () => {
    const doc = withFiles(['a'], [], [['f', 'a']])
    const placed = await tidy(doc, analyzeGraph(doc), (id) =>
      id === 'a' ? { width: NODE_W, height: 180 } : undefined,
    )
    expect(placed.f?.y).toBeGreaterThan((placed.a?.y ?? 0) + 180)
  })
})

describe('局部摆位助手', () => {
  it('placeMissing：全未摆重排、仅补未摆节点、全摆好返回空', async () => {
    const fresh = graph(['a', 'b'], [['a', 'b']])
    expect(await placeMissing(fresh, analyzeGraph(fresh))).toEqual(
      await tidy(fresh, analyzeGraph(fresh)),
    )

    const partial = graph(['a', 'b'], [['a', 'b']], { a: { x: 500, y: 300 } })
    expect(await placeMissing(partial, analyzeGraph(partial))).toEqual({
      b: { x: 500 + COL_STEP, y: 300 },
    })

    const done = graph(['a'], [], { a: { x: 1, y: 2 } })
    expect(await placeMissing(done, analyzeGraph(done))).toEqual({})
  })

  it('freeSpot / nextTo 与输入卡 tidy/placeMissing 摆位', async () => {
    const spot = freeSpot([{ x: 100, y: 100 }], { x: 110, y: 110 })
    expect(spot.x).toBe(110)
    expect(spot.y).toBeGreaterThan(100 + NODE_H)
    expect(nextTo(graph(['a'], [], { a: { x: 100, y: 100 } }), { x: 100, y: 100 })).toEqual({
      x: 100 + COL_STEP,
      y: 100,
    })

    const inputDoc = graph(['a', 'b'], [['a', 'b']])
    inputDoc.nodes.push(
      { id: 'q', type: 'wfInput', position: { x: 0, y: 0 }, data: { question: '问' } },
      { id: 'loose', type: 'wfInput', position: { x: 0, y: 0 }, data: { question: '问 2' } },
    )
    inputDoc.edges.push({
      id: 'q->b',
      source: 'q',
      target: 'b',
      sourceHandle: null,
      targetHandle: null,
    })
    const laid = await tidy(inputDoc, analyzeGraph(inputDoc))
    expect(laid.q.x).toBeLessThan(laid.b.x)
    expect(laid.q.x).toBeGreaterThanOrEqual(laid.a.x)
    expect(laid.loose.x).toBe(Math.min(...Object.values(laid).map((p) => p.x)))
    expect(laid.loose.y + 56).toBeLessThan(Math.min(laid.a.y, laid.b.y, laid.q.y))

    const addIn = graph(['a'], [], { a: { x: 600, y: 200 } })
    addIn.nodes.push({
      id: 'q',
      type: 'wfInput',
      position: { x: 0, y: 0 },
      data: { question: '问' },
    })
    addIn.edges.push({
      id: 'q->a',
      source: 'q',
      target: 'a',
      sourceHandle: null,
      targetHandle: null,
    })
    const missing = await placeMissing(addIn, analyzeGraph(addIn))
    expect(missing.q.x).toBeLessThan(600)
    expect(missing.q.y).toBe(200)
  })

  it('memorySpot：下方空挂下方、下方占满改上方直连、上下皆满退回下方', () => {
    const stepOf = (d: WorkflowDocument, id: string) => need(d.nodes.find((n) => n.id === id))

    const belowDoc = graph(['a', 'b'], [['a', 'b']], {
      a: { x: 100, y: 100 },
      b: { x: 100 + COL_STEP, y: 100 },
    })
    const below = memorySpot(belowDoc, stepOf(belowDoc, 'a'))
    expect(below.x).toBe(100 + RES_DX)
    expect(below.y).toBeGreaterThan(100 + NODE_H)

    const aboveDoc = graph(['a', 'b'], [['a', 'b']], {
      a: { x: 100, y: 300 },
      b: { x: 100, y: 300 + NODE_H + 30 },
    })
    const above = memorySpot(aboveDoc, stepOf(aboveDoc, 'a'))
    expect(above.y + RES_H).toBeLessThan(300)
    const from = spotOf({ x: 100, y: 300, w: NODE_W, h: NODE_H }, STEP_SPOTS.fileUp)
    expect(writePoints(from, { x: above.x, y: above.y + RES_H / 2 }, RES_H)).toHaveLength(3)

    const tightDoc = graph(['top', 'a', 'low'], [], {
      top: { x: 100, y: 100 },
      a: { x: 100, y: 100 + NODE_H + 40 },
      low: { x: 100, y: 100 + (NODE_H + 40) * 2 },
    })
    expect(memorySpot(tightDoc, stepOf(tightDoc, 'a')).y).toBeGreaterThan(100 + (NODE_H + 40) * 2)
  })
})
