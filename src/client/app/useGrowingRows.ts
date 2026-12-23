/**
 * dsh-workflow-lite — 很长的一列滚到哪挂到哪（规矩见 `model/growingRows.ts`）：看得见的只有前面十几行，
 * 上百行一起挂上要一百多毫秒，每多挂一批前面的行还要跟着重算一遍样式。没滚到的就不挂。
 *
 * 没挂上的几行由列表后面的一块空白占住高度，滚动条不跟着变；这块空白快露出来时往下接。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useGrowingRows
 */

import { useCallback, useReducer, useRef } from 'react'
import { growRows, NO_ROWS, rowsFor } from '../model/growingRows.ts'

/** 离露出来还有这么远就先接上。 */
const AHEAD_PX = 240

/** 这一次渲染挂前面几行；`rest` 挂在占高度的那块空白上，它的父元素就是滚动的那一层。 */
export function useGrowingRows(
  owner: string,
  count: number,
): { shown: number; rest: (node: HTMLElement | null) => (() => void) | undefined } {
  const held = useRef(NO_ROWS)
  const [, render] = useReducer((n: number) => n + 1, 0)
  held.current = rowsFor(held.current, owner, count)
  const rest = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined
    const watcher = new IntersectionObserver(
      (entries) => {
        const seen = entries.at(-1)
        if (seen?.isIntersecting !== true || seen.rootBounds === null) return
        const { shown, count: total } = held.current
        const row = seen.boundingClientRect.height / Math.max(1, total - shown)
        const reach = seen.rootBounds.bottom - seen.boundingClientRect.top
        held.current = growRows(held.current, Math.ceil(reach / Math.max(1, row)))
        render()
      },
      { root: node.parentElement, rootMargin: `0px 0px ${AHEAD_PX}px 0px` },
    )
    watcher.observe(node)
    return () => watcher.disconnect()
  }, [])
  return { shown: held.current.shown, rest }
}
