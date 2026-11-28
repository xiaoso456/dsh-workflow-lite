/**
 * dsh-workflow-lite — 悬停弹出的时机（展示模式的短卡、短卡里的内容预览共用）。
 *
 * - 指着停一会儿才弹（路过不弹）；
 * - 已经弹着、或刚收起没多久，指到下一个直接换（扫过去看一排时不用每个都等）；
 * - 离开后留一小段宽限：从元素挪进弹出来的卡片（中间隔着一道缝）时不收；进了卡片调 {@link HoverIntent.hold} 留住；
 * - 给了 `aim`（指针正往弹出来的那块去）：去的路上扫过别的不换、离开不收，停下来再说。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useHoverIntent
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export interface HoverTiming {
  /** 指着停多久才弹（毫秒）。 */
  open: number
  /** 离开后多久收起。 */
  close: number
  /** 收起后多久之内指到别的还算「热着」，直接弹。 */
  warm: number
}

export interface HoverIntent<V> {
  /** 弹着的是什么；没弹是 `null`。 */
  value: V | null
  /** 指到了 `next`。 */
  enter(next: V): void
  /** 离开了（元素或卡片）：过一会儿收起，除非又指回来、或进了卡片。 */
  leave(): void
  /** 离开了还没弹出来的那一个：不弹了；弹着的照旧。 */
  cancel(): void
  /** 进了卡片：留住，路上没换成的也不换了。 */
  hold(): void
  /** 直接换成 `next`（点击、键盘），`null` 是立刻收起；不等。 */
  set(next: V | null): void
}

/** 指针还在往弹出来的那块去：隔多久再看一次。 */
const AIM_RETRY = 80

export function useHoverIntent<V>(timing: HoverTiming, aim?: () => boolean): HoverIntent<V> {
  const [value, setValue] = useState<V | null>(null)
  const shown = useRef(false)
  shown.current = value !== null
  const openTimer = useRef(0)
  const closeTimer = useRef(0)
  /** 上一次收起的时刻。 */
  const closedAt = useRef(Number.NEGATIVE_INFINITY)
  const time = useRef(timing)
  time.current = timing
  const aimRef = useRef(aim)
  aimRef.current = aim
  /** 弹着、指针正往弹出来的那块去。 */
  const aiming = (): boolean => shown.current && aimRef.current?.() === true

  const clear = useCallback((): void => {
    window.clearTimeout(openTimer.current)
    window.clearTimeout(closeTimer.current)
  }, [])
  useEffect(() => clear, [clear])

  const set = useCallback(
    (next: V | null): void => {
      clear()
      if (next === null && shown.current) closedAt.current = performance.now()
      setValue(next)
    },
    [clear],
  )
  const enter = useCallback(
    (next: V): void => {
      clear()
      const attempt = (): void => {
        if (aiming()) openTimer.current = window.setTimeout(attempt, AIM_RETRY)
        else setValue(next)
      }
      const warm = shown.current || performance.now() - closedAt.current < time.current.warm
      if (warm) attempt()
      else openTimer.current = window.setTimeout(() => setValue(next), time.current.open)
    },
    [clear],
  )
  const leave = useCallback((): void => {
    clear()
    const attempt = (): void => {
      if (aiming()) closeTimer.current = window.setTimeout(attempt, AIM_RETRY)
      else set(null)
    }
    closeTimer.current = window.setTimeout(attempt, time.current.close)
  }, [clear, set])
  const cancel = useCallback((): void => {
    window.clearTimeout(openTimer.current)
  }, [])

  return useMemo(
    () => ({ value, enter, leave, cancel, hold: clear, set }),
    [value, enter, leave, cancel, clear, set],
  )
}
