/**
 * dsh-workflow-lite — 大图只挂视口附近的卡片和线（判断全在 `model/cull.ts`）。
 *
 * - {@link useCullRegion}：订视口，按 `decide` 换区域。视口每动一下只做几次加减比较、不重渲染画布；
 *   要换区域时才更新一次状态。判成「停下来再换」的排进 `whenStill`，插拔落在视口停下的那一刻。
 * - {@link useMounted}：按区域从文档里挑出要交给 React Flow 的卡片与连线 id 集合；挑出来的没变就交回上一份，
 *   让上层只为挂着的卡片和线构造视图对象。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useCulling
 */

import { useReactFlowStoreApi } from '@xyflow/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { idKey } from '../../../../shared/model.ts'
import type { Point, Viewport, WorkflowDocument } from '../../../../shared/types.ts'
import type { SizeTable } from '../../../model/canvasGeometry.ts'
import {
  CULL_MIN_NODES,
  covers,
  decide,
  type Mounted,
  mountedIn,
  regionFor,
  sameMounted,
  type Viewbox,
  viewOf,
} from '../../../model/cull.ts'
import type { Selection } from '../../../model/editor.ts'
import { isCanvasMoving, isProgrammaticFlight, whenStill } from '../../motion/canvasMoving.ts'
import type { CanvasRoutes } from '../flow/buildRoutes.ts'

/** 一块什么都碰不到的区域。 */
const NOWHERE: Viewbox = { x: 0, y: 0, w: 0, h: 0, zoom: 1 }

/**
 * 判成 `'later'`（视野仍完全落在当前裁剪区域内、不会露空白）时，视口停稳后再稍等这么久才重新定区：
 * 点卡触发 `revealNode` 280ms 停稳那一刻，右侧属性面板的 460ms 弹簧入场还在收尾；
 * 延后 220ms 让两段动画都跑完再静默换区，若期间又继续点卡或平移则直接取消，不白插拔。
 */
const LATER_SETTLE_MS = 220

export interface InitialCullView {
  viewport: Viewport
  size: { width: number; height: number }
}

/** 当前要挂的区域；`enabled` 为假（小图）时是 `null`。 */
export function useCullRegion(
  enabled: boolean,
  initialView?: InitialCullView | null,
  loadKey?: string,
): Viewbox | null {
  const { viewportStore } = useReactFlowStoreApi()
  const targetRegion =
    enabled && initialView != null && initialView.size.width > 0 && initialView.size.height > 0
      ? regionFor(
          viewOf(
            [initialView.viewport.x, initialView.viewport.y, initialView.viewport.zoom],
            initialView.size.width,
            initialView.size.height,
          ),
        )
      : null
  const [regionState, setRegionState] = useState<{
    loadKey: string | undefined
    box: Viewbox | null
  }>(() => ({ loadKey, box: targetRegion }))
  /**
   * 换了文档（`loadKey` 变了）但还没把新视口写进 `viewportStore` 的那一帧：
   * 直接用新文档算好的 `targetRegion`，别沿用上一张图的旧区域把错误区域的卡片先挂上一轮再拆掉。
   */
  const effectiveRegion = enabled
    ? regionState.loadKey === loadKey
      ? (regionState.box ?? targetRegion)
      : targetRegion
    : null
  const regionRef = useRef<Viewbox | null>(effectiveRegion)
  useEffect(() => {
    if (!enabled) {
      regionRef.current = null
      setRegionState((prev) =>
        prev.loadKey === loadKey && prev.box === null ? prev : { loadKey, box: null },
      )
      return
    }
    if (targetRegion !== null) {
      regionRef.current = targetRegion
      setRegionState((prev) =>
        prev.loadKey === loadKey && prev.box === targetRegion
          ? prev
          : { loadKey, box: targetRegion },
      )
    }
    let alive = true
    let waitingFlight = false
    let waitingLater = false
    let laterTimer: ReturnType<typeof setTimeout> | undefined
    const clearLater = (): void => {
      if (laterTimer !== undefined) {
        clearTimeout(laterTimer)
        laterTimer = undefined
      }
    }
    const current = (): Viewbox | null => {
      const { transform, width, height } = viewportStore.getState()
      return width === 0 || height === 0 ? null : viewOf(transform, width, height)
    }
    const apply = (view: Viewbox): void => {
      clearLater()
      const next = regionFor(view)
      regionRef.current = next
      setRegionState({ loadKey, box: next })
    }
    const scheduleLater = (): void => {
      clearLater()
      laterTimer = setTimeout(() => {
        laterTimer = undefined
        if (!alive || isCanvasMoving()) return
        const settled = current()
        if (settled !== null && decide(settled, regionRef.current) !== 'keep') apply(settled)
      }, LATER_SETTLE_MS)
    }
    const check = (): void => {
      clearLater()
      const view = current()
      if (view === null) return
      const decision = decide(view, regionRef.current)
      if (decision === 'now') {
        if (isProgrammaticFlight()) {
          // 程序平移 / 跨图飞行途中不中途挂载过客区域：落地后若已露边立刻换区，仍全覆盖则等入场收尾再换。
          if (!waitingFlight) {
            waitingFlight = true
            whenStill(() => {
              waitingFlight = false
              if (!alive) return
              const settled = current()
              if (settled === null || decide(settled, regionRef.current) === 'keep') return
              if (covers(settled, regionRef.current)) scheduleLater()
              else apply(settled)
            })
          }
          return
        }
        apply(view)
      } else if (decision === 'later' && !waitingLater) {
        waitingLater = true
        whenStill(() => {
          waitingLater = false
          if (!alive) return
          scheduleLater()
        })
      }
    }
    // 刚换图且已经给了目标区域：等 useViewportRestore 把新视口写进 viewportStore 后再跟着订阅走，
    // 避免在这个 effect 里读到上一张图尚未替换的 transform 把 targetRegion 盖回旧区域。
    if (targetRegion === null) check()
    const unsubscribe = viewportStore.subscribe(check)
    return () => {
      alive = false
      clearLater()
      unsubscribe()
    }
  }, [enabled, viewportStore, loadKey])
  return effectiveRegion
}

