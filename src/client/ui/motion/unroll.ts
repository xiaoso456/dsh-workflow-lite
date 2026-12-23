/**
 * dsh-workflow-lite — 竖着的一列像抽屉一样拉出、推回：多出来的行从上一行背后滑出来，少掉的推回它背后，
 * 下面的行同时同速跟着走，串着各行的竖线一直连着（算法见 `model/unroll.ts`）。和路径栏、步骤条的 useTrail 是同一种动法。
 *
 * 靠遮挡做出来：行要有不透明的底，动的这一会儿越靠上的行叠得越高；超出列表顶端的由外面的滚动框裁掉。
 * 只动 `translate`（同处替换时加透明度）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/unroll
 */

import { type RowMove, rowPath, unrollPlan } from '../../model/unroll.ts'
import type { Ghost } from '../kit/ghost.ts'
import type { Slot } from './flip.ts'
import { EASE_OUT, easeOutAt, leaving, seen } from './shared.ts'
import { leftToSlide, slideAlong, slideFrom, slideOffset, slidePath } from './slide.ts'

/** 走得远的久一点，短的不拖。 */
const MS = { least: 260, most: 380, perPx: 0.4 }

/** 删掉的一行：它的影子已经按 `slot` 摆回原处。 */
export interface Gone {
  node: HTMLElement
  slot: Slot
  ghost: Ghost
}

/** 每一列上一次动的那批：又变了，叠放次序由新的一批来收拾。 */
const batches = new WeakMap<HTMLElement, object>()

/** 排完版、画之前叫：`before`、`after` 是各行增删前后占的地方，`band` 是视口里看得见的上下边。 */
export function unroll(
  list: HTMLElement,
  before: ReadonlyMap<HTMLElement, Slot>,
  after: ReadonlyMap<HTMLElement, Slot>,
  gone: readonly Gone[],
  band: [number, number],
): void {
  // 先读完，再一起写。
  const origin = list.getBoundingClientRect().top
  const visible = (slot: Slot): boolean => seen(band, origin + slot.top, slot.height)
  const own = new Set(gone.map(({ ghost }) => ghost.node))
  const stale = [...list.children].filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && leaving.has(child) && !own.has(child),
  )
  const tip = Math.max(0, ...stale.map((el) => el.getBoundingClientRect().bottom - origin))
  const plan = unrollPlan(before, after, band[1] - origin, tip)
  const height = [...after.values()].reduce((end, slot) => Math.max(end, slot.top + slot.height), 0)
  // 某一行正在展开、收起：它下面的行本来就跟着排版一帧帧走，不再补位移。
  const flowing = list.querySelector(':scope > :not([inert]) [data-moving]') !== null
  const moves = new Map(
    [...after].flatMap(([row, slot]) => {
      const was = before.get(row)
      if (flowing || was === undefined || was.top === slot.top) return []
      if (!visible(slot) && !visible(was)) return []
      return [[row, was.top - slot.top + slideOffset(row)[1]] as const]
    }),
  )
  /** 一行（底边在 `slot` 的底边）怎么走；同处替换的不藏。 */
  const pathOf = (slot: Slot, from: number, to: number, move: RowMove<HTMLElement>): number[] => {
    const gate = move.gate === null ? undefined : after.get(move.gate)
    const gateBottom = gate === undefined ? 0 : gate.top + gate.height
    return rowPath(
      {
        from,
        to,
        hide: move.fade ? Number.NEGATIVE_INFINITY : gateBottom - slot.top - slot.height,
        gate: move.gate === null ? 0 : (moves.get(move.gate) ?? 0),
      },
      easeOutAt,
    )
  }
  const enters = [...plan.entering].flatMap(([row, move]) => {
    const slot = after.get(row)
    if (slot === undefined || !visible(slot)) return []
    return [{ row, move, path: pathOf(slot, move.by, 0, move) }]
  })
  const leaves = gone.flatMap(({ node, slot, ghost }) => {
    const move = plan.leaving.get(node)
    if (move === undefined) return []
    return [{ el: ghost.node, slot, move, path: pathOf(slot, leftToSlide(node), move.by, move) }]
  })

  const far = Math.max(0, ...[...enters, ...leaves].map(({ move }) => Math.abs(move.by)))
  const ms = Math.min(MS.most, MS.least + far * MS.perPx)
  if (enters.some(({ move }) => move.tail)) for (const el of stale) el.remove()
  for (const { row, move, path } of enters) {
    slideAlong(row, path, ms)
    if (move.fade) row.animate({ opacity: [0, 0, 1], offset: [0, 0.3, 0.8] }, ms)
  }
  for (const [row, fromY] of moves) slideFrom(row, fromY, 0, ms, 0, EASE_OUT)
  for (const { el, slot, move, path } of leaves) {
    // 末尾的几行跟着列表的底边走：上面那一行正在收起时，底边一路往上，推回去的地方也跟着上去。
    if (move.tail) el.style.top = `calc(100% + ${slot.top - height}px)`
    const out = el.animate({ translate: slidePath(path) }, { duration: ms, fill: 'forwards' })
    // 同一处换成别的：先淡掉，新的再淡出来，两行字不叠在一起。
    if (move.fade)
      el.animate({ opacity: [1, 0, 0], offset: [0, 0.4, 1] }, { duration: ms, fill: 'forwards' })
    const drop = (): void => el.remove()
    out.finished.then(drop, drop)
  }
  stack(list, [...after.keys()], ms)
}

/** 动的这一会儿越靠上的行叠得越高（影子都垫在最底下），动完还原。 */
function stack(list: HTMLElement, rows: readonly HTMLElement[], ms: number): void {
  const batch = {}
  batches.set(list, batch)
  rows.forEach((row, index) => {
    row.style.zIndex = String(rows.length - index)
  })
  // 一段空动画当表：和各行同时走完。
  list.animate(null, ms).addEventListener('finish', () => {
    if (batches.get(list) !== batch) return
    for (const row of rows) row.style.removeProperty('z-index')
  })
}
