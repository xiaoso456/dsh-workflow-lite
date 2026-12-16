/**
 * dsh-workflow-lite — 单张工作流视图的画布切换协调器。
 *
 * 把原本分散在多个模块级全局变量里的「换图盖层」「正在切换信号」「缩放条读数锁定」收进同一个
 * 按视图实例隔离的 {@link CanvasSession}：
 * - 多会话 / 分栏并排时互不干扰；
 * - 视图或画布卸载时自动摘除遗留盖层、清理订阅；
 * - 对 `useSyncExternalStore` 严格保持快照引用稳定，未变化时不重复通知。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/canvasSession
 */

import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import { cancelCoversIn, coverCanvas, uncoverCanvas } from './canvasCover.ts'

export interface CanvasZoomControl {
  zoomIn(): void
  zoomOut(): void
}

export interface ZoomReadout {
  /** 这一刻有没有摆好且未锁定的画布（`false` 时缩放条先保留上一份读数，避免闪 100%）。 */
  readonly settled: boolean
  /** 最后一次摆好或交互后记下的缩放值；尚未落定过为 `null`。 */
  readonly zoom: number | null
}

const SETTLED_READOUT: ZoomReadout = Object.freeze({ settled: true, zoom: null })

/**
 * 单个 `WorkflowView` 独占的画布切换与缩放读数状态机。
 */
export class CanvasSession {
  private readonly activeCovers = new Set<Element>()
  private readonly trackedRoots = new Set<Element>()
  private readonly switchingListeners = new Set<() => void>()

  private readonly canvases = new Map<symbol, boolean>()
  private zoomLocked = false
  private lastZoom: number | null = null
  private readout: ZoomReadout = { settled: false, zoom: null }
  private readonly zoomListeners = new Set<() => void>()

  private readonly zoomControls = new Map<symbol, CanvasZoomControl>()
  private primaryCanvas: symbol | null = null
  private liveZoom: number | null = null
  private readonly liveZoomListeners = new Set<() => void>()

  private readonly coverObserver = {
    onCovered: (node: Element): void => {
      const was = this.activeCovers.size > 0
      this.activeCovers.add(node)
      if (!was) this.notifySwitching()
    },
    onSettled: (node: Element): void => {
      if (!this.activeCovers.delete(node)) return
      if (this.activeCovers.size === 0) this.notifySwitching()
    },
  }

  isSwitching(): boolean {
    return this.activeCovers.size > 0
  }

  subscribeSwitching = (listener: () => void): (() => void) => {
    this.switchingListeners.add(listener)
    return () => {
      this.switchingListeners.delete(listener)
    }
  }

  cover(root: HTMLElement | null): void {
    if (root !== null) this.trackedRoots.add(root)
    coverCanvas(root, this.coverObserver)
  }

  uncover(root: Element | null | undefined): void {
    uncoverCanvas(root)
  }

  cancelCoversIn(root: Element | null | undefined): void {
    if (root === null || root === undefined) return
    this.trackedRoots.delete(root)
    cancelCoversIn(root)
  }

  mountCanvas(id: symbol): void {
    this.canvases.set(id, false)
    this.syncZoom()
  }

  unmountCanvas(id: symbol): void {
    this.canvases.delete(id)
    if (this.canvases.size === 0) this.zoomLocked = false
    this.syncZoom()
  }

  lockZoom(): void {
    if (this.zoomLocked) return
    this.zoomLocked = true
    this.syncZoom()
  }

  reportPlaced(id: symbol, placed: boolean, zoom?: number): void {
    this.canvases.set(id, placed)
    if (placed) {
      this.zoomLocked = false
      if (zoom !== undefined) this.lastZoom = zoom
    }
    this.syncZoom()
  }

  registerZoomControl(id: symbol, control: CanvasZoomControl): void {
    this.zoomControls.set(id, control)
  }

  unregisterZoomControl(id: symbol): void {
    this.zoomControls.delete(id)
    if (this.primaryCanvas === id) {
      let fallback: symbol | null = null
      for (const key of this.zoomControls.keys()) fallback = key
      this.primaryCanvas = fallback
    }
  }

  setPrimaryCanvas(id: symbol): void {
    this.primaryCanvas = id
  }

  reportLiveZoom(id: symbol, zoom: number): void {
    if (this.primaryCanvas !== null && this.primaryCanvas !== id) return
    if (this.liveZoom !== null && Math.round(this.liveZoom * 100) === Math.round(zoom * 100)) {
      return
    }
    this.liveZoom = zoom
    this.notifyLiveZoom()
  }

  getLiveZoom = (): number | null => this.liveZoom

  subscribeLiveZoom = (listener: () => void): (() => void) => {
    this.liveZoomListeners.add(listener)
    return () => {
      this.liveZoomListeners.delete(listener)
    }
  }

  zoomIn(): void {
    if (this.primaryCanvas === null) return
    this.zoomControls.get(this.primaryCanvas)?.zoomIn()
  }

  zoomOut(): void {
    if (this.primaryCanvas === null) return
    this.zoomControls.get(this.primaryCanvas)?.zoomOut()
  }

  getZoomReadout = (): ZoomReadout => this.readout

