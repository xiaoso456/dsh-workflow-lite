/**
 * dsh-workflow-lite — 指针是不是正往弹出来的那块去（悬停弹出的「顺路」判断）。
 *
 * 从卡片里的一项挪到旁边的预览、从步骤挪到短卡，路上难免扫过别的项：扫过时不该换、也不该收。
 * 拿指针最近两处位置连成的方向，看它落不落在「上一处 → 目标近侧两角」张开的三角里：落在里面就是在往那边去。
 * 指针停下来（一小会儿没动）就不算在去的路上，停在哪就换成哪。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useAim
 */

import { useMemo, useRef } from 'react'

export interface Aim {
  /** 记下指针的位置（挂在外层的 `pointermove` 上）。 */
  track(event: { clientX: number; clientY: number }): void
  /** 指针此刻正往 `rect` 去（或已经在里面）。 */
  toward(rect: DOMRect | null | undefined): boolean
}

/** 挪够几像素才算一次「方向」（抖一下不算）。 */
const STEP = 4
/** 多久没动算停下了（毫秒）。 */
const STILL = 120
/** 目标近侧两角往外放宽一点（斜着挪也算）。 */
const SLACK = 12

interface Point {
  x: number
  y: number
}

export function useAim(): Aim {
  const last = useRef<Point & { at: number }>({ x: 0, y: 0, at: Number.NEGATIVE_INFINITY })
  const before = useRef<Point | null>(null)
  return useMemo(
    () => ({
      track(event) {
        const now = performance.now()
        const was = last.current
        if (Math.hypot(event.clientX - was.x, event.clientY - was.y) >= STEP) {
          before.current = { x: was.x, y: was.y }
          last.current = { x: event.clientX, y: event.clientY, at: now }
        } else {
          was.at = now
        }
      },
      toward(rect) {
        if (rect === null || rect === undefined) return false
        const p = last.current
        // 先看停没停：指针出了画布就不再有记录，留下的最后一处不能当成「还在往里走」。
        if (performance.now() - p.at > STILL) return false
        if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom) {
          return true
        }
        const from = before.current
        if (from === null) return false
        const [a, b] = nearCorners(p, rect)
        return inTriangle(p, from, a, b)
      },
    }),
    [],
  )
}

/** 目标朝着指针那一侧的两个角（往外放宽 {@link SLACK}）。 */
function nearCorners(p: Point, rect: DOMRect): [Point, Point] {
  if (p.x < rect.left) {
    return [
      { x: rect.left, y: rect.top - SLACK },
      { x: rect.left, y: rect.bottom + SLACK },
    ]
  }
  if (p.x > rect.right) {
    return [
      { x: rect.right, y: rect.top - SLACK },
      { x: rect.right, y: rect.bottom + SLACK },
    ]
  }
  const y = p.y < rect.top ? rect.top : rect.bottom
  return [
    { x: rect.left - SLACK, y },
    { x: rect.right + SLACK, y },
  ]
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

/** `p` 落在三角 `abc` 里（含边）。 */
export function inTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
  const d1 = cross(a, b, p)
  const d2 = cross(b, c, p)
  const d3 = cross(c, a, p)
  const negative = d1 < 0 || d2 < 0 || d3 < 0
  const positive = d1 > 0 || d2 > 0 || d3 > 0
  return !(negative && positive)
}
