/**
 * dsh-workflow-lite — 一块内容换成另一份时，新内容淡入、略上浮（展示模式短卡换一张、预览换一项）。
 *
 * 只动 `opacity` 和 `transform`，不插拔元素：内容本身由调用方换；这里只在 `key` 变了的那次提交里放一下。
 * 第一次挂上不放（那时有容器自己的入场）；`key` 变成 `null` 也不放。「减少动态效果」时不放。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useSwapIn
 */

import { useLayoutEffect, useRef } from 'react'
import { EASE_OUT, REDUCED } from '../motion/shared.ts'

/** 新内容淡入用多久（毫秒）。 */
const SWAP_MS = 240

export function useSwapIn(target: () => Element | null | undefined, key: string | null): void {
  const was = useRef(key)
  const pick = useRef(target)
  pick.current = target
  useLayoutEffect(() => {
    const before = was.current
    was.current = key
    if (key === null || before === null || before === key || REDUCED?.matches === true) return
    pick.current()?.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: SWAP_MS, easing: EASE_OUT },
    )
  }, [key])
}
