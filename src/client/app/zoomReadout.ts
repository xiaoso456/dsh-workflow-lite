/**
 * dsh-workflow-lite — 缩放条上显示的那个数字。
 *
 * 换工作流、切实例时中间会有一小段没有画布（旧的下去了、新的还没挂上），或者新画布挂上了还停在缺省视口（100%）。
 * 缩放条直接读画布的实时变换，就会在这几帧里先闪一下 100%、再跳回去。
 * 所以按「这一刻有没有一份摆好的画布」分开：有就照旧跟实时值（人缩放时数字跟着走），没有就保持上一份的。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/zoomReadout
 */

import { useLayoutEffect, useSyncExternalStore } from 'react'

interface Readout {
  /** 这一刻有没有一份摆好的画布。 */
  settled: boolean
  /** 最后一份摆好的画布的缩放；还没有过是 `null`。 */
  zoom: number | null
}

let state: Readout = { settled: true, zoom: null }
/** 现在挂着几份画布（换图时新旧可能同时在）。 */
let alive = 0
/** 挂着的那份画布摆好了没有。 */
let placed = true
const listeners = new Set<() => void>()

function sync(): void {
  const next = { settled: alive > 0 && placed, zoom: state.zoom }
  if (next.settled === state.settled) {
    state = next
    return
  }
  state = next
  for (const listener of listeners) listener()
}

/** 画布报上来：它摆好了没有；给了缩放就连这一份一起记下（没给就留着上一份的）。 */
export function reportZoomReadout(nowPlaced: boolean, zoom?: number): void {
  placed = nowPlaced
  if (zoom !== undefined && nowPlaced) state = { settled: state.settled, zoom }
  sync()
}

/** 画布挂上 / 卸下时告诉这里：一份都没有时（换图中间那一小段）不算落定。 */
export function useCanvasAlive(): void {
  useLayoutEffect(() => {
    alive += 1
    sync()
    return () => {
      alive -= 1
      if (alive === 0) reportZoomReadout(false)
      else sync()
    }
  }, [])
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 缩放条要显示的状态。 */
export function useZoomReadout(): Readout {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  )
}