export interface MountedInput {
  /** 按它挑：只在结构、位置、尺寸变了时换（`Canvas` 的 `routeDoc`），打字不重挑。 */
  doc: WorkflowDocument
  /** 当前文档基线标识：换图时同步切到新图的目标裁剪区域。 */
  loadKey: string
  sizes: SizeTable
  /** 卡片尺寸量出来 / 变了就加一（`Canvas` 的 `sized`）。 */
  sized: number
  routes: CanvasRoutes
  selection: Selection
  dragging: Record<string, Point>
  /** 正在拖的线从哪张卡拖出来。 */
  dragFrom: string | null
  /** 首帧 / 换图时已知的视口与容器大小：避免先按旧视口挂一批卡片再立刻换掉。 */
  initialView?: InitialCullView | null | undefined
}

/** 要交给 React Flow 的卡片和连线 id 集合：小图回 `null`（全挂）；大图只回视口附近的、钉住的。 */
export function useMounted(input: MountedInput): Mounted | null {
  const { doc, loadKey, sizes, sized, routes, selection, dragging, dragFrom, initialView } = input
  const enabled = doc.nodes.length >= CULL_MIN_NODES
  // 大图还不知道视口（画布刚挂上、还没量出大小）时只挂钉住的：别先把整张图挂上再拔掉。
  const region = useCullRegion(enabled, initialView, loadKey) ?? (enabled ? NOWHERE : null)
  // 钉住的卡片按 id 串成一个键：拖动中坐标每帧都变，挂哪些不跟着重挑。
  const pinKey = [
    selection?.kind ?? '',
    selection?.id ?? '',
    dragFrom ?? '',
    ...Object.keys(dragging),
  ].join('\n')
  // 线的走法只在重挑时读一次（不进依赖：拖动中每帧都变）。
  const routesRef = useRef(routes)
  routesRef.current = routes
  const lastRef = useRef<Mounted | null>(null)
  return useMemo((): Mounted | null => {
    if (region === null) return null
    const [kind, id, from, ...moving] = pinKey.split('\n')
    const pinnedNodes = new Set(moving.map(idKey))
    if (kind === 'node' && id !== undefined) pinnedNodes.add(idKey(id))
    if (from !== undefined && from !== '') pinnedNodes.add(idKey(from))
    const next = mountedIn({
      doc,
      sizes,
      region,
      pinnedNodes,
      pinnedEdges: new Set(kind === 'edge' && id !== undefined ? [id] : []),
      pathOf: (edgeId) => {
        const lane = routesRef.current.lanes.get(edgeId)
        const bend = routesRef.current.bends.get(edgeId)
        return { lane, bend }
      },
    })
    const last = lastRef.current
    if (last !== null && sameMounted(last, next)) return last
    lastRef.current = next
    return next
    // sized：尺寸表是同一个 Map，量出新尺寸时靠它重挑。
  }, [doc, region, pinKey, sizes, sized])
}
