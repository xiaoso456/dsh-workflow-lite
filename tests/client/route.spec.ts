/**
 * `src/client/model/route.ts` & `src/client/ui/canvas/lines/route.ts`：
 * 读写连接点、绕卡折线、跨列避让、包围盒预筛等价性、buildRoutes 与 routedPath 端头对齐。
 */

import { describe, expect, it } from 'vitest'
import {
  bezierBlocked,
  FILE_SPOTS,
  fileLinkEnds,
  flowBlocked,
  flowPath,
  freeLane,
  nearestLane,
  orthoRoute,
  pointsBlocked,
  type Rect,
  routeFileLink,
  STEP_SPOTS,
  spotOf,
  stackChips,
  WRITE_REACH,
  writePoints,
} from '../../src/client/model/route.ts'
import { buildRoutes, type RouteBase } from '../../src/client/ui/canvas/flow/buildRoutes.ts'
import { routedPath } from '../../src/client/ui/canvas/lines/route.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

const step: Rect = { x: 0, y: 0, w: 200, h: 90 }

function svgCoords(path: string): [number, number][] {
  const numbers = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []
  const out: [number, number][] = []
  for (let i = 0; i < numbers.length; i += 2) {
    out.push([numbers[i] as number, numbers[i + 1] as number])
  }
  return out
}

describe('读写连线与连接点', () => {
  it('routeFileLink：按相对上下位置选 write/read 句柄', () => {
    expect(routeFileLink('write', step, { x: 70, y: 120, w: 188, h: 56 })).toEqual({
      step: 'file',
      file: 'in',
    })
    expect(routeFileLink('write', step, { x: -300, y: -200, w: 188, h: 56 })).toEqual({
      step: 'fileUp',
      file: 'in',
    })
    expect(routeFileLink('write', step, { x: 300, y: 40, w: 188, h: 56 }).step).toBe('file')
    expect(routeFileLink('write', step, { x: 300, y: -10, w: 188, h: 56 }).step).toBe('fileUp')
    expect(routeFileLink('read', step, { x: -260, y: 130, w: 188, h: 56 })).toEqual({
      step: 'read',
      file: 'out',
    })
    // 资源在步骤**右边**：读线从卡片左侧的出点 `outLeft`（source 型）出去，不再是右边缘 `out`。
    expect(routeFileLink('read', step, { x: 400, y: -150, w: 188, h: 56 })).toEqual({
      step: 'readTop',
      file: 'outLeft',
    })
  })

  it('fileLinkEnds 与 spotOf 坐标对齐', () => {
    const file: Rect = { x: 70, y: 120, w: 188, h: 56 }
    expect(fileLinkEnds('write', step, file)).toEqual({
      from: spotOf(step, STEP_SPOTS.file),
      to: spotOf(file, FILE_SPOTS.in),
    })
    expect(spotOf(file, FILE_SPOTS.in)).toEqual({ x: 70, y: 148, side: 'left' })
    expect(spotOf(file, FILE_SPOTS.out)).toEqual({ x: 258, y: 148, side: 'right' })
    expect(fileLinkEnds('read', { x: 300, y: 0, w: 200, h: 90 }, file)).toEqual({
      from: { x: 258, y: 148, side: 'right' },
      to: { x: 315, y: 90, side: 'bottom' },
    })
  })

  it('writePoints：右侧直拐 vs 左侧绕行不穿卡片', () => {
    expect(writePoints({ x: 42, y: 90, side: 'bottom' }, { x: 76, y: 140 }, 56)).toEqual([
      [42, 90],
      [42, 140],
      [76, 140],
    ])
    expect(writePoints({ x: 42, y: 0, side: 'top' }, { x: 76, y: -80 }, 56)).toEqual([
      [42, 0],
      [42, -80],
      [76, -80],
    ])

    const wrapped = writePoints({ x: 400, y: 90, side: 'bottom' }, { x: 100, y: 100 }, 56)
    expect(wrapped[0]).toEqual([400, 90])
    expect(wrapped.at(-1)).toEqual([100, 100])
    expect(wrapped.at(-2)).toEqual([100 - WRITE_REACH, 100])
    expect((wrapped[1] as [number, number])[1]).toBeGreaterThan(128)
  })
})

