/**
 * dsh-workflow-lite — 画布几何：卡片尺寸表、看全图。
 *
 * 尺寸表跟着 `ReactFlowProvider` 走（一个画布一份）：画布记下 React Flow 量出来的尺寸，
 * 同一画布外面的视图（整理排版、看全图）也从这里读，不问 React Flow 的内部节点——
 * 画布只挂视口附近的卡片时（见 `useCulling`），React Flow 那里不是全图。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useCanvasGeometry
 */

import { getViewportForBounds, useReactFlow, useReactFlowStoreApi } from '@xyflow/react'
import { useCallback, useMemo } from 'react'
import type { Viewport, WorkflowDocument } from '../../../../shared/types.ts'
import { PAN_TRANSITION } from '../../../app/reveal.ts'
import { recallViewport } from '../../../app/viewport.ts'
import { boundsOf, type Size, type SizeTable } from '../../../model/canvasGeometry.ts'
import { expectCanvasMove } from '../../motion/canvasMoving.ts'

/** 一块画布的卡片尺寸表，和它是给哪份文档量的。 */
interface Table {
  map: Map<string, Size>
  owner: string | null
}

/** 各画布的卡片尺寸表，按 store 的 `getState` 认。 */
const tables = new WeakMap<object, Table>()

/**
 * `useStoreApi()` 拿到的 store 的尺寸表。`useStoreApi()` 每处调用各包一层新对象，
 * 只有里面的 `getState` 才是同一画布共用的，所以按它认：画布、整理排版、看全图读写的是同一张表。
 *
 * 给了 `owner`（画布的 `loadKey`）且和上次不同就先清空：模板和实例共用一个画布，
 * 不同工作流的卡片 id 也会重名，别人量的尺寸不能拿来排版、看全图。
 */
export function sizeTableOf(store: { getState: object }, owner?: string): Map<string, Size> {
  let table = tables.get(store.getState)
  if (table === undefined) {
    table = { map: new Map(), owner: owner ?? null }
    tables.set(store.getState, table)
  } else if (owner !== undefined && owner !== table.owner) {
    table.map.clear()
    table.owner = owner
  }
  return table.map
}

/**
 * 这块画布的卡片尺寸表。画布自己传 `owner`（它的 `loadKey`），在 React Flow 报上尺寸时写进去；
 * 画布外面（整理排版、看全图）不传，只读。
 */
export function useCardSizes(owner?: string): Map<string, Size> {
  return sizeTableOf(useReactFlowStoreApi().nodesStore, owner)
}

/** 看全图时四边留的空（像素）。 */
export interface FitPadding {
  top: number
  right: number
  bottom: number
  left: number
}

export interface FitOptions {
  padding: FitPadding
  /** 不给就按画布的缩放范围。 */
  minZoom?: number
  maxZoom?: number
  duration?: number
}

/** 看全图的标准留空：上让出顶栏、下让出缩放条，左右让出两侧浮层。 */
export function fitPadding(insets: { left: number; right: number }): FitPadding {
  return { top: 84, bottom: 64, left: insets.left + 28, right: insets.right + 28 }
}

/** 自动看全图（打开新图、整理排版后）不放大过 100%，也不缩到读不了字。 */
export const AUTO_FIT = { minZoom: 0.55, maxZoom: 1 } as const

export interface TargetViewportInput {
  doc: WorkflowDocument
  sizes: SizeTable
  viewKey: string | undefined
  insets: { left: number; right: number }
  containerSize: { width: number; height: number } | null | undefined
  explicitViewport?: Viewport | null | undefined
}

export interface TargetViewport {
  viewport: Viewport
  /** 是否已经按精确视口或精确卡片尺寸算好（`true` 时写入视口即可直接就绪，不必再等量完重算看全图）。 */
  exact: boolean
}

/**
 * 同步算出某份文档打开或切换进来时应该落到的首帧视口：
 * - 显式传入的视口（如从展示切回编辑）、浏览器记下的上次视口、或文档里存的视口直接采用（`exact: true`）；
 * - 默认视口 `(0, 0, 1)` 且已知画布容器大小时，按文档坐标与尺寸表先算一次看全图视口，
 *   让首帧裁剪直接挂到目标区域，避免换图时先按旧视口挂一批错误卡片再整批拔掉重挂。
 */
export function resolveTargetViewport(input: TargetViewportInput): TargetViewport | null {
  const { doc, sizes, viewKey, insets, containerSize, explicitViewport } = input
  const explicit = explicitViewport ?? null
  const saved = explicit ?? (viewKey === undefined ? null : recallViewport(viewKey)) ?? doc.viewport
  const untouched = explicit === null && saved.x === 0 && saved.y === 0 && saved.zoom === 1
  if (!untouched) return { viewport: saved, exact: true }
  if (doc.nodes.length === 0 || containerSize == null) return null
  const { width, height } = containerSize
  if (width === 0 || height === 0) return null
  const bounds = boundsOf(doc.nodes, sizes)
  if (bounds === null) return null
  const pad = fitPadding(insets)
  const viewport = getViewportForBounds(
    { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h },
    width,
    height,
    AUTO_FIT.minZoom,
    AUTO_FIT.maxZoom,
    {
      top: `${pad.top}px`,
      right: `${pad.right}px`,
      bottom: `${pad.bottom}px`,
      left: `${pad.left}px`,
    },
  )
  const exact = doc.nodes.every((node) => sizes.has(node.id))
  return { viewport, exact }
}

export interface CanvasGeometry {
  sizes: SizeTable
  /** 量出来的尺寸（整理排版用）；没量过是 `undefined`。 */
  sizeOf(id: string): Size | undefined
  /** 这张画布的 store（看挂着的卡片、画布尺寸）。 */
  store: ReturnType<typeof useReactFlowStoreApi>
  /**
   * 把整张图摆进画布：按文档里的坐标和尺寸表算，和挂着哪些卡片无关。
   * 摆成了返回「视口真的写进去了」的 promise；画布没量出尺寸、或图里一张卡都没有时返回 `null`。
   */
  fitDoc(doc: WorkflowDocument, options: FitOptions): Promise<void> | null
}

export function useCanvasGeometry(): CanvasGeometry {
  const store = useReactFlowStoreApi()
  const flow = useReactFlow()
  const sizes = useCardSizes()
  const sizeOf = useCallback((id: string): Size | undefined => sizes.get(id), [sizes])
  const fitDoc = useCallback(
    (doc: WorkflowDocument, options: FitOptions): Promise<void> | null => {
      const { width, height } = store.viewportStore.getState()
      const { minZoom, maxZoom } = store.optionsStore.getState()
      const bounds = boundsOf(doc.nodes, sizes)
      if (bounds === null || width === 0 || height === 0) return null
      const { top, right, bottom, left } = options.padding
      const viewport = getViewportForBounds(
        { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h },
        width,
        height,
        options.minZoom ?? minZoom,
        options.maxZoom ?? maxZoom,
        { top: `${top}px`, right: `${right}px`, bottom: `${bottom}px`, left: `${left}px` },
      )
      // 摆成了要等视口真的写进画布：调用方（露不露面）按它决定。
      const duration = options.duration ?? 0
      if (duration > 0) expectCanvasMove(1000, { flight: true })
      return flow
        .setViewport(viewport, duration > 0 ? { duration, ...PAN_TRANSITION } : undefined)
        .then(() => undefined)
    },
    [store, flow, sizes],
  )
  return useMemo(() => ({ sizes, sizeOf, fitDoc, store }), [sizes, sizeOf, fitDoc, store])
}
