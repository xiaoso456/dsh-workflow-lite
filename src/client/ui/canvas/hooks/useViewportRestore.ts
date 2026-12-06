/**
 * dsh-workflow-lite — 画布的视口：换基线时恢复上次的视角；是默认视角（新图）就看全图。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useViewportRestore
 */

import type { ReactFlowInstance } from '@xyflow/react'
import { useEffect, useRef, useState } from 'react'
import type { Viewport, WorkflowDocument } from '../../../../shared/types.ts'
import { recallViewport } from '../../../app/viewport.ts'
import type { CanvasProps } from '../Canvas.tsx'
import type { FlowEdge, FlowNode } from '../types.ts'
import { AUTO_FIT, fitPadding, useCanvasGeometry } from './useCanvasGeometry.ts'

/** 等卡片量尺寸最多等多久（量一遍两百多毫秒，留够余量）。 */
const PLACE_MAX_MS = 1500
export interface ViewportRestoreInput {
  flow: ReactFlowInstance<FlowNode, FlowEdge>
  docRef: React.MutableRefObject<WorkflowDocument>
  props: Pick<CanvasProps, 'insets' | 'onSettled' | 'loadKey'>
  viewKey: string | undefined
  initialViewport?: Viewport | null | undefined
  initialAppliedKey?: string | null | undefined
  /** 换图前已按标称尺寸预估好的目标视口：先同步写进画布，让裁剪与首帧直接落在目标区域。 */
  precomputedViewport?: Viewport | null | undefined
}

export function useViewportRestore({
  flow,
  docRef,
  props,
  viewKey,
  initialViewport,
  initialAppliedKey,
  precomputedViewport,
}: ViewportRestoreInput): boolean {
  const { fitDoc, sizes, store } = useCanvasGeometry()
  /** 这一份图摆好了没有。画布按它决定露不露面（见 canvas.module.css 的 `[data-view='pending']`）。 */
  const owner = props.loadKey ?? ''
  const [placedOn, setPlacedOn] = useState<string | null>(null)
  const insets = useRef(props.insets)
  insets.current = props.insets
  const settled = useRef(props.onSettled)
  settled.current = props.onSettled
  const initialViewportRef = useRef(initialViewport)
  const initialAppliedRef = useRef(initialAppliedKey)
  const precomputedRef = useRef(precomputedViewport)
  precomputedRef.current = precomputedViewport
  const mountOwner = useRef(owner)
  const appliedOnce = useRef(false)
  /**
   * 已经摆好的那一份（图 + 视口记忆的名字）。挂上后 `flow`、`fitDoc` 会换一次引用，效果再跑一遍：
   * 同一份图摆好了就不再摆——再摆会拿记住的视口盖掉刚给的首帧视口（从展示切回编辑并定位时就是那样）。
   */
  const placedKey = useRef<string | null>(null)

  useEffect(() => {
    const key = `${owner}
${viewKey ?? ''}`
    if (placedKey.current === key) return
    const isMountOwner = !appliedOnce.current && mountOwner.current === owner
    appliedOnce.current = true
    const explicitInitial = isMountOwner ? (initialViewportRef.current ?? null) : null
    const saved =
      explicitInitial ??
      (viewKey === undefined ? null : recallViewport(viewKey)) ??
      docRef.current.viewport
    const untouched = explicitInitial === null && saved.x === 0 && saved.y === 0 && saved.zoom === 1
    let live = true
    /** 这一份图真的就绪了：视口写进去了、卡片量完了、连线也画出来了。这时才让画布露面、才撤幕布。 */
    const ready = (): void => {
      if (!live) return
      placedKey.current = key
      setPlacedOn(owner)
      settled.current?.()
    }
    // 挂载时 `<ReactFlow defaultViewport>` 已经把准确视口写进 ZoomPane：直接就绪。
    if (isMountOwner && initialAppliedRef.current === owner) {
      ready()
      return () => {
        live = false
      }
    }
    const nextFrame = (): Promise<void> =>
      new Promise((resolve) => {
        requestAnimationFrame(() => resolve())
      })
    if (!untouched) {
      void flow.setViewport(saved).then(() => {
        if (live) ready()
      })
      return () => {
        live = false
      }
    }
    if (docRef.current.nodes.length === 0) {
      ready()
      return () => {
        live = false
      }
    }
    // 换图（非首次挂载）且已有按标称尺寸预估的目标视口：先当场写入，让视口与首帧裁剪立即对齐，不再多挂一轮旧区域卡片。
    if (!isMountOwner && precomputedRef.current != null) {
      void flow.setViewport(precomputedRef.current)
    }
    // 等卡片量完尺寸再看全图：按名义尺寸算出来的框偏小，会摆成 100% 再跳到该有的缩放。
    void (async () => {
      const deadline = performance.now() + PLACE_MAX_MS
      while (live && performance.now() < deadline) {
        await nextFrame()
        if (!live) return
        // 只等这一刻真挂着的卡片：大图只挂视口附近的那几张，没挂的永远量不到。
        if (store.nodesStore.getState().nodes.some((node) => !sizes.has(node.id))) continue
        const applied = fitDoc(docRef.current, { ...AUTO_FIT, padding: fitPadding(insets.current) })
        if (applied === null) continue
        await applied
        if (!live) return
        const currentNodes = store.nodesStore.getState().nodes
        if (
          currentNodes.length >= docRef.current.nodes.length &&
          currentNodes.every((node) => sizes.has(node.id))
        ) {
          break
        }
        // 大图裁剪：视口刚写进去，等一帧让新进入视野的卡片挂上后再量。
        await nextFrame()
        if (!live) return
        if (store.nodesStore.getState().nodes.every((node) => sizes.has(node.id))) break
      }
      // 量完到连线画出来还差一帧（React Flow 要按量出来的连接点走线）：藏着多画一帧，露面时才是完整的。
      await nextFrame()
      ready()
    })()
    return () => {
      live = false
    }
  }, [props.loadKey, viewKey, flow, fitDoc, sizes, store, owner, docRef])
  return placedOn === owner
}
