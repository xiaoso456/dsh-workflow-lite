/**
 * dsh-workflow-lite — 画布换一份内容（切工作流、切实例）：先盖住，再换。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/useCanvasSwitch
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useCanvasSession } from './canvasSession.tsx'

/**
 * `live` 是当前该画的那一份（`key` 变了 = 换了一份），`loading` 是正在读新的一份。
 * 返回 `view`（这一刻真正交给画布的）和 `busy`（画着的是旧的、新的还没到：外面让它点不了）。
 *
 * - 开始读：旧画布原地盖上纯色幕布（`CanvasSession.cover(...)`），旧的一份照样挂着，画布不卸载；
 * - 新的一份到了、上面还没盖：这一次渲染先照旧画，提交后盖上幕布，同一帧里再换成新的——新图换上去时上面一定盖着；
 * - 新画布摆好后由画布自己揭开（见 canvasCover.ts / canvasSession.tsx），这里不管揭；
 * - 卸载（例如模板与实例切换）时自动撤掉该层尚未揭开的幕布。
 *
 * 同一份内容里的编辑（`key` 不变）原样透传。
 */
export function useCanvasSwitch<V extends { key: string }>(
  root: React.RefObject<HTMLElement | null>,
  live: V | null,
  loading: boolean,
): { view: V | null; busy: boolean } {
  const session = useCanvasSession()
  const shown = useRef<V | null>(live)
  /** 已经盖好、可以换上去的那一份的 key。 */
  const [covered, setCovered] = useState<string | null>(null)
  const held = shown.current

  let view: V | null
  if (live === null) view = loading ? held : null
  else if (held === null || held.key === live.key || covered === live.key) view = live
  else view = held

  useLayoutEffect(() => {
    shown.current = view
  })

  const busy = view !== null && (live === null || live.key !== view.key)
  /** 新的到了、还没盖：提交后盖上再换。 */
  const pending = live !== null && view !== null && view.key !== live.key ? live.key : null
  const reading = loading && view !== null

  useLayoutEffect(() => {
    if (!reading) return
    session.cover(root.current)
    // 数字从这一刻起不再跟实时值：新画布挂上会把视口重置成缺省，缩放条不能先闪一下 100%。
    session.lockZoom()
  }, [reading, root, session])

  useLayoutEffect(() => {
    if (pending === null) return
    session.cover(root.current)
    session.lockZoom()
    setCovered(pending)
  }, [pending, root, session])

  useEffect(() => {
    if (view === null && !loading) session.cancelCoversIn(root.current)
  }, [view, loading, root, session])

  useEffect(() => {
    const node = root.current
    return () => {
      session.cancelCoversIn(node)
    }
  }, [root, session])

  return { view, busy }
}

/**
 * 画布换内容时，在新的一份换上去之前把旧图原样定住：`hold` 时一直交回上一次的子元素（同一个对象，React 不往下重画）。
 * 新的一份还在读时，各处的状态（选中、问题、运行状态……）已经换成新的那份、或者清空了；
 * 不定住的话旧图会先按它们重画一遍——这一下发生在盖上幕布之前，看得见。定住时画布是点不了的，旧的回调不会被调到。
 */
export function HoldWhile(props: {
  hold: boolean
  children: React.ReactNode
}): React.JSX.Element | React.ReactNode {
  const last = useRef(props.children)
  useLayoutEffect(() => {
    if (!props.hold) last.current = props.children
  })
  return props.hold ? last.current : props.children
}
