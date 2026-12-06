/**
 * dsh-workflow-lite — 画布右侧属性面板的常驻槽位。
 *
 * 宿主页面有条 `:has()` 规则，视图里每次插拔一整棵右栏 DOM 都要整页重算样式（100–250ms）。
 * 面板首次打开后保留在常驻槽位里：
 * - 收起时只走合成器位移 + 透明度退场，退完标 `data-hidden="true"`（`content-visibility: hidden`），不摘 DOM；
 * - 再次点选卡片时直接显示并滑入，零 DOM 插入；
 * - 内部通过 {@link useInspectorActive} 与 {@link useInspectorResident} 协同：收起期间去掉 `wl-inspector` 标识、
 *   释放焦点；切换步骤时原地换内容并用 CSS 过渡，不再克隆并插拔整棵影子面板。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/InspectorSlot
 */

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { cx } from '../kit/cx.ts'
import { REDUCED } from '../motion/shared.ts'
import css from './frame.module.css'

/** 收起过渡时长（与 `frame.module.css` 的 `.inspectorClosed` 200ms 一致，留 20ms 余量再标 `data-hidden`）。 */
const CLOSE_HIDE_MS = 220

export interface InspectorSlotState {
  /** 是否在常驻槽位里运行（为真时由槽位管开关动画，不再走影子插拔）。 */
  resident: boolean
  /** 面板此刻是否处于打开可见状态。 */
  open: boolean
}

const DEFAULT_STATE: InspectorSlotState = { resident: false, open: true }

const InspectorSlotContext = createContext<InspectorSlotState>(DEFAULT_STATE)

/** 当前属性面板是否处于打开状态（常驻槽位收起时为 `false`，用于控制 `data-testid="wl-inspector"` 等）。 */
export function useInspectorActive(): boolean {
  return useContext(InspectorSlotContext).open
}

/** 当前属性面板是否由常驻槽位托管。 */
export function useInspectorResident(): boolean {
  return useContext(InspectorSlotContext).resident
}

export interface InspectorSlotProps {
  open: boolean
  children?: React.ReactNode
}

export function InspectorSlot({ open, children }: InspectorSlotProps): React.JSX.Element {
  const slotRef = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(!open)

  useEffect(() => {
    if (open) {
      setHidden(false)
      return
    }
    // 收起时若焦点留在隐藏面板的输入框里，立刻失焦以免吃掉画布快捷键。
    const active = document.activeElement
    if (active instanceof HTMLElement && slotRef.current?.contains(active)) {
      active.blur()
    }
    if (REDUCED?.matches === true) {
      setHidden(true)
      return
    }
    const timer = window.setTimeout(() => setHidden(true), CLOSE_HIDE_MS)
    return () => window.clearTimeout(timer)
  }, [open])

  const isHidden = !open && hidden
  return (
    <div
      ref={slotRef}
      className={cx(
        css.inspector,
        css.inspectorResident,
        open ? css.inspectorOpen : css.inspectorClosed,
      )}
      data-hidden={isHidden ? 'true' : undefined}
      aria-hidden={!open || undefined}
    >
      <InspectorSlotContext.Provider value={{ resident: true, open }}>
        {children}
      </InspectorSlotContext.Provider>
    </div>
  )
}
