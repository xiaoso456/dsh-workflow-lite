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

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import { type CoverKind, cancelCoversIn, coverCanvas, uncoverCanvas } from './canvasCover.ts'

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

  cover(root: HTMLElement | null, kind: CoverKind = 'mode'): void {
    if (root !== null) this.trackedRoots.add(root)
    coverCanvas(root, kind, this.coverObserver)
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
    this.zoomLocked = false
    if (wasSwitching) this.notifySwitching()
    this.syncZoom()
  }

  private notifySwitching(): void {
    for (const listener of [...this.switchingListeners]) listener()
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
