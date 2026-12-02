/**
 * dsh-workflow-lite — 展示模式里线和线上小字怎么错开（{@link showLayout} 用）。
 *
 * - 从骨架上方横过去的段（回边、跨过中间几列的线）分道走：左右范围重叠的不在同一高度，
 *   窄的贴近骨架、宽的在外圈（套着走，不交叉）；每条先试自己能到的最低处，挤了再往上一道。
 * - 线上的小字（条件、名字）不压别的小字，也不压别的横段：同一道上先沿着线挪一挪，挪不开再换道。
 * - 骨架里的线（相邻几列之间）几条进同一步骤时末段是共用的，小字换到各自那一段上。
 *
 * 纯函数；小字的宽度按文字估（不量 DOM），宁宽勿窄。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showLanes
 */

import { textWidth } from './textWidth.ts'

/** 线上牌子的高（和 faces/lineChip.module.css 的 `.chip` 一套；小脸 20 高，不超过它）。 */
export const CHIP_H = 22

/** 小字和小字、小字和线之间至少留的空。 */
const CHIP_PAD = 4

/** 左右范围算重叠时多算的余量（两段首尾挨着也算撞）。 */
const LINE_PAD = 6

/** 小字在一段上依次试的位置（段长的几分之几）。 */
const CHIP_SLOTS = [0.5, 0.32, 0.68, 0.18, 0.82] as const

/** 线上的小脸：通过、未通过各一张，别的条件是「自定义」；没条件的线没有脸。 */
export type ConditionFace = 'pass' | 'fail' | 'custom'

/**
 * 线上挂的东西由哪几块拼成：条件的小脸、牌子（字 / 回头 / 第几轮）、交接气泡。
 * 通过、未通过的字平时折在脸后面（悬停这条线、短卡开着时才展开）；起了名字、或是回头线，字就一直写着。
 */
export function markParts(line: {
  back: boolean
  condition?: string | undefined
  label?: string | undefined
}): { face: ConditionFace | null; fold: boolean } {
  const condition = line.condition ?? ''
  const face: ConditionFace | null =
    condition === '' ? null : condition === 'pass' || condition === 'fail' ? condition : 'custom'
  const named = (line.label?.trim() ?? '') !== ''
  return { face, fold: (face === 'pass' || face === 'fail') && !named && !line.back }
}

/**
 * 线上挂的那一块大约多宽；什么都不挂是 `null`（没条件、没名字的前进线）。和 ui/show/ShowLineMark 一套：
 * - 条件的小脸 20 宽；牌子贴在脸右边压住 7、左内边距多 3（字不压到脸上）。字折在脸后面时也按展开后的宽留位置：
 *   悬停时它从脸里展开、整块仍以线上这一点为中心，留够了才不压到旁边的卡片和小字。
 * - 牌子（faces/lineChip.module.css）：左右内边距 8、边框 1、字号 11 半粗、文字最宽 120；
 *   回头线前面带循环图标（没字也挂），实例里后面还可能跟「第 N 轮」；只管先后又没有别的字的线，牌子上写「只管先后」。
 * - 附了交接说明的线，最右边贴一颗 20 宽的小气泡（前面有东西时压住 5）。
 */
export function chipWidth(line: {
  back: boolean
  condition?: string | undefined
  label?: string | undefined
  orderOnly?: boolean | undefined
  note?: string | undefined
}): number | null {
  const label = line.label?.trim() ?? ''
  const text = label !== '' ? label : (line.condition ?? '')
  const flowOnly = text === '' && line.orderOnly === true
  const noted = line.note !== undefined
  if (text === '' && !line.back && !noted && !flowOnly) return null
  const { face } = markParts(line)
  // 「通过 / 未通过」按界面上的字算（英文 Passed / Failed 也差不多宽）；半粗的字按宽 6% 算。
  const raw = label === '' && (text === 'pass' || text === 'fail') ? 3.6 * 11 : textWidth(text, 11)
  const words = flowOnly ? 4.4 * 11 : text === '' ? 0 : Math.min(120, raw * 1.06)
  // 回头线：图标 11 + 间距 3；「第 N 轮」连竖线和左边距约 52 + 间距 3。
  const back = line.back ? (text === '' ? 11 : 14) + 55 : 0
  const pill = text !== '' || line.back || flowOnly
  const head = face === null ? 0 : 20
  const body = pill ? 18 + words + back - (face === null ? 0 : 4) : 0
  const bubble = noted ? (head + body > 0 ? 15 : 20) : 0
  return Math.ceil(head + body + bubble)
}

/** 一块小字：中心与宽（高都是 {@link CHIP_H}）。 */
export interface ChipBox {
  x: number
  y: number
  w: number
}

const overlap = (a1: number, a2: number, b1: number, b2: number, pad: number): boolean =>
  a1 < b2 + pad && b1 < a2 + pad

const chipsHit = (a: ChipBox, b: ChipBox): boolean =>
  overlap(a.x - a.w / 2, a.x + a.w / 2, b.x - b.w / 2, b.x + b.w / 2, CHIP_PAD) &&
  Math.abs(a.y - b.y) < CHIP_H + CHIP_PAD

/** 从骨架上方横过去的一段：左右范围、最低能到哪（再低就碰到块了）、小字多宽。 */
export interface LaneAsk {
  x1: number
  x2: number
  /** 最低（y 最大）能走到的高度。 */
  floor: number
  chipW: number | null
}

