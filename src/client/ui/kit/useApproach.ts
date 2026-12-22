/**
 * dsh-workflow-lite — 「快要点它了」：鼠标在上面停了一下、按下去了、键盘焦点到了。
 *
 * 点开要现读内容的东西用它提前读：等真的点下去，内容已经在手上，当下就能展开。
 * 鼠标只是扫过去（没停够 {@link DWELL_MS}）不算，一列行扫一遍不会每行都读。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/useApproach
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const DWELL_MS = 50

export interface Approach {
  near: boolean
  /** 铺到那一行的根上。 */
  handlers: Pick<
    React.DOMAttributes<HTMLElement>,
    'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onFocus' | 'onBlur'
  >
}

export function useApproach(): Approach {
  const [near, setNear] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const settle = useCallback((value: boolean) => {
    window.clearTimeout(timer.current)
    setNear(value)
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const handlers = useMemo<Approach['handlers']>(
    () => ({
      onPointerEnter: () => {
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setNear(true), DWELL_MS)
      },
      onPointerLeave: () => settle(false),
      onPointerDown: () => settle(true),
      onFocus: () => settle(true),
      onBlur: () => settle(false),
    }),
    [settle],
  )
  return { near, handlers }
}
