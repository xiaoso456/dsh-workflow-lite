/**
 * dsh-workflow-lite — 画布视口「正在动」的登记：平移、缩放、定位时置位，别处据此停掉自己的动画或延后收尾。
 *
 * 模块级状态（正在动的标记、监听者、等停下来的队列）整个应用只此一份。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/canvasMoving
 */

import { useSyncExternalStore } from 'react'

/** 画布视口正在动（平移、缩放、定位）。 */
let viewportMoving = false
/** 连续手势（滚轮缩放）的暂留窗口：每格滚轮之间不提前放行 `whenStill`，等停稳再统一收尾。 */
let gestureHeld = false
let canvasMoving = false
let stillQueue: (() => void)[] = []
const movingListeners = new Set<() => void>()

/** {@link expectCanvasMove} 的兜底定时器。 */
let expectTimer: ReturnType<typeof setTimeout> | undefined
/** {@link holdCanvasMove} 的暂留定时器。 */
let holdTimer: ReturnType<typeof setTimeout> | undefined

function syncMoving(): void {
  const next = viewportMoving || gestureHeld
  if (canvasMoving === next) return
  canvasMoving = next
  for (const listener of movingListeners) listener()
  if (next) return
  const queue = stillQueue
  stillQueue = []
  for (const task of queue) task()
}

/** 画布在视口开始动、停下来（或卸载）时报一声。 */
export function setCanvasMoving(moving: boolean): void {
  clearTimeout(expectTimer)
  viewportMoving = moving
  syncMoving()
}

/** 画布卸载时强制收尾（包括尚在暂留窗口里的滚轮手势），避免队列里的活一直压着。 */
export function resetCanvasMoving(): void {
  clearTimeout(expectTimer)
  clearTimeout(holdTimer)
  viewportMoving = false
  gestureHeld = false
  syncMoving()
}

/**
 * 连续手势（如滚轮连滚缩放）期间暂留 `moving` 状态 `ms` 毫秒：
 * 每格滚轮的 150ms 过渡结束后不立刻放行 `whenStill`（否则滚轮间隔里反复裁剪插拔 DOM、整页重算样式），
 * 等手势真正停稳后一次收尾。
 */
export function holdCanvasMove(ms = 280): void {
  clearTimeout(holdTimer)
  gestureHeld = true
  syncMoving()
  holdTimer = setTimeout(() => {
    gestureHeld = false
    syncMoving()
  }, ms)
}

/**
 * 程序要挪视口了：马上就算"在动"。React Flow 要等视口动画走第一帧才报 onMoveStart，点卡片那一帧很重时
 * 这段空当能有一两百毫秒，光带正好插在起步那一下。之后照常由 React Flow 报起止；动画没起步就被别的操作
 * 打断时它一声不吭，`ms` 内什么都没等到就当没动。
 */
export function expectCanvasMove(ms = 1000): void {
  setCanvasMoving(true)
  expectTimer = setTimeout(() => setCanvasMoving(false), ms)
}

/** 画布视口开始动、停下来时叫 `listener`（拿 {@link isCanvasMoving} 读现在的状态）；返回退订。 */
export function onMovingChange(listener: () => void): () => void {
  movingListeners.add(listener)
  return () => movingListeners.delete(listener)
}

/** 画布视口现在是不是正在动。 */
export function isCanvasMoving(): boolean {
  return canvasMoving
}

/**
 * 画布视口是不是正在动。只有订它的组件跟着重渲染：要是放进画布的状态里，
 * 每次平移起止都要把整张画布连同每张卡、每条线的外壳重渲染一遍。
 */
export function useCanvasMoving(): boolean {
  return useSyncExternalStore(onMovingChange, isCanvasMoving)
}

/**
 * 能等的插拔（摘掉已经淡完的影子之类）等画布停下来再做：宿主页面上有带 `:has()` 的规则，
 * 视图里插、摘一个元素就要把整页样式重算一遍，落在视口动画中间就是一次明显的卡顿。画布没在动就立刻做。
 */
export function whenStill(task: () => void): void {
  if (canvasMoving) stillQueue.push(task)
  else task()
}
