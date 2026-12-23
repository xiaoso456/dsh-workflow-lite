import { type RefObject, useRef } from 'react'
import { flushSync } from 'react-dom'
import { EASE_OUT, REDUCED } from './shared.ts'

type Direction = -1 | 0 | 1
type ScopedElement = HTMLElement & {
  startViewTransition?: (options: { update(): void; types: string[] }) => ViewTransition
}

export function tabDirection<T>(tabs: readonly T[], current: T, next: T): Direction | null {
  if (current === next) return null
  return tabs.indexOf(next) > tabs.indexOf(current) ? 1 : -1
}

/** 正文自己从多远滑进来、滑多久（和整块滑的一样，见 paneTransition.module.css）。 */
const BODY_SHIFT = 8
const BODY_MS = 180

/**
 * `body`：页头原位交接时，只有这个选择器找到的几块滑进来。由这里放动画，不写成「过渡中 … ~ *」那样的样式规则：
 * 最右边认不出是谁，浏览器在过渡开始、结束时都要把整页样式重算一遍（几千个元素上百毫秒）。
 */
export function usePaneTransition(
  mode: 'pane' | 'text' = 'pane',
  body?: string,
): {
  scope: RefObject<HTMLDivElement | null>
  change(update: () => void, direction?: Direction | null): void
} {
  const scope = useRef<HTMLDivElement | null>(null)
  const current = useRef<ViewTransition | null>(null)
  const revision = useRef(0)

  const change = (update: () => void, direction: Direction | null = 0): void => {
    const request = ++revision.current
    const previous = current.current
    current.current = null
    previous?.skipTransition()
    const target: ScopedElement | null = scope.current
    if (
      direction === null ||
      target?.isConnected !== true ||
      REDUCED?.matches ||
      !target.startViewTransition
    ) {
      update()
      return
    }
    const types = [`wl-${mode}`]
    if (mode === 'pane' && direction !== 0) types.push(direction > 0 ? 'wl-forward' : 'wl-backward')
    const apply = (): void => {
      if (revision.current === request && target === scope.current && target.isConnected) {
        flushSync(update)
      }
    }
    let transition: ViewTransition
    try {
      transition = target.startViewTransition({ update: apply, types })
    } catch {
      update()
      return
    }
    current.current = transition
    const clear = (): void => {
      if (current.current === transition) current.current = null
    }
    const slideBody = (): void => {
      if (body === undefined || !direction) return
      for (const part of target.querySelectorAll(body)) {
        part.animate(
          { transform: [`translateX(${BODY_SHIFT * direction}px)`, 'none'] },
          { duration: BODY_MS, easing: EASE_OUT, fill: 'backwards' },
        )
      }
    }
    void transition.ready.then(slideBody).catch(() => {})
    void transition.finished.then(clear, clear)
  }

  return { scope, change }
}
