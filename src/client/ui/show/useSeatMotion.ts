/**
 * dsh-workflow-lite — 展示画布上短卡的弹出和收起：从一个算好的点长出来、缩回那个点（和「预览计划」同一路数，macOS 最小化的味道）。
 *
 * - 弹出：卡片缩成一小块、叠在那个点上，用弹簧放大到位；淡入只在前三成，先看到一小块从点上冒出来；
 * - 收起：缩回同一个点、淡出（调用方多挂一会儿再卸，见 `CARD_EXIT_MS`）。
 *
 * 那个点（`origin`）是弹出时就算好的：线的短卡是线的锚点，步骤、资料的短卡是它们挨着卡片的那条边的中点。
 * 缩放的原点直接放在这个点上，不用再算位移。只动 transform 和 opacity。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useSeatMotion
 */

import { type RefObject, useEffect, useLayoutEffect } from 'react'
import { springOf } from '../kit/Modal.tsx'

/** 弹出点，相对展示画布左上角。 */
export interface SeatOrigin {
  x: number
  y: number
}

const REDUCED = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null
/** 缩到多小：不到 0.2，像从点上长出来。 */
const FOLDED = 0.18
/** 弹出、收起的时长（收起的时长要和 `CARD_EXIT_MS` 对得上）。 */
const GROW_MS = 520
export const SHRINK_MS = 200

export function useSeatMotion(
  seatRef: RefObject<HTMLElement | null>,
  origin: SeatOrigin,
  leaving: boolean,
): void {
  // 只在挂上时放一次：换一张卡（同一个组件接着画）靠调用方给的 key 重新挂。
  useLayoutEffect(() => {
    const seat = seatRef.current
    const frame = seat?.offsetParent
    if (seat === null || !(frame instanceof HTMLElement) || REDUCED?.matches === true) return
    const box = seat.getBoundingClientRect()
    const area = frame.getBoundingClientRect()
    seat.style.transformOrigin = `${origin.x - (box.left - area.left)}px ${origin.y - (box.top - area.top)}px`
    seat.animate(
      [
        { transform: `scale(${FOLDED})`, opacity: 0 },
        { opacity: 1, offset: 0.3 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: GROW_MS, easing: springOf(seat), fill: 'backwards' },
    )
  }, [])

  useEffect(() => {
    const seat = seatRef.current
    if (!leaving || seat === null) return
    seat.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: `scale(${FOLDED})`, opacity: 0 },
      ],
      { duration: SHRINK_MS, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
    )
  }, [leaving, seatRef])
}
