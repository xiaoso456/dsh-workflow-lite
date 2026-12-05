/**
 * dsh-workflow-lite — 触发器 + 浮层，以及"点外面就关"的监听。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/Popover
 */

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Point } from '../../../shared/types.ts'
import { pointerMoved } from '../../model/popoverLeave.ts'
import { cx } from './cx.ts'
import css from './popover.module.css'
import { FLOAT_EXIT_MS } from './useFloat.tsx'

/**
 * 这个点在不在这些框里：按元素矩形算，不看命中测试的结果。
 * 命中测试会被整页过渡（页面被拍成快照，点哪儿都落到 `<html>`）、遮罩、`inert` 改掉，矩形不会。
 *
 * **只在命中测试不可信时才用**（见 {@link within}）：量一次矩形要逼整页重排，大图上一次就是几十到几百毫秒，
 * 而这个判断在每一次按下指针时都要跑一遍。
 */
function inside(
  one: RefObject<HTMLElement | null> | null | undefined,
  two: RefObject<HTMLElement | null> | null | undefined,
  x: number,
  y: number,
): boolean {
  for (const box of [one, two]) {
    const element = box?.current
    if (element === null || element === undefined) continue
    const rect = element.getBoundingClientRect()
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true
  }
  return false
}

/**
 * 指到的东西在不在这些框里：顺着祖先链找，不量尺寸。
 * 正常的一下按键走这条，不逼重排。
 */
