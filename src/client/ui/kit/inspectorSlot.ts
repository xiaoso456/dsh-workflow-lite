/**
 * dsh-workflow-lite — 右栏属性面板常驻槽位的开关状态。
 *
 * 槽位本身在 `ui/chrome`（要装功能目录里的面板），但动效层和各个面板都要读它开没开：
 * 这份上下文放在基础层，槽位写入、谁都能读，动效层不必反过来依赖 chrome。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/inspectorSlot
 */

import { createContext, useContext } from 'react'

export interface InspectorSlotState {
  /** 是否在常驻槽位里运行（为真时由槽位管开关动画，不再走影子插拔）。 */
  resident: boolean
  /** 面板此刻是否处于打开可见状态。 */
  open: boolean
}

/** 没有槽位包着时的样子：面板照旧自己开自己关。 */
export const DEFAULT_INSPECTOR_SLOT: InspectorSlotState = { resident: false, open: true }

/** 常驻槽位把自己的开关状态写进来。 */
export const InspectorSlotContext = createContext<InspectorSlotState>(DEFAULT_INSPECTOR_SLOT)

/** 当前属性面板是否处于打开状态（常驻槽位收起时为 `false`，用于控制 `data-testid="wl-inspector"` 等）。 */
export function useInspectorActive(): boolean {
  return useContext(InspectorSlotContext).open
}

/** 当前属性面板是否由常驻槽位托管。 */
export function useInspectorResident(): boolean {
  return useContext(InspectorSlotContext).resident
}
