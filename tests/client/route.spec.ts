/**
 * `src/client/model/route.ts`：读写线挂在哪两个连接点上、写线怎么走（「左右走流程，上下走文件」）。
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
import type { WorkflowDocument } from '../../src/shared/types.ts'

const step: Rect = { x: 0, y: 0, w: 200, h: 90 }

describe('写：步骤 → 文件', () => {
  it('文件在下方：步骤底边 file → 文件左边 in', () => {
    expect(routeFileLink('write', step, { x: 70, y: 120, w: 188, h: 56 })).toEqual({
      step: 'file',
      file: 'in',
    })
  })

  it('文件在上方：步骤上边 fileUp → 文件左边 in', () => {
    expect(routeFileLink('write', step, { x: -300, y: -200, w: 188, h: 56 })).toEqual({
      step: 'fileUp',
      file: 'in',
    })
  })

  it('并排时按文件中心偏上还是偏下决定', () => {
    expect(routeFileLink('write', step, { x: 300, y: 40, w: 188, h: 56 }).step).toBe('file')
    expect(routeFileLink('write', step, { x: 300, y: -10, w: 188, h: 56 }).step).toBe('fileUp')
  })
})

describe('读：文件 → 步骤', () => {
  it('从文件右边出发；步骤在上方落到底边 read，在下方落到上边 readTop', () => {
    expect(routeFileLink('read', step, { x: -260, y: 130, w: 188, h: 56 })).toEqual({
      step: 'read',
      file: 'out',
    })
    expect(routeFileLink('read', step, { x: 400, y: -150, w: 188, h: 56 })).toEqual({
      step: 'readTop',
      file: 'out',
    })
  })
})

describe('坐标', () => {
  it('两头正好落在连接点上：连接点的位置和卡片上摆的一致', () => {
    const file: Rect = { x: 70, y: 120, w: 188, h: 56 }
    expect(fileLinkEnds('write', step, file)).toEqual({
      from: spotOf(step, STEP_SPOTS.file),
      to: spotOf(file, FILE_SPOTS.in),
    })
    expect(spotOf(file, FILE_SPOTS.in)).toEqual({ x: 70, y: 148, side: 'left' })
    expect(spotOf(file, FILE_SPOTS.out)).toEqual({ x: 258, y: 148, side: 'right' })
    const reader: Rect = { x: 300, y: 0, w: 200, h: 90 }
    expect(fileLinkEnds('read', reader, file)).toEqual({
      from: { x: 258, y: 148, side: 'right' },
      to: { x: 315, y: 90, side: 'bottom' },
    })
  })
})

describe('写线的折点', () => {
  it('文件挂在下面、左边在树干右侧：一个直角（竖着下来，横着进去）', () => {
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
  })

  it('文件在树干左边：从文件卡外侧绕进左边的入口，横走的那段不穿过文件卡', () => {
    const points = writePoints({ x: 400, y: 90, side: 'bottom' }, { x: 100, y: 100 }, 56)
    expect(points[0]).toEqual([400, 90])
    expect(points.at(-1)).toEqual([100, 100])
    expect(points.at(-2)).toEqual([100 - WRITE_REACH, 100])
    // 走廊落在文件卡（y 72..128）下方。
    const lane = (points[1] as [number, number])[1]
    expect(lane).toBeGreaterThan(128)
  })
})

describe('步骤之间的线', () => {
  it('同一对卡片之间的几条线画成一条：牌子在正中上下叠开，整叠以线的正中为中心', () => {
    expect(stackChips([1])).toEqual([0])
    const [up, down] = stackChips([1, 1]) as [number, number]
    expect(up).toBe(-down)
    // 一行牌子 22 高，两块牌子之间还留着缝。
    expect(down - up).toBeGreaterThan(22)
    // 带交接标记的（两行）隔得更开；什么都不挂的不占位置。
    const tall = stackChips([2, 2]) as [number, number]
    expect(tall[1] - tall[0]).toBeGreaterThan(47)
    expect(stackChips([1, 0, 1])).toEqual([up, 0, down])
  })

  it('往右走的流程线先横着走出一截再拐：出口下面那串文件卡（右沿多伸出 48px）擦不到', () => {
    // 步骤 216 宽、文件卡右沿在 x=264，下一列在 x=328；落差再大，过了步骤卡下沿之后曲线都在 264 右边。
    const [path] = flowPath(216, 48, 328, 948)
    const probe = path.match(/-?[\d.]+/gu)?.map(Number) ?? []
    const [sx, sy, c1x, c1y, c2x, c2y, tx, ty] = probe as [number, ...number[]]
    for (let i = 0; i <= 200; i += 1) {
      const t = i / 200
      const u = 1 - t
      const x =
        u ** 3 * sx +
        3 * u * u * t * (c1x as number) +
        3 * u * t * t * (c2x as number) +
        t ** 3 * (tx as number)
      const y =
        u ** 3 * (sy as number) +
        3 * u * u * t * (c1y as number) +
        3 * u * t * t * (c2y as number) +
        t ** 3 * (ty as number)
      if (y > 118) expect(x).toBeGreaterThanOrEqual(264)
    }
  })

  it('往回走的走廊不压到任何卡片：被挡住就挪到它下面', () => {
    const boxes: Rect[] = [
      { x: 0, y: 0, w: 216, h: 96 },
      { x: 76, y: 118, w: 188, h: 56 },
      { x: 600, y: 0, w: 216, h: 96 },
    ]
    expect(freeLane(boxes, -26, 880, 66)).toBe(174 + 18)
    expect(freeLane(boxes, 300, 500, 66)).toBe(66)
  })
})

describe('跨列的流程线', () => {
  it('贝塞尔压到中间的卡片才算挡路；走廊挑离终点那一行最近、又不压卡片的 y', () => {
    const middle: Rect = { x: 404, y: 140, w: 188, h: 56 }
    // 从 (216, 48) 到下两列 (656, 220)：曲线从中间那一列的文件卡上穿过去。
    expect(flowBlocked([middle], 216, 48, 656, 220)).toBe(true)
    expect(flowBlocked([{ x: 404, y: 600, w: 188, h: 56 }], 216, 48, 656, 220)).toBe(false)
    expect(nearestLane([middle], 280, 630, 175)).toBe(196 + 18)
    expect(nearestLane([middle], 280, 630, 160)).toBe(140 - 18)
    expect(nearestLane([middle], 280, 630, 40)).toBe(40)
  })
})

describe('绕开卡片的直角走线', () => {
  // 示例图右半边：审查（下面挂着 review.md）在左一列，修复在右一列偏上（下面挂着 fix-notes.md），
  // 汇总在修复下面。修复要更新 review.md，审查要读 fix-notes.md——两条线都得往回走。
  const review: Rect = { x: 0, y: 200, w: 216, h: 80 }
  const reviewMd: Rect = { x: 84, y: 302, w: 180, h: 56 }
  const fix: Rect = { x: 336, y: 60, w: 216, h: 80 }
  const fixNotes: Rect = { x: 420, y: 162, w: 180, h: 56 }
  const report: Rect = { x: 336, y: 254, w: 216, h: 80 }
  const boxes = [review, reviewMd, fix, fixNotes, report]

  const clearOf = (points: [number, number][], skip: Rect[]): boolean =>
    !pointsBlocked(points, boxes, skip)

  it('往回写：从写点出发，穿过卡片之间的缝，从左边进文件卡，一张卡都不压', () => {
    const start = spotOf(fix, STEP_SPOTS.file)
    const end = spotOf(reviewMd, FILE_SPOTS.in)
    const route = orthoRoute(start, end, boxes, fix, reviewMd)
    expect(route).not.toBeNull()
    const points = route?.points ?? []
    expect(points[0]).toEqual([start.x, start.y])
    expect(points.at(-1)).toEqual([end.x, end.y])
    // 最后一段是横着从左边进去的。
    const before = points.at(-2) as [number, number]
    expect(before[1]).toBe(end.y)
    expect(before[0]).toBeLessThan(end.x)
    expect(clearOf(points.slice(1, -1), [])).toBe(true)
    expect(clearOf(points, [fix, reviewMd])).toBe(true)
  })

  it('往回读：从文件卡右边出发，绕到读的步骤的上边或下边进去', () => {
    const start = spotOf(fixNotes, FILE_SPOTS.out)
    const top = orthoRoute(start, spotOf(review, STEP_SPOTS.readTop), boxes, fixNotes, review)
    const bottom = orthoRoute(start, spotOf(review, STEP_SPOTS.read), boxes, fixNotes, review)
    expect(top).not.toBeNull()
    expect(bottom).not.toBeNull()
    for (const route of [top, bottom]) {
      expect(clearOf(route?.points ?? [], [fixNotes, review])).toBe(true)
    }
    // 第一段先往右伸出去，不会掉头压回文件卡。
    const second = top?.points[1] as [number, number]
    expect(second[0]).toBeGreaterThan(start.x)
  })

  it('拖动远处的卡片：附近的卡没变，直接交回上次的答案；挪到附近才重新找', () => {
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
    // 挪到线要走的那条缝里：换一条路（或走不通），但绝不是原来那个对象。
    const blocker: Rect = { x: 250, y: 230, w: 60, h: 120 }
    const near = orthoRoute(start, end, [...boxes, blocker], fix, reviewMd)
    expect(near).not.toBe(before)
    expect(clearOf(near?.points.slice(1, -1) ?? [], [])).toBe(true)
  })

  it('读线的贝塞尔压到卡片才算挡路', () => {
    const from = spotOf(fixNotes, FILE_SPOTS.out)
    expect(bezierBlocked(from, spotOf(review, STEP_SPOTS.readTop), boxes, [fixNotes, review])).toBe(
      true,
    )
    const far: Rect = { x: 900, y: 100, w: 216, h: 80 }
    expect(
      bezierBlocked(from, spotOf(far, STEP_SPOTS.read), [...boxes, far], [fixNotes, far]),
    ).toBe(false)
  })
})

describe('先按控制点外框筛卡', () => {
  // 对照：不筛，逐个采样点把每张卡都查一遍（改前的做法）。
  const flowOracle = (boxes: Rect[], sx: number, sy: number, tx: number, ty: number): boolean => {
    const dx = Math.max(0, tx - sx)
    const [c1x, c2x] = [sx + Math.max(dx / 2, Math.min(dx + 28, 140)), tx - dx / 2]
    for (let index = 1; index < 40; index += 1) {
      const t = index / 40
      const u = 1 - t
      const x = u ** 3 * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t ** 3 * tx
      const y = u ** 3 * sy + 3 * u * u * t * sy + 3 * u * t * t * ty + t ** 3 * ty
      if (x <= sx + 2 || x >= tx - 2) continue
      if (boxes.some((b) => x > b.x + 4 && x < b.x + b.w - 4 && y > b.y + 4 && y < b.y + b.h - 4))
        return true
    }
    return false
  }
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

  it('流程线：和逐张逐点查的结果一样（含跳过两头的卡）', () => {
    for (let round = 0; round < 400; round += 1) {
      const boxes = boxesAround()
      const [sx, sy, tx, ty] = [rnd(800), rnd(900), 400 + rnd(1200), rnd(900)]
      const skip = boxes.slice(0, 2)
      const rest = boxes.slice(2)
      expect(flowBlocked(boxes, sx, sy, tx, ty)).toBe(flowOracle(boxes, sx, sy, tx, ty))
      expect(flowBlocked(boxes, sx, sy, tx, ty, skip)).toBe(flowOracle(rest, sx, sy, tx, ty))
    }
  })

  it('读线：和逐张逐点查的结果一样（两头的卡只在线的两端豁免）', () => {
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
      for (let index = 2; index < 48; index += 1) {
        const t = index / 50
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
    for (let round = 0; round < 400; round += 1) {
      const boxes = boxesAround()
      const from: End = { x: rnd(1600), y: rnd(900), side: sides[rnd(3)] as Side }
      const to: End = { x: rnd(1600), y: rnd(900), side: sides[rnd(3)] as Side }
      const skip = boxes.slice(0, 2)
      expect(bezierBlocked(from, to, boxes, skip)).toBe(oracle(from, to, boxes, skip))
      expect(bezierBlocked(from, to, boxes, [])).toBe(oracle(from, to, boxes, []))
    }
  })
})

describe('buildRoutes 缓存', () => {
  it('同文档与同尺寸跨 routeBase 命中同一份结果，尺寸或拖动变化时重算', () => {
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
    const firstBase = { current: null as RouteBase | null }
    const first = buildRoutes({ doc, dragging: {}, sized: 0, sizes, routeBase: firstBase })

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

    // 尺寸变了：必须重算，且新结果不等于旧引用。
    const resized = new Map([['a', { width: 216, height: 110 }]])
    const third = buildRoutes({
      doc,
      dragging: {},
      sized: 4,
      sizes: resized,
      routeBase: { current: null },
    })
    expect(third).not.toBe(first)

    // 拖动中：走实时路线而不返还缓存结果，且能复用 routeBase。
    const dragBase = { current: secondBase.current }
    const dragged = buildRoutes({
      doc,
      dragging: { a: { x: 40, y: 60 } },
      sized: 3,
      sizes,
      routeBase: dragBase,
    })
    expect(dragged).not.toBe(first)
  })
})
