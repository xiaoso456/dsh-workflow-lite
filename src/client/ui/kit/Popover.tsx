/**
 * dsh-workflow-lite — 触发器 + 浮层，以及"点外面就关"的监听。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/Popover
 */

import { type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from './cx.ts'
import css from './popover.module.css'
import { FLOAT_EXIT_MS } from './useFloat.tsx'

/**
 * 在 `ref` 之外按下指针就关掉。
 *
 * 监听挂在 `document` 的**捕获**阶段：React Flow 会在自己的按下处理里拦截冒泡，
 * 冒泡阶段的监听收不到"点在画布上"这一下。
 */
export function useDismiss(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  /** 不在 `ref` 里面、但点在上面也不算「外面」的（挂到别处的浮层）。 */
  also?: RefObject<HTMLElement | null>,
): void {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const element = ref.current
      if (element === null || !(event.target instanceof Node)) return
      if (element.contains(event.target)) return
      if (also?.current?.contains(event.target) === true) return
      close.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, ref, also])
}

/**
 * 触发器 + 浮层。浮层不走 portal：留在视图根的子树里，设计令牌照常继承。
 * 触发器在会裁内容的滚动框里、浮层又要伸出框外时，给 `layer`（框外的某一层，仍在视图根里）挂到那里，位置由 `style` 给。
 * `Esc` 在这里消化掉（不再冒到视图根去取消画布上的选中）。
 *
 * `hold`：浮层里正有一件事没做完（行内改名、挂在某一行上的确认卡）——点外面先只结束那件事，
 * 浮层留着，再点一下才收。浮层本身可聚焦（不进 Tab 序）：里面的按钮跟着一行被删掉时焦点有处可去，
 * Esc 照样能收起。
 */
export function Popover(props: {
  open: boolean
  onClose: () => void
  trigger: React.ReactNode
  children: React.ReactNode
  align?: 'start' | 'end'
  up?: boolean
  className?: string
  /** 浮层挂到这一层上（不挂在触发器旁边）；位置相对这一层，由 `style` 给。 */
  layer?: HTMLElement | null
  /** 写在浮层上的样式（挂到 `layer` 上时的位置）。 */
  style?: React.CSSProperties
  label: string
  hold?: boolean
  /** 触发块占满一行（像下拉框），浮层和它一样宽。 */
  wide?: boolean
  /** 鼠标从触发器和浮层上整个移开（离开两者合起来的范围）。 */
  onLeave?: () => void
  /** 鼠标从浮层本身移开（浮层是 portal 出去的，不挂在触发器下面）。 */
  onFloatLeave?: () => void
  /** 第一次打开后保留浮层 DOM，关闭只隐藏；用于切换关键路径。 */
  keepMounted?: boolean
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement>(null)
  useDismiss(props.open && props.hold !== true, ref, props.onClose, floatRef)
  // 收起后再挂一会儿放退场动画（同 useFloat：在渲染时就判断，不先卸掉再挂一个新的）。
  const keepMounted = props.keepMounted === true
  const [mounted, setMounted] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [round, setRound] = useState(0)
  const [wasOpen, setWasOpen] = useState(props.open)
  if (wasOpen !== props.open) {
    setWasOpen(props.open)
    if (props.open) setRound((n) => n + 1)
  }
  if (props.open) {
    if (!mounted) setMounted(true)
    if (hidden) setHidden(false)
  }
  /**
   * 指针是不是真的走了：重排、换行、换图都会让指针底下的元素被换掉，
   * 浏览器照样发 pointerleave（relatedTarget 为 null），那时指针其实还在原处。
   * 所以等一帧按坐标看指针底下是谁，还在触发器或浮层里就不算离开。
   */
  const leaveTo = (event: React.PointerEvent, run: (() => void) | undefined): void => {
    if (props.open !== true || event.pointerType !== 'mouse' || run === undefined) return
    const { clientX, clientY } = event
    window.requestAnimationFrame(() => {
      const under = document.elementFromPoint(clientX, clientY)
      if (
        under !== null &&
        (ref.current?.contains(under) === true || floatRef.current?.contains(under) === true)
      ) {
        return
      }
      run()
    })
  }
  const leaving = !props.open && mounted && !hidden
  useEffect(() => {
    if (!leaving) return
    const id = window.setTimeout(() => {
      if (keepMounted) setHidden(true)
      else setMounted(false)
    }, FLOAT_EXIT_MS)
    return () => window.clearTimeout(id)
  }, [leaving, keepMounted])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只在这一层消化浮层内冒上来的 Esc
    <div
      className={cx(css.anchor, props.wide === true && css.anchorWide)}
      ref={ref}
      onPointerLeave={(event) => leaveTo(event, props.onLeave)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !props.open) return
        event.stopPropagation()
        props.onClose()
      }}
    >
      {props.trigger}
      {(props.open || leaving || (keepMounted && mounted)) &&
        place(
          props.layer,
          <div
            ref={floatRef}
            key={keepMounted ? 'resident' : round}
            className={cx(
              css.popover,
              props.align === 'end' && css.popoverEnd,
              props.up === true && css.popoverUp,
              props.wide === true && css.popoverWide,
              props.className,
            )}
            role="dialog"
            aria-label={props.label}
            style={props.style}
            onPointerLeave={(event) => leaveTo(event, props.onFloatLeave)}
            hidden={hidden || undefined}
            aria-hidden={hidden || leaving ? true : undefined}
            data-leaving={hidden || leaving ? true : undefined}
            tabIndex={-1}
          >
            {props.children}
          </div>,
        )}
    </div>
  )
}

/** 浮层挂在哪：给了别的层就 portal 过去（React 的事件照旧冒到触发器这一层，Esc 照样在这里消化）。 */
function place(layer: HTMLElement | null | undefined, float: React.ReactNode): React.ReactNode {
  return layer === undefined || layer === null ? float : createPortal(float, layer)
}
