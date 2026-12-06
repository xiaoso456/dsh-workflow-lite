/**
 * dsh-workflow-lite — 画布在动（平移、缩放）时给视图根挂上 `data-panning`：期间禁用的控件不接鼠标。
 *
 * Chrome 不把鼠标事件（mousedown / mouseup）发给禁用的表单控件，也不往上冒；画布的平移等 window 上的
 * mouseup 收尾，拖着画布在禁用的按钮上松手（比如顶栏「已保存」），平移就一直跟着鼠标走。
 * 这段时间让禁用的控件不接鼠标，松手就落到它下面的元素上，mouseup 照常冒到 window。平时照常接（悬停提示还要用）。
 * 只改根上的一个属性，不重渲染。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/usePanThrough
 */

import { type RefObject, useEffect } from 'react'
import { isPointerPanning, onPointerPanningChange } from '../../motion/canvasMoving.ts'

export function usePanThrough(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const sync = (): void => {
      rootRef.current?.toggleAttribute('data-panning', isPointerPanning())
    }
    sync()
    return onPointerPanningChange(sync)
  }, [rootRef])
}