  subscribeZoom = (listener: () => void): (() => void) => {
    this.zoomListeners.add(listener)
    return () => {
      this.zoomListeners.delete(listener)
    }
  }

  dispose(): void {
    const wasSwitching = this.activeCovers.size > 0
    for (const root of [...this.trackedRoots]) cancelCoversIn(root)
    this.trackedRoots.clear()
    this.activeCovers.clear()
    this.canvases.clear()
    this.zoomControls.clear()
    this.primaryCanvas = null
    const hadLiveZoom = this.liveZoom !== null
    this.liveZoom = null
    this.zoomLocked = false
    if (wasSwitching) this.notifySwitching()
    if (hadLiveZoom) this.notifyLiveZoom()
    this.syncZoom()
  }

  private notifySwitching(): void {
    for (const listener of [...this.switchingListeners]) listener()
  }

  private notifyLiveZoom(): void {
    for (const listener of [...this.liveZoomListeners]) listener()
  }

  private syncZoom(): void {
    const allPlaced = this.canvases.size > 0 && [...this.canvases.values()].every(Boolean)
    const settled = allPlaced && !this.zoomLocked
    const next = settled
      ? SETTLED_READOUT
      : this.readout.settled === false && this.readout.zoom === this.lastZoom
        ? this.readout
        : { settled: false, zoom: this.lastZoom }
    if (next === this.readout) return
    this.readout = next
    for (const listener of [...this.zoomListeners]) listener()
  }
}

const fallbackSession = new CanvasSession()
const CanvasSessionContext = createContext<CanvasSession>(fallbackSession)

export const CanvasSessionProvider = CanvasSessionContext.Provider

export function useCanvasSession(): CanvasSession {
  return useContext(CanvasSessionContext)
}

/** 当前所属视图的画布是否正处于切换盖层期间。 */
export function useCanvasSwitching(): boolean {
  const session = useCanvasSession()
  const get = useCallback(() => session.isSwitching(), [session])
  return useSyncExternalStore(session.subscribeSwitching, get, get)
}

/** 缩放条读取的落定状态与兜底缩放值。 */
export function useZoomReadout(): ZoomReadout {
  const session = useCanvasSession()
  return useSyncExternalStore(session.subscribeZoom, session.getZoomReadout, session.getZoomReadout)
}

/** 当前主画布的实时缩放值（按百分比取整变化才刷新）。 */
export function useLiveZoom(): number | null {
  const session = useCanvasSession()
  return useSyncExternalStore(session.subscribeLiveZoom, session.getLiveZoom, session.getLiveZoom)
}

/**
 * 在 `<ReactFlowProvider>` 内把当前画布的缩放读数与缩放控制桥接到所属视图的 {@link CanvasSession}。
 */
export function useCanvasZoomBridge(active: boolean): void {
  const session = useCanvasSession()
  const flow = useReactFlow()
  const { viewportStore } = useReactFlowStoreApi()
  const [id] = useState(() => Symbol('zoom'))

  useLayoutEffect(() => {
    if (!active) return
    session.registerZoomControl(id, {
      zoomIn: () => void flow.zoomIn({ duration: 200 }),
      zoomOut: () => void flow.zoomOut({ duration: 200 }),
    })
    session.setPrimaryCanvas(id)
    session.reportLiveZoom(id, viewportStore.getState().transform[2])
    const unsubscribe = viewportStore.subscribe((state) => {
      session.reportLiveZoom(id, state.transform[2])
    })
    return () => {
      unsubscribe()
      session.unregisterZoomControl(id)
    }
  }, [session, id, flow, viewportStore, active])
}

/**
 * 登记一块画布的挂载生命周期，并返回「本画布是否已摆进视口」的上报函数。
 */
export function useCanvasReadiness(): (placed: boolean, zoom?: number) => void {
  const session = useCanvasSession()
  const [id] = useState(() => Symbol('canvas'))

  useLayoutEffect(() => {
    session.mountCanvas(id)
    return () => session.unmountCanvas(id)
  }, [session, id])

  return useCallback(
    (placed: boolean, zoom?: number) => {
      session.reportPlaced(id, placed, zoom)
    },
    [session, id],
  )
}

/** 退场冻结中的旧画布：仍在退场状态且同一份文档时，跳过新模式首帧触发的无关重算。 */
export function keepFrozenCanvas<
  P extends { frozen?: boolean; exiting?: boolean; loadKey: string },
>(prev: P, next: P): boolean {
  return next.frozen === true && prev.exiting === next.exiting && prev.loadKey === next.loadKey
}

/**
 * 承载单种模式画布（编辑或展示）的槽位：卸载时清掉自己里面尚未揭完的换图盖层，
 * 避免跨模式切工作流时旧槽位退场卸载、导致 `isSwitching()` 长时间保持 `true`。
 */
export function CanvasSlot(props: {
  slotRef: React.RefObject<HTMLDivElement | null>
  className: string
  exiting: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const session = useCanvasSession()
  useEffect(() => {
    const node = props.slotRef.current
    return () => session.cancelCoversIn(node)
  }, [session, props.slotRef])
  return (
    <div ref={props.slotRef} className={props.className} aria-hidden={props.exiting || undefined}>
      {props.children}
    </div>
  )
}