function within(
  target: EventTarget | null,
  one: RefObject<HTMLElement | null>,
  two?: RefObject<HTMLElement | null>,
): boolean {
  if (!(target instanceof Node)) return false
  for (const box of [one, two]) {
    const element = box?.current
    if (element?.contains(target) === true) return true
  }
  return false
}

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
  /** 现在还不该收（正换图、浮层自己会重挂）：这一下先不算。 */
  ignore?: () => boolean,
): void {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (ref.current === null) return
      // 一般情况顺祖先链就判完了，一次矩形都不用量。
      if (within(event.target, ref, also)) return
      /*
       * 落在 `<html>` / `<body>` 上：换图那一下整页被拍成快照，点哪儿都落到这里，命中测试不可信——
       * 这时才退回按坐标量（只有这一种情况会量，不在每次按下时都量）。
       */
      const covered = event.target === document.documentElement || event.target === document.body
      if (covered && inside(ref, also, event.clientX, event.clientY)) return
      if (ignore?.() === true) return
      close.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, ref, also, ignore])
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
  /** 鼠标进入或移过浮层本身。 */
  onFloatEnter?: () => void
  /** 鼠标从浮层本身移开（浮层是 portal 出去的，不挂在触发器下面）。 */
  onFloatLeave?: () => void
  /**
   * 这会儿先别理会指针：画布正在换（见 motion/canvasSession.tsx），指针底下的东西被整批换掉、
   * 页面短暂接不到点击，按指针位置做的判断都不算数。冻结时先记下「指针已经出去」，
   * 解开时还在外面才收；中途回来就算了。
   */
  frozen?: boolean
  /** 第一次打开后保留浮层 DOM，关闭只隐藏；用于切换关键路径。 */
  keepMounted?: boolean
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement>(null)
  // 冻结、保持、打开态与离开回调都用最新的 ref，避免旧闭包在解冻或下一帧里读错状态。
  const frozen = useRef(props.frozen === true)
  frozen.current = props.frozen === true
  const holdRef = useRef(props.hold === true)
  holdRef.current = props.hold === true
  const openRef = useRef(props.open)
  openRef.current = props.open
  const onLeaveRef = useRef(props.onLeave)
  onLeaveRef.current = props.onLeave
  const onFloatLeaveRef = useRef(props.onFloatLeave)
  onFloatLeaveRef.current = props.onFloatLeave
  const onFloatEnterRef = useRef(props.onFloatEnter)
  onFloatEnterRef.current = props.onFloatEnter
  const frozenNow = useCallback(() => frozen.current, [])
  useDismiss(props.open && props.hold !== true, ref, props.onClose, floatRef, frozenNow)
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
  const underPointer = useCallback(
    (x: number, y: number): boolean => inside(ref, floatRef, x, y),
    [],
  )
  /** 指针还在触发器或浮层里时的最后坐标：用于区分「人移走了」和「列表在原处缩走」。 */
  const lastPoint = useRef<Point | null>(null)
  /** 挂着「指针已经出去、等换图完再收」的那一次。 */
  const pending = useRef<{
    point: Point
    run: () => void
    track: (event: PointerEvent) => void
  } | null>(null)
  const leaveFrame = useRef(0)
  const cancelLeave = useCallback((): void => {
    window.cancelAnimationFrame(leaveFrame.current)
    leaveFrame.current = 0
  }, [])
  const stopPending = useCallback((): void => {
    const one = pending.current
    if (one === null) return
    pending.current = null
    document.removeEventListener('pointermove', one.track)
  }, [])
  useEffect(() => {
    return () => {
      cancelLeave()
      stopPending()
    }
  }, [cancelLeave, stopPending])
  // 响应式推进或取消待决的移出关闭：不轮询，不依赖旧闭包，关闭后立刻清掉。
  useEffect(() => {
    if (!props.open) {
      cancelLeave()
      lastPoint.current = null
      stopPending()
      return
    }
    if (props.frozen === true) return
    const one = pending.current
    if (one === null) return
    stopPending()
    if (holdRef.current || underPointer(one.point.x, one.point.y)) return
    one.run()
  }, [props.open, props.frozen, cancelLeave, stopPending, underPointer])
  const recordPoint = (event: React.PointerEvent): boolean => {
    if (props.open !== true || event.pointerType !== 'mouse') return false
    lastPoint.current = { x: event.clientX, y: event.clientY }
    return true
  }
  const enterTo = (event: React.PointerEvent, extra?: () => void): void => {
    if (!recordPoint(event)) return
    cancelLeave()
    stopPending()
    extra?.()
  }
  /**
   * 指针出去了：该收就收；正换图之类的先记下，等 `frozen` 解开时在 effect 里复核。
   */
  const settle = (x: number, y: number, run: () => void): void => {
    if (!openRef.current || holdRef.current) return
    if (!frozenNow()) {
      run()
      return
    }
    stopPending()
    const one = {
      point: { x, y },
      run,
      track: (event: PointerEvent): void => {
        one.point.x = event.clientX
        one.point.y = event.clientY
      },
    }
    pending.current = one
    document.addEventListener('pointermove', one.track, { passive: true })
  }
  const getLeaveHandler = (source: 'anchor' | 'float'): (() => void) | undefined =>
    source === 'anchor' ? onLeaveRef.current : onFloatLeaveRef.current
  const leaveTo = (event: React.PointerEvent, source: 'anchor' | 'float'): void => {
    if (
      props.open !== true ||
      props.hold === true ||
      event.pointerType !== 'mouse' ||
      getLeaveHandler(source) === undefined
    ) {
      return
    }
    const point = { x: event.clientX, y: event.clientY }
    if (!pointerMoved(lastPoint.current, point)) return
    cancelLeave()
    leaveFrame.current = window.requestAnimationFrame(() => {
      leaveFrame.current = 0
      if (!openRef.current || holdRef.current || underPointer(point.x, point.y)) return
      settle(point.x, point.y, () => getLeaveHandler(source)?.())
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
      onPointerEnter={(event) => enterTo(event)}
      onPointerMove={recordPoint}
      onPointerDown={recordPoint}
      onPointerLeave={(event) => leaveTo(event, 'anchor')}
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
            onPointerEnter={(event) => enterTo(event, onFloatEnterRef.current)}
            onPointerMove={(event) => {
              if (recordPoint(event)) onFloatEnterRef.current?.()
            }}
            onPointerDown={recordPoint}
            onPointerLeave={(event) => leaveTo(event, 'float')}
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
