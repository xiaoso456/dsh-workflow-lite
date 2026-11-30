/**
 * dsh-workflow-lite — 「画布正在换」的 React 绑定。
 *
 * 信号本体在 {@link ./canvasCover.ts}（幕布挂上到揭掉那一段）；靠指针位置做判断的地方
 * （下拉要不要收、点外面算不算点外面）在换图期间都得让开：那会儿指针底下的东西整批换掉，
 * 页面还会短暂接不到点击。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/canvasSwitching
 */

import { useSyncExternalStore } from 'react'
import { canvasSwitching, watchCanvasSwitching } from './canvasCover.ts'

/** 画布还没换好：幕布还盖着。 */
export function useCanvasSwitching(): boolean {
  return useSyncExternalStore(watchCanvasSwitching, canvasSwitching, canvasSwitching)
}
