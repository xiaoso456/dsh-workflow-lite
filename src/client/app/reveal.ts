/**
 * dsh-workflow-lite — 把被属性面板盖住的节点挪出来、定位到节点时的视口：模板编辑与实例视图共用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/reveal
 */

import type { ReactFlowInstance } from '@xyflow/react'
import type { Viewport } from '../../shared/types.ts'
import type { Rect } from '../model/route.ts'
import { expectCanvasMove } from '../ui/motion/canvasMoving.ts'
import { REDUCED } from '../ui/motion/shared.ts'

/** 三次缓出曲线（对齐 `--wl-ease-out`）：起步轻快、收尾稳落。 */
export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3
}

/**
 * 程序触发的画布平移 / 定位过渡参数：
 * 显式使用 `interpolate: 'linear'` 避开 d3-zoom 默认的 `interpolateZoom` 双曲先缩小再放大弧线——
 * 后者即使缩放不变也会在平移途中拉低 zoom 并反向偏移上千像素，导致每帧重光栅化、缩放读数跳动并误触发大图裁剪。
 */
export const PAN_TRANSITION = {
  interpolate: 'linear' as const,
  ease: easeOutCubic,
}

export interface RevealOptions {
  flow: Pick<ReactFlowInstance, 'getViewport' | 'setViewport'>
  /** 画布所在的视图根（缺省几何信息时兜底量边界用）。 */
  root: Element | null
  /** 要露出来的节点。 */
  id: string
  /** 窄视图：属性面板是底部抽屉，往上挪；否则面板在右边，往左挪。 */
  narrow: boolean
  /** 右侧属性面板的宽度。 */
  panelW: number
  /** 左边浮层（步骤库）占掉的宽度：不能把节点推到它底下去。 */
  leftInset: number
  gap: number
  /** 节点在画布坐标系中的外框（给了就纯算术算偏移，零 DOM 查询与同步排版）。 */
  nodeRect?: Rect | null
  /** 画布容器宽高（与 `nodeRect` 配套，来自 viewportStore）。 */
  container?: { width: number; height: number } | null
}

/**
 * 等这一帧画出来再起步（隔两帧），返回取消函数。给点卡片之后的视口动画用：那一帧要换选中、开右栏，
 * 主线程很忙，而视口动画的时钟从调用那一刻就开始走——在那一帧里起步，第一帧就跳掉一大截，
 * 看着是卡了一下才滑。
 */
export function afterPaint(run: () => void): () => void {
  let second = 0
  const first = requestAnimationFrame(() => {
    second = requestAnimationFrame(run)
  })
  return () => {
    cancelAnimationFrame(first)
    cancelAnimationFrame(second)
  }
}

/**
 * 节点被属性面板盖住了，就把画布往旁边挪一点，让它露出来。
 * 只挪"刚好够"的距离，也不会把它推到左边的步骤库底下去。
 * 给了 `nodeRect` 与 `container` 时纯算术计算偏移，不触发 `getBoundingClientRect` 强制排版。
 */
export function revealNode(options: RevealOptions): void {
  const { flow, root, id, narrow, panelW, leftInset, gap, nodeRect, container } = options
  const viewport = flow.getViewport()
  let boxLeft: number
  let boxTop: number
  let boxRight: number
  let boxBottom: number
  let boxHeight: number
  let cardLeft: number
  let cardTop: number
  let cardRight: number
  let cardBottom: number

  if (
    nodeRect !== undefined &&
    nodeRect !== null &&
    container !== undefined &&
    container !== null &&
    container.width > 0 &&
    container.height > 0
  ) {
    boxLeft = 0
    boxTop = 0
    boxRight = container.width
    boxBottom = container.height
    boxHeight = container.height
    cardLeft = nodeRect.x * viewport.zoom + viewport.x
    cardTop = nodeRect.y * viewport.zoom + viewport.y
    cardRight = cardLeft + nodeRect.w * viewport.zoom
    cardBottom = cardTop + nodeRect.h * viewport.zoom
  } else {
    const element = root?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
    if (root === null || element === null || element === undefined) return
    const box = root.getBoundingClientRect()
    const card = element.getBoundingClientRect()
    boxLeft = box.left
    boxTop = box.top
    boxRight = box.right
    boxBottom = box.bottom
    boxHeight = box.height
    cardLeft = card.left
    cardTop = card.top
    cardRight = card.right
    cardBottom = card.bottom
  }

  let dx = 0
  let dy = 0
  if (narrow) {
    const sheetTop = boxBottom - Math.min(boxHeight * 0.62, 460) - gap
    const overflow = cardBottom - sheetTop
    const room = cardTop - (boxTop + 64)
    if (overflow > 0 && room > 0) dy = Math.min(overflow + gap, room)
  } else {
    const overflow = cardRight - (boxRight - panelW - gap * 2)
    const room = cardLeft - (boxLeft + leftInset + gap)
    if (overflow > 0 && room > 0) dx = Math.min(overflow + gap, room)
  }
  if (dx === 0 && dy === 0) return
  const duration = REDUCED?.matches === true ? 0 : 280
  if (duration > 0) expectCanvasMove(1000, { flight: true })
  void flow.setViewport(
    { ...viewport, x: viewport.x - dx, y: viewport.y - dy },
    duration > 0 ? { duration, ...PAN_TRANSITION } : undefined,
  )
}

/**
 * 画布中心落在 `spot`（文档坐标）、缩放 `spot.zoom` 时的视口：和 React Flow 的 `setCenter` 同一个算法，
 * 给还没挂上的编辑画布当首帧视口用（从展示切回编辑并定位）。`box` 是画布所在的容器。
 */
export function centeredViewport(
  spot: { x: number; y: number; zoom: number },
  box: { clientWidth: number; clientHeight: number },
): Viewport {
  return {
    x: box.clientWidth / 2 - spot.x * spot.zoom,
    y: box.clientHeight / 2 - spot.y * spot.zoom,
    zoom: spot.zoom,
  }
}
