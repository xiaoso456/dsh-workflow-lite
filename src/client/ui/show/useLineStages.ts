/**
 * dsh-workflow-lite — 展示画布换布局时线的先后：旧线收回去、卡片滑、新线长出来。
 *
 * 阶段写在场景根元素的 `data-lines` 上（样式见 show.module.css 的「换布局时线的先后」）：
 * - `retract`：线还画在旧布局的路径上（`--wl-d-old`），按旧的屏幕位置从终点往起点收回去；
 * - `hold`：新布局的线都收着（卡片这时在滑）；
 * - `grow`：卡片差不多到位了，新布局的线从起点往终点长出来（按起点所在的列错开一点）；
 * - 没有这个属性：平时，线都在。
 *
 * 阶段的切换直接改 DOM 属性，不走 React 状态：线一多、卡片一多，每次重渲染都要整个场景重算，
 * 只改属性的话样式失效的范围就是几类元素。只有「旧布局里有、新布局里没有」的线（`leaving`）要先留着演完收回去，
 * 那几条走状态，演完拆掉（没有这样的线就一次状态也不动）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useLineStages
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ShowLayout, ShowLine } from '../../model/showLayout.ts'

/** 换布局之前的布局，和把它的坐标换算到现在的视口下的办法（画布坐标 = 旧坐标 × k + 位移）。 */
export interface LineGhost {
  before: ShowLayout
  k: number
  x: number
  y: number
  /** 现在这一层线的视图框左上角（线的坐标原点是画布的 (0, 0)，样式里的 transform 以视图框左上角为原点）。 */
  origin: { x: number; y: number }
}

/** 场景里和线的先后有关的东西：根元素的引用、旧布局、要留着演完的线。 */
export interface LineFx {
  attach(element: HTMLElement | null): void
  before: ShowLayout | null
  leaving: readonly ShowLine[]
}

const NONE: readonly ShowLine[] = []

/** 旧线收回去用多久（样式表里 `lineRetract` 的时长）。 */
export const RETRACT_MS = 200
/** 展示卡片完整滑入用多久（样式表里 `showGlideA/B` 的时长）。 */
const GLIDE_MS = 420
/** 从开始到新线开始长：卡片（420ms 缓出）此时已到位九成。 */
const GROW_AT_MS = 360
/** 长出来的时长加上最多错开的几列，都长完。 */
const GROW_DONE_MS = 420 + 6 * 30 + 40
/** 不用收旧线的一轮（从编辑模式切过来）从开始到线都长完、阶段属性撤掉要多久。 */
export const ENTER_DONE_MS = GROW_AT_MS + GROW_DONE_MS
/** 卡片已经在位时线收着停多久再长：至少画出一帧收着的样子，不然线是从「本来就在」直接开始长。 */
const REGROW_AT_MS = 40

/** 复用展示画布并重新滑入卡片时，线收着等多久才开始长（卡片约到位九成时起长）。 */
export function regrowDelay(flyMs: number): number {
  return flyMs > 0
    ? Math.max(REGROW_AT_MS, Math.round(flyMs * (GROW_AT_MS / GLIDE_MS)))
    : REGROW_AT_MS
}

export function useLineStages(): {
  fx: LineFx
  /**
   * 开始一轮。给了 `ghost` 就先收旧线，返回要把卡片按住多久；没有旧线（从编辑模式切过来）卡片不用等。
   * `leaving`：旧布局里有、新布局里没有的线（要留着演完）。
   */
  begin(ghost: LineGhost | null, leaving: readonly ShowLine[]): number
  /**
   * 复用仍在 DOM 里的展示画布（从编辑中途切回展示）：线和线上的小牌子先收着，等卡片快飞到位再长出来。
   * `flyMs` 为卡片本次滑入的时长（0 表示卡片已在位）；返回到线都长完要多久。
   */
  regrow(flyMs?: number): number
} {
  const scene = useRef<HTMLElement | null>(null)
  const timers = useRef<number[]>([])
  const queued = useRef<{ ghost: LineGhost | null; gone: readonly ShowLine[] } | null>(null)
  const [before, setBefore] = useState<ShowLayout | null>(null)
  const [leaving, setLeaving] = useState<readonly ShowLine[]>(NONE)

  const clear = useCallback((): void => {
    for (const timer of timers.current) window.clearTimeout(timer)
    timers.current = []
  }, [])

  const startOn = useCallback(
    (
      element: HTMLElement,
      ghost: LineGhost | null,
      gone: readonly ShowLine[],
      growAt = GROW_AT_MS,
    ): void => {
      clear()
      const after = (ms: number, next: () => void): void => {
        timers.current.push(window.setTimeout(next, ms))
      }
      if (ghost !== null) {
        // 把原点的差补回去：样式里的 transform 以视图框左上角为原点。
        const { x: ox, y: oy } = ghost.origin
        element.style.setProperty('--wl-gk', String(ghost.k))
        element.style.setProperty('--wl-gx', `${ghost.x - ox * (1 - ghost.k)}px`)
        element.style.setProperty('--wl-gy', `${ghost.y - oy * (1 - ghost.k)}px`)
        setBefore(ghost.before)
        if (gone.length > 0) setLeaving(gone)
      } else {
        setBefore(null)
        setLeaving((was) => (was.length === 0 ? was : NONE))
      }
      element.dataset.lines = ghost === null ? 'hold' : 'retract'
      if (ghost !== null) after(RETRACT_MS, () => (element.dataset.lines = 'hold'))
      after(growAt, () => (element.dataset.lines = 'grow'))
      after(growAt + GROW_DONE_MS, () => {
        delete element.dataset.lines
        setLeaving((was) => (was.length === 0 ? was : NONE))
      })
    },
    [clear],
  )

  const attach = useCallback(
    (element: HTMLElement | null): void => {
      scene.current = element
      if (element !== null && queued.current !== null) {
        const pending = queued.current
        queued.current = null
        startOn(element, pending.ghost, pending.gone)
      }
    },
    [startOn],
  )

  useEffect(
    () => () => {
      clear()
      queued.current = null
    },
    [clear],
  )

  const begin = useCallback(
    (ghost: LineGhost | null, gone: readonly ShowLine[]): number => {
      const element = scene.current
      if (element === null) {
        queued.current = { ghost, gone }
        return ghost === null ? 0 : RETRACT_MS
      }
      queued.current = null
      startOn(element, ghost, gone)
      return ghost === null ? 0 : RETRACT_MS
    },
    [startOn],
  )

  const regrow = useCallback(
    (flyMs = 0): number => {
      const element = scene.current
      if (element === null) return 0
      queued.current = null
      const growAt = regrowDelay(flyMs)
      startOn(element, null, NONE, growAt)
      return growAt + GROW_DONE_MS
    },
    [startOn],
  )

  const fx = useMemo(() => ({ attach, before, leaving }), [attach, before, leaving])
  return { fx, begin, regrow }
}