/** 分好的道：横段走的高度、小字的中心 x。 */
export interface Lane {
  y: number
  chipX: number
}

interface Laid {
  x1: number
  x2: number
  y: number
  chip: ChipBox | null
}

/** 一段在 `y` 上、小字在 `chipX` 时和已经分好的撞不撞。 */
function clash(
  ask: LaneAsk,
  y: number,
  chip: ChipBox | null,
  laid: readonly Laid[],
  step: number,
): boolean {
  return laid.some((other) => {
    const dy = Math.abs(y - other.y)
    if (overlap(ask.x1, ask.x2, other.x1, other.x2, LINE_PAD) && dy < step) return true
    // 小字压到别的横段、别的小字压到这条横段。
    const reach = CHIP_H / 2 + CHIP_PAD - 1
    if (chip !== null && dy < reach) {
      if (overlap(chip.x - chip.w / 2, chip.x + chip.w / 2, other.x1, other.x2, 0)) return true
    }
    if (other.chip !== null && dy < reach) {
      const o = other.chip
      if (overlap(o.x - o.w / 2, o.x + o.w / 2, ask.x1, ask.x2, 0)) return true
    }
    return chip !== null && other.chip !== null && chipsHit(chip, other.chip)
  })
}

/** 小字在这一段上依次试的中心 x（放得下时整块留在段内）。 */
function chipSlots(ask: LaneAsk): number[] {
  const w = ask.chipW ?? 0
  const lo = ask.x1 + w / 2
  const hi = ask.x2 - w / 2
  const mid = (ask.x1 + ask.x2) / 2
  if (hi <= lo) return [mid]
  return CHIP_SLOTS.map((f) => Math.min(hi, Math.max(lo, ask.x1 + (ask.x2 - ask.x1) * f)))
}

/**
 * 给横过去的段分道，结果和 `asks` 一一对应。窄的先分（贴着骨架），宽的套在外面；
 * 每段从自己的 `floor` 起往上一道一道试（道距 `step`），找到横段和小字都不撞的那道。
 */
export function laneUp(asks: readonly LaneAsk[], step: number): Lane[] {
  const order = asks
    .map((ask, index) => ({ ask, index }))
    .sort((a, b) => a.ask.x2 - a.ask.x1 - (b.ask.x2 - b.ask.x1) || b.ask.floor - a.ask.floor)
  const laid: Laid[] = []
  const out: Lane[] = asks.map((ask) => ({ y: ask.floor, chipX: (ask.x1 + ask.x2) / 2 }))
  for (const { ask, index } of order) {
    const slots = chipSlots(ask)
    let y = ask.floor
    let chipX = slots[0] as number
    // 道数有限：每段连小字最多挡住上下 2 × (CHIP_H + CHIP_PAD) 高，几道就越过去了。
    for (let tries = 0; tries <= laid.length * 4 + 1; tries += 1) {
      const fit = slots.find((x) => {
        const chip = ask.chipW === null ? null : { x, y, w: ask.chipW }
        return !clash(ask, y, chip, laid, step)
      })
      if (fit !== undefined) {
        chipX = fit
        break
      }
      y -= step
    }
    out[index] = { y, chipX }
    laid.push({
      x1: ask.x1,
      x2: ask.x2,
      y,
      chip: ask.chipW === null ? null : { x: chipX, y, w: ask.chipW },
    })
  }
  return out
}

const CHIP_STEP = CHIP_H + CHIP_PAD
const STACK_NUDGE = 4

/**
 * 骨架里的线的小字（同对卡片之间有多条线时竖着叠开）：按顺序试各候选中心，
 * 取第一个整叠都不压别的小字的；都压到时围绕首个候选上下挪开找空位，放下的记进 `placed`。
 */
export function placeChipStack(
  candidates: readonly { x: number; y: number }[],
  widths: readonly number[],
  placed: ChipBox[],
): { x: number; y: number }[] {
  const first = candidates[0] as { x: number; y: number }
  if (widths.length === 0) return []
  const offsets = widths.map((_, i) => (i - (widths.length - 1) / 2) * CHIP_STEP)
  const clear = (x: number, y: number): boolean =>
    widths.every((w, i) =>
      placed.every((other) => !chipsHit({ x, y: y + (offsets[i] as number), w }, other)),
    )
  let center = candidates.find((at) => clear(at.x, at.y))
  if (center === undefined) {
    const limit = placed.length * CHIP_STEP + 120
    for (let d = STACK_NUDGE; d <= limit; d += STACK_NUDGE) {
      if (clear(first.x, first.y + d)) {
        center = { x: first.x, y: first.y + d }
        break
      }
      if (clear(first.x, first.y - d)) {
        center = { x: first.x, y: first.y - d }
        break
      }
    }
    center ??= first
  }
  const at = center
  return widths.map((w, i) => {
    const pos = { x: at.x, y: at.y + (offsets[i] as number) }
    placed.push({ ...pos, w })
    return pos
  })
}

/**
 * 骨架里的线的小字：按顺序试几个候选位置，取第一个不压别的小字的（都压就上下挪开）；放下的记进 `placed`。
 */
export function placeChip(
  candidates: readonly { x: number; y: number }[],
  w: number | null,
  placed: ChipBox[],
): { x: number; y: number } {
  if (w === null) return candidates[0] as { x: number; y: number }
  return placeChipStack(candidates, [w], placed)[0] as { x: number; y: number }
}