describe('流程线、走廊与直角绕卡', () => {
  it('stackChips 对称居中且按行数留缝', () => {
    expect(stackChips([1])).toEqual([0])
    const [up, down] = stackChips([1, 1]) as [number, number]
    expect(up).toBe(-down)
    expect(down - up).toBeGreaterThan(22)
    const tall = stackChips([2, 2]) as [number, number]
    expect(tall[1] - tall[0]).toBeGreaterThan(47)
    expect(stackChips([1, 0, 1])).toEqual([up, 0, down])
  })

  it('flowPath 避开步骤下方文件卡右沿，freeLane 避开阻挡', () => {
    const [path] = flowPath(216, 48, 328, 948)
    const [sx, sy, c1x, c1y, c2x, c2y, tx, ty] = (path.match(/-?[\d.]+/gu)?.map(Number) ??
      []) as number[]
    for (let i = 0; i <= 100; i += 1) {
      const t = i / 100
      const u = 1 - t
      const x = u ** 3 * sx! + 3 * u * u * t * c1x! + 3 * u * t * t * c2x! + t ** 3 * tx!
      const y = u ** 3 * sy! + 3 * u * u * t * c1y! + 3 * u * t * t * c2y! + t ** 3 * ty!
      if (y > 118) expect(x).toBeGreaterThanOrEqual(264)
    }

    const boxes: Rect[] = [
      { x: 0, y: 0, w: 216, h: 96 },
      { x: 76, y: 118, w: 188, h: 56 },
      { x: 600, y: 0, w: 216, h: 96 },
    ]
    expect(freeLane(boxes, -26, 880, 66)).toBe(174 + 18)
    expect(freeLane(boxes, 300, 500, 66)).toBe(66)
  })

  it('跨列 flowBlocked 与 nearestLane', () => {
    const middle: Rect = { x: 404, y: 140, w: 188, h: 56 }
    expect(flowBlocked([middle], 216, 48, 656, 220)).toBe(true)
    expect(flowBlocked([{ x: 404, y: 600, w: 188, h: 56 }], 216, 48, 656, 220)).toBe(false)
    expect(nearestLane([middle], 280, 630, 175)).toBe(196 + 18)
    expect(nearestLane([middle], 280, 630, 160)).toBe(140 - 18)
    expect(nearestLane([middle], 280, 630, 40)).toBe(40)
  })

  const review: Rect = { x: 0, y: 200, w: 216, h: 80 }
  const reviewMd: Rect = { x: 84, y: 302, w: 180, h: 56 }
  const fix: Rect = { x: 336, y: 60, w: 216, h: 80 }
  const fixNotes: Rect = { x: 420, y: 162, w: 180, h: 56 }
  const report: Rect = { x: 336, y: 254, w: 216, h: 80 }
  const boxes = [review, reviewMd, fix, fixNotes, report]
  const clearOf = (points: [number, number][], skip: Rect[]) => !pointsBlocked(points, boxes, skip)

  it('orthoRoute：往回写与往回读均不压卡片', () => {
    const wStart = spotOf(fix, STEP_SPOTS.file)
    const wEnd = spotOf(reviewMd, FILE_SPOTS.in)
    const writeRoute = orthoRoute(wStart, wEnd, boxes, fix, reviewMd)
    const wp = writeRoute?.points ?? []
    expect(wp[0]).toEqual([wStart.x, wStart.y])
    expect(wp.at(-1)).toEqual([wEnd.x, wEnd.y])
    expect(wp.at(-2)?.[1]).toBe(wEnd.y)
    expect(wp.at(-2)?.[0]).toBeLessThan(wEnd.x)
    expect(clearOf(wp.slice(1, -1), [])).toBe(true)
    expect(clearOf(wp, [fix, reviewMd])).toBe(true)

    const rStart = spotOf(fixNotes, FILE_SPOTS.out)
    const top = orthoRoute(rStart, spotOf(review, STEP_SPOTS.readTop), boxes, fixNotes, review)
    const bottom = orthoRoute(rStart, spotOf(review, STEP_SPOTS.read), boxes, fixNotes, review)
    expect(top).not.toBeNull()
    expect(bottom).not.toBeNull()
    expect(clearOf(top?.points ?? [], [fixNotes, review])).toBe(true)
    expect(clearOf(bottom?.points ?? [], [fixNotes, review])).toBe(true)
    expect((top?.points[1] as [number, number] | undefined)?.[0]).toBeGreaterThan(rStart.x)
  })

  it('orthoRoute 缓存：远处卡片变动直接复用，挡到缝才重算', () => {
    const start = spotOf(fix, STEP_SPOTS.file)
    const end = spotOf(reviewMd, FILE_SPOTS.in)
    const before = orthoRoute(
      start,
      end,
      [...boxes, { x: 2000, y: 0, w: 216, h: 80 }],
      fix,
      reviewMd,
    )
    const far = orthoRoute(start, end, [...boxes, { x: 2400, y: 40, w: 216, h: 80 }], fix, reviewMd)
    expect(far).toBe(before)
    const near = orthoRoute(
      start,
      end,
      [...boxes, { x: 250, y: 230, w: 60, h: 120 }],
      fix,
      reviewMd,
    )
    expect(near).not.toBe(before)
    expect(clearOf(near?.points.slice(1, -1) ?? [], [])).toBe(true)
  })
})

