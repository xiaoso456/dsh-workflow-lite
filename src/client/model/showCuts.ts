/**
 * dsh-workflow-lite — 展示模式里断开画的线（{@link showLayout} 用）：换排时两排之间要从右往左走的线
 * （判断见 showFold 的 `isCut`）平时只画两头，悬停时补上中段。
 *
 * 整条线照常走：出口 → 竖着朝目标那一排走 → 两排之间横过去 → 目标左边竖着进入口。两头就是它的头尾：
 * - 出发一头：出口右边一小段再竖着走一段，条件签挂在这段竖线上（避开卡片、停靠条），走到头画空心点；
 * - 到达一头：从目标左边的缝里竖着出现（空心点），拐进入口。
 * 中段从两排之间的正中横过去，不占道；分成两半，悬停时从两个端点往中间长。
 *
 * 画的时候整条线只画一条（线和光晕各一条），靠遮罩决定露哪些：两头一直露着，中段的两半悬停时长出来。
 * 分成几段各画一条的话，接头处虚线节奏要对齐，半透明的光晕在接头叠两层、遮罩在接缝留一道细缝。
 * 两半在遮罩里各往外多画一点，和两头、和对方叠上，长全了以后看不出接缝。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showCuts
 */

import type { Box } from './showGeo.ts'
import { CHIP_H } from './showLanes.ts'
import { halves, orthPath, type Pt, polyLength, stretch } from './showPaths.ts'

/** 断开画的线：平时只露两头，悬停时补上中段（都是遮罩，线本身是整条）。 */
export interface ShowCut {
  /** 出发一头：出口到端点（一直露着）。 */
  head: string
  /** 到达一头：端点到入口（一直露着）。 */
  tail: string
  /**
   * 换布局时旧线收回去画的路径：两头拼在一起，到达一头反着画（箭头那头在前），描边偏移从末尾往前收——
   * 出发一头先从端点缩回出口，到达一头再从端点缩回入口，都是从断开处消失。
   */
  retract: string
  /** 中段对半分，各从一个端点长到正中（悬停时露出来），两头各多出 {@link OVERLAP}。 */
  grow: [string, string]
  /** 两半各多长。 */
  growLen: [number, number]
  /** 两个端点（空心点）。 */
  from: Pt
  to: Pt
}

/** 中段的两半往外多画多少：和两头、和对方叠上，遮罩的接缝处不留细缝。 */
const OVERLAP = 2

/** 没挂条件签时，两个端点离卡片多远。 */
const REACH = 16
/** 条件签离卡片多远；签过去端点再走多远。 */
const CHIP_GAP = 6
const PAST_CHIP = 8
/** 条件签找空位时每次挪多少、最多挪几次。 */
const STEP = 6
const TRIES = 40

/** 一条断开的线要摆的东西（骨架坐标：x 是最终的，y 还没按排挪）。 */
export interface CutPlan {
  s: Box
  t: Box
  /** 出发一头、到达一头竖着走的那一段在哪。 */
  outX: number
  inX: number
  /** 目标在后面的排：出发一头往下走、到达一头从上方来（跨排的回边反过来）。 */
  down: boolean
  chipW: number | null
  /** 字折在脸后面（通过、未通过）：平时只露一张小脸，得落在竖线上，不左右挪。 */
  fold: boolean
}

/** 两头停在哪（y 各按自己那一排的骨架坐标）。 */
export interface CutEnds {
  headEnd: number
  tailStart: number
  /** 条件签的中心（出发那一排的骨架坐标）。 */
  chip: Pt | null
}

const hits = (a: Box, b: Box, pad = 4): boolean =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad

/**
 * 定两头：到达一头离卡片 {@link REACH}；出发一头竖着走到条件签过去一点（没签就走 {@link REACH}）。
 * 签盖住竖线，从卡片边上起一格格往外找不压 `busy` 的地方（找到的也记进 `busy`）。
 */
export function cutEnds(plan: CutPlan, busy: Box[]): CutEnds {
  const { s, t, down, chipW } = plan
  const tailStart = down ? t.y - REACH : t.y + t.h + REACH
  if (chipW === null) {
    return { headEnd: down ? s.y + s.h + REACH : s.y - REACH, tailStart, chip: null }
  }
  const box = chipSpot(plan, chipW, busy)
  busy.push(box)
  return {
    headEnd: down ? box.y + CHIP_H + PAST_CHIP : box.y - PAST_CHIP,
    tailStart,
    chip: [box.x + chipW / 2, box.y + CHIP_H / 2],
  }
}

function chipSpot(plan: CutPlan, w: number, busy: readonly Box[]): Box {
  const { s, outX, down, fold } = plan
  // 左右挪的时候签仍要盖住竖线；折着的只露一张脸，挪开就离了线，只往外找。
  const shifts = [0]
  if (!fold) for (let d = STEP; d <= w / 2 - 10; d += STEP) shifts.push(-d, d)
  const at = (i: number, dx: number): Box => ({
    x: outX + dx - w / 2,
    y: down ? s.y + s.h + CHIP_GAP + i * STEP : s.y - CHIP_GAP - CHIP_H - i * STEP,
    w,
    h: CHIP_H,
  })
  for (let i = 0; i < TRIES; i += 1) {
    for (const dx of shifts) {
      const box = at(i, dx)
      if (!busy.some((other) => hits(box, other))) return box
    }
  }
  return at(0, 0)
}

/**
 * 按排挪好以后画出来：`s`、`t` 是挪好的卡片，`headEnd`、`tailStart` 是挪好的端点高度，`ly` 是中段横过去的高度。
 * 返回整条线（悬停时就是它）和断开的几段。
 */
export function cutPaths(
  s: Box,
  t: Box,
  outX: number,
  inX: number,
  headEnd: number,
  tailStart: number,
  ly: number,
): { full: Pt[]; cut: ShowCut } {
  const sy = s.y + s.h / 2
  const ty = t.y + t.h / 2
  const start: Pt = [s.x + s.w, sy]
  const from: Pt = [outX, headEnd]
  const to: Pt = [inX, tailStart]
  const head: Pt[] = [start, [outX, sy], from]
  const mid: Pt[] = [from, [outX, ly], [inX, ly], to]
  const tail: Pt[] = [to, [inX, ty], [t.x, ty]]
  const [half1, half2] = halves(mid)
  // 前一半往回伸进出发一头、往前伸过正中；后一半往回伸进到达一头。
  const a = stretch(half1, OVERLAP, OVERLAP)
  const b = stretch(half2, OVERLAP, 0)
  return {
    full: [start, [outX, sy], [outX, ly], [inX, ly], [inX, ty], [t.x, ty]],
    cut: {
      head: orthPath(head),
      tail: orthPath(tail),
      retract: `${orthPath([...tail].reverse())} ${orthPath(head)}`,
      grow: [orthPath(a), orthPath(b)],
      growLen: [Math.ceil(polyLength(a)), Math.ceil(polyLength(b))],
      from,
      to,
    },
  }
}
