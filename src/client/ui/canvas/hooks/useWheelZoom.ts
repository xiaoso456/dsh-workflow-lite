/**
 * dsh-workflow-lite — 画布的滚轮缩放：带缓动，按光标位置算目标视口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useWheelZoom
 */

import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { useEffect, useRef } from 'react'
import { holdCanvasMove } from '../../motion/canvasMoving.ts'
import type { FlowEdge, FlowNode } from '../types.ts'

/** 用户开了「减少动态效果」：滚轮缩放直接到位。 */
const REDUCED = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
export const MIN_ZOOM = 0.2
export const MAX_ZOOM = 1.5

/**
 * 把当前缩放写到连线层的 `--wl-zoom`：线的点击判定区按它放大，缩小看全图时线在屏幕上依然够粗、点得中。
 * - 只写到连线层（不写到整个画布外层，避免把继承变量扩散到几千个卡片元素里触发整棵画布样式重算）；
 * - 量化到 0.05 档并夹在 `[0.4, 1.75]`（两端之外 `clamp()` 的结果已经是常量，不必重写样式）；
 * - 值没变就不写。
 */
export function publishZoom(target: Element | null, zoom: number): void {
  if (!(target instanceof HTMLElement || target instanceof SVGElement)) return
  const clamped = Math.min(1.75, Math.max(0.4, zoom))
  const next = String(Math.round(clamped * 20) / 20)
  if (target.style.getPropertyValue('--wl-zoom') === next) return
  target.style.setProperty('--wl-zoom', next)
}

/** 按下到松开之间鼠标挪动不超过这么多像素，仍算一次点击（默认 0：手一抖点击就被画布当成拖动吞掉）。 */
export const CLICK_SLOP = 4

export interface WheelZoomInput {
  wrapRef: React.RefObject<HTMLDivElement | null>
  flow: ReactFlowInstance<FlowNode, FlowEdge>
  /** 滑向的视口再过一道（比如落到整像素）。目标仍按未处理的算，只有交给过渡的那份是处理后的。 */
  settle?: (viewport: Viewport) => Viewport
}

export function useWheelZoom({ wrapRef, flow, settle }: WheelZoomInput): void {
  // 放在 ref 里：调用方每次渲染给的函数不同，监听不必跟着重挂。
  const settleRef = useRef(settle)
  settleRef.current = settle
  // 滚轮缩放换成「带缓动」的：d3 默认是每一格滚轮立刻跳一档，这里按光标位置算出目标视口，用 150ms 的过渡滑过去。
  // 目标记在 `pending` 里（连续滚时从目标接着算，不从还在动的中间值算，免得越滚越偏），停 250ms 就放掉。
  // 触控板捏合（带 ctrl）仍交给 d3，它的增量本来就细；`nowheel` 里的（带滚动条的面板）不管。
  useEffect(() => {
    const wrap = wrapRef.current
    if (wrap === null) return
    let pending: { x: number; y: number; zoom: number } | null = null
    let release = 0
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
      const target = event.target
      if (!(target instanceof Element) || target.closest('.nowheel') !== null) return
      if (!target.closest('.react-flow')) return
      event.preventDefault()
      event.stopPropagation()
      const from = pending ?? flow.getViewport()
      const delta = -event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.002)
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, from.zoom * 2 ** delta))
      if (zoom === from.zoom) return
      const box = wrap.getBoundingClientRect()
      const px = event.clientX - box.left
      const py = event.clientY - box.top
      const k = zoom / from.zoom
      pending = { x: px - (px - from.x) * k, y: py - (py - from.y) * k, zoom }
      // 连续滚轮期间暂留 moving 状态，避免两格滚轮之间的空当里反复触发裁剪与样式重算。
      holdCanvasMove(280)
      void flow.setViewport(settleRef.current?.(pending) ?? pending, {
        duration: REDUCED ? 0 : 150,
      })
      window.clearTimeout(release)
      release = window.setTimeout(() => {
        pending = null
      }, 250)
    }
    wrap.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => {
      window.clearTimeout(release)
      wrap.removeEventListener('wheel', onWheel, { capture: true })
    }
  }, [flow])
}