describe('性能守卫：控制点外框预筛等价性与 buildRoutes 缓存', () => {
  let seed = 11
  const rnd = (span: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.round((seed / 2147483648) * span)
  }
  const boxesAround = (): Rect[] =>
    Array.from({ length: 30 }, () => ({
      x: rnd(1600),
      y: rnd(900),
      w: 60 + rnd(200),
      h: 40 + rnd(80),
    }))

  it('flowBlocked 随机对照逐张逐点 Oracle（含跳过两头卡）', () => {
    const flowOracle = (boxes: Rect[], sx: number, sy: number, tx: number, ty: number): boolean => {
      const dx = Math.max(0, tx - sx)
      const [c1x, c2x] = [sx + Math.max(dx / 2, Math.min(dx + 28, 140)), tx - dx / 2]
      for (let i = 1; i < 40; i += 1) {
        const t = i / 40
        const u = 1 - t
        const x = u ** 3 * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t ** 3 * tx
        const y = u ** 3 * sy + 3 * u * u * t * sy + 3 * u * t * t * ty + t ** 3 * ty
        if (x <= sx + 2 || x >= tx - 2) continue
        if (boxes.some((b) => x > b.x + 4 && x < b.x + b.w - 4 && y > b.y + 4 && y < b.y + b.h - 4))
          return true
      }
      return false
    }
    for (let round = 0; round < 150; round += 1) {
      const boxes = boxesAround()
      const [sx, sy, tx, ty] = [rnd(800), rnd(900), 400 + rnd(1200), rnd(900)]
      expect(flowBlocked(boxes, sx, sy, tx, ty)).toBe(flowOracle(boxes, sx, sy, tx, ty))
      expect(flowBlocked(boxes, sx, sy, tx, ty, boxes.slice(0, 2))).toBe(
        flowOracle(boxes.slice(2), sx, sy, tx, ty),
      )
    }
  })

  it('bezierBlocked 随机对照逐张逐点 Oracle（两端仅在线端豁免）', () => {
    type Side = 'top' | 'right' | 'bottom' | 'left'
    type End = { x: number; y: number; side: Side }
    const offset = (d: number): number => (d >= 0 ? 0.5 * d : 0.25 * 25 * Math.sqrt(-d))
    const control = (a: End, o: End): [number, number] =>
      a.side === 'left'
        ? [a.x - offset(a.x - o.x), a.y]
        : a.side === 'right'
          ? [a.x + offset(o.x - a.x), a.y]
          : a.side === 'top'
            ? [a.x, a.y - offset(a.y - o.y)]
            : [a.x, a.y + offset(o.y - a.y)]
    const oracle = (from: End, to: End, boxes: Rect[], skip: Rect[]): boolean => {
      const [c1x, c1y] = control(from, to)
      const [c2x, c2y] = control(to, from)
      for (let i = 2; i < 48; i += 1) {
        const t = i / 50
        const u = 1 - t
        const x = u ** 3 * from.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t ** 3 * to.x
        const y = u ** 3 * from.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t ** 3 * to.y
        const ends = t < 0.12 || t > 0.88
        if (
          boxes.some(
            (b) =>
              !(ends && skip.includes(b)) && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h,
          )
        )
          return true
      }
      return false
    }
    const sides: Side[] = ['top', 'right', 'bottom', 'left']
    for (let round = 0; round < 150; round += 1) {
      const boxes = boxesAround()
      const from: End = { x: rnd(1600), y: rnd(900), side: sides[rnd(3)] as Side }
      const to: End = { x: rnd(1600), y: rnd(900), side: sides[rnd(3)] as Side }
      const skip = boxes.slice(0, 2)
      expect(bezierBlocked(from, to, boxes, skip)).toBe(oracle(from, to, boxes, skip))
      expect(bezierBlocked(from, to, boxes, [])).toBe(oracle(from, to, boxes, []))
    }
  })

  it('buildRoutes 跨 routeBase 命中同尺寸缓存，尺寸或拖动变化时重算', () => {
    const doc: WorkflowDocument = {
      nodes: [
        { id: 'a', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'a' } },
        { id: 'b', type: 'wfNode', position: { x: 300, y: 0 }, data: { prompt: 'b' } },
        {
          id: 'r',
          type: 'wfResource',
          position: { x: 150, y: 180 },
          data: { items: [{ kind: 'file', value: 'out.md' }] },
        },
      ],
      edges: [
        { id: 'a->b', source: 'a', target: 'b', sourceHandle: null, targetHandle: null },
        { id: 'a->r', source: 'a', target: 'r', sourceHandle: null, targetHandle: null },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const sizes = new Map([['a', { width: 216, height: 80 }]])
    const first = buildRoutes({ doc, dragging: {}, sized: 0, sizes, routeBase: { current: null } })

    const secondBase = { current: null as RouteBase | null }
    const second = buildRoutes({
      doc,
      dragging: {},
      sized: 3,
      sizes: new Map([['a', { width: 216, height: 80 }]]),
      routeBase: secondBase,
    })
    expect(second).toBe(first)
    expect(secondBase.current?.sized).toBe(3)

    expect(
      buildRoutes({
        doc,
        dragging: {},
        sized: 4,
        sizes: new Map([['a', { width: 216, height: 110 }]]),
        routeBase: { current: null },
      }),
    ).not.toBe(first)
    expect(
      buildRoutes({
        doc,
        dragging: { a: { x: 40, y: 60 } },
        sized: 3,
        sizes,
        routeBase: { current: secondBase.current },
      }),
    ).not.toBe(first)
  })
})

describe('routedPath 端头对齐', () => {
  const planned: [number, number][] = [
    [100, 100],
    [100, 114],
    [286, 114],
    [286, 400],
    [300, 400],
  ]

  it('普通与单拐角路径只对齐伸出端点', () => {
    const points = svgCoords(routedPath(planned, 100, 110, 290, 400)[0])
    expect(points.at(-1)).toEqual([290, 400])
    expect(points.some(([x]) => x === 286)).toBe(true)

    const single = svgCoords(
      routedPath(
        [
          [0, 0],
          [0, 50],
          [80, 50],
        ],
        0,
        10,
        78,
        50,
      )[0],
    )
    expect(single[0]).toEqual([0, 10])
    expect(single.at(-1)).toEqual([78, 50])
  })

  it('实测端点越过预算拐角时顺原方向推出拐角，防止末段拉反', () => {
    const points = svgCoords(routedPath(planned, 100, 110, 284, 400)[0])
    const last = points.at(-1) as [number, number]
    const before = points.at(-2) as [number, number]
    expect(last).toEqual([284, 400])
    expect(before[1]).toBe(400)
    expect(before[0]).toBeLessThan(last[0])
    expect(points.filter(([x]) => x === 280).length).toBeGreaterThanOrEqual(2)
  })
})

describe('读线的 outLeft 只用于资源卡（ask 边仍用 out）', () => {
  it('输入卡在步骤右边：ask 边用 out（输入卡没有 outLeft 句柄）', async () => {
    const { buildRoutes } = await import('../../src/client/ui/canvas/flow/buildRoutes.ts')
    const { INPUT_TYPE } = await import('../../src/shared/types.ts')
    const doc = {
      nodes: [
        {
          id: '1.0',
          type: 'wfNode',
          position: { x: 80, y: 80 },
          data: { label: '步骤', prompt: '' },
        },
        {
          id: 'ask-1',
          type: INPUT_TYPE,
          position: { x: 520, y: 80 },
          data: { question: '问一句?' },
        },
      ],
      edges: [{ id: 'e-ask', source: 'ask-1', target: '1.0' }],
      viewport: { x: 0, y: 0, zoom: 1 },
    } as never
    const sizes = new Map<string, { width: number; height: number }>([
      ['1.0', { width: 190, height: 62 }],
      ['ask-1', { width: 240, height: 120 }],
    ])
    const routes = buildRoutes({ doc, dragging: {}, sized: 1, sizes, routeBase: { current: null } })
    // 输入卡在右侧，但 `ask` 边不能走 `outLeft`（输入卡没这个句柄）→ 必须是 `out`。
    expect(routes.handles.get('e-ask')?.source).toBe('out')
  })
})
