/**
 * dsh-workflow-lite — 换图时（切工作流、切实例）盖住新画布还没摆好的那几帧。
 *
 * 只盖一层纯底色幕布（`.veil`），避免复制 400 卡画布带来的整棵布局重算；
 * 新画布摆好、挂着的卡片量完连接点后，从当前透明度平滑淡出。
 * （编辑 / 展示模式切换由 `show/useCanvasModeSwitch.ts` 的双画布直接交接承担，不走盖层。）
 *
 * 这里只管 DOM 盖层的创建、定时兜底与揭除；多视图隔离与状态订阅由 `canvasSession.tsx` 统一管理。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/canvasCover
 */

import css from './canvasCover.module.css'
import { finishCssAnimations, REDUCED } from './shared.ts'

/** 编辑、展示两种画布的外层。 */
const CANVAS = '[data-testid="wl-canvas"], [data-testid="wl-show"]'
const COVER = 'data-canvas-cover'
/** 揭开时正在淡出的盖层：再换一次时不复用它，另盖一张。 */
const LEAVING = 'data-canvas-leaving'

/** 盖层生命周期回调（由所属视图的 `CanvasSession` 订阅状态）。 */
export interface CoverObserver {
  onCovered(node: Element): void
  onSettled(node: Element): void
}

/** 新画布一直没露出来时最多盖多久。 */
const COVER_MAX_MS = 6000
/** 等卡片量完连接点最多等多久，过了就不等了。 */
const MEASURE_MAX_MS = 600
/** 切换用的纯色幕布淡入 / 淡出时长。 */
const VEIL_IN_MS = 110
const VEIL_OUT_MS = 120
const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

interface CoverState {
  timer: number
  /** 揭开前等卡片量完、等走线重算的那几帧。 */
  frame: number
  /** 幕布淡入动画句柄（快切时按当前进度接着淡出，不跳到 1）。 */
  veilIn: Animation | null
  /** 淡出动画句柄（强制清理时取消）。 */
  veilOut: Animation | null
  observer: CoverObserver | undefined
}

const covers = new WeakMap<Element, CoverState>()

/** 停止盖层上挂着的定时、帧回调与动画，但不移除 DOM（由调用方决定何时摘掉）。 */
function stopCover(cover: Element, state: CoverState): void {
  window.clearTimeout(state.timer)
  window.cancelAnimationFrame(state.frame)
  state.veilIn?.cancel()
  state.veilOut?.cancel()
  covers.delete(cover)
}

/** 通知观察者该盖层已收尾。 */
function settleCover(cover: Element, observer: CoverObserver | undefined): void {
  observer?.onSettled(cover)
}

/**
 * 换图（切工作流、切实例）之前调用：盖一层纯底色幕布。
 */
export function coverCanvas(root: HTMLElement | null, observer?: CoverObserver): void {
  if (REDUCED?.matches === true) return
  const canvas = root?.querySelector<HTMLElement>(CANVAS)
  const layer = canvas?.parentElement
  if (canvas === null || canvas === undefined || layer === null || layer === undefined) return

  let cover = layer.querySelector<HTMLElement>(`:scope > [${COVER}]:not([${LEAVING}])`)
  const existing = cover === null ? undefined : covers.get(cover)

  let veilIn: Animation | null = existing?.veilIn ?? null
  if (cover === null) {
    const placed = placeVeil(layer, observer)
    cover = placed.node
    veilIn = placed.veilIn
  } else if (existing !== undefined) {
    window.clearTimeout(existing.timer)
    window.cancelAnimationFrame(existing.frame)
  }

  layer.classList.add(css.switching)

  const state: CoverState = {
    timer: 0,
    frame: 0,
    veilIn,
    veilOut: null,
    observer: observer ?? existing?.observer,
  }
  state.timer = window.setTimeout(() => reveal(layer, cover, state), COVER_MAX_MS)
  covers.set(cover, state)
}

/** 纯底色幕布：铺满画布层，淡上来盖住换图的那一下。 */
function placeVeil(
  layer: Element,
  observer: CoverObserver | undefined,
): { node: HTMLElement; veilIn: Animation } {
  const node = document.createElement('div')
  node.className = css.veil
  node.setAttribute(COVER, '')
  node.setAttribute('aria-hidden', 'true')
  node.style.opacity = '0'
  layer.appendChild(node)
  observer?.onCovered(node)
  const veilIn = node.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: VEIL_IN_MS,
    easing: 'linear',
    fill: 'forwards',
  })
  return { node, veilIn }
}

/**
 * 新画布摆好了（视口定了）：等卡片量完连接点、线按量出来的尺寸重走两帧再淡掉幕布。
 */
export function uncoverCanvas(root: Element | null | undefined): void {
  if (root === null || root === undefined) return
  for (const cover of root.querySelectorAll<HTMLElement>(`[${COVER}]:not([${LEAVING}])`)) {
    const state = covers.get(cover)
    const layer = cover.parentElement
    if (state === undefined || layer === null) {
      cover.remove()
      continue
    }
    window.cancelAnimationFrame(state.frame)
    const since = performance.now()
    const check = (): void => {
      if (!cardsMeasured(layer) && performance.now() - since < MEASURE_MAX_MS) {
        state.frame = window.requestAnimationFrame(check)
        return
      }
      // 量完那次更新会让线按真实尺寸重走一遍：再隔两帧，等它画上去。
      state.frame = window.requestAnimationFrame(() => {
        state.frame = window.requestAnimationFrame(() => reveal(layer, cover, state))
      })
    }
    check()
  }
}

/**
 * 取消并立刻摘掉 `root` 里所有未收完的盖层（视图/画布卸载或销毁时调用）。
 */
export function cancelCoversIn(root: Element | null | undefined): void {
  if (root === null || root === undefined) return
  for (const cover of root.querySelectorAll<HTMLElement>(`[${COVER}]`)) {
    const layer = cover.parentElement
    layer?.classList.remove(css.switching)
    const state = covers.get(cover)
    if (state !== undefined) {
      stopCover(cover, state)
      settleCover(cover, state.observer)
    }
    cover.remove()
  }
}

/** React Flow 量过这张卡的连接点了（卡片根元素带 `data-measured`，见 useHandlesMeasured）。 */
export function cardMeasured(node: Element): boolean {
  return node.firstElementChild?.hasAttribute('data-measured') !== false
}

/** `layer` 里正在用的画布上挂着的卡片都量完了（展示画布没有要量的卡，总是量完）。 */
function cardsMeasured(layer: Element): boolean {
  const canvas = liveCanvas(layer)
  if (canvas === null) return true
  for (const node of canvas.querySelectorAll('.react-flow__node[data-id]')) {
    if (!cardMeasured(node)) return false
  }
  return true
}

function liveCanvas(layer: Element): HTMLElement | null {
  for (const child of layer.children) {
    if (child instanceof HTMLElement && !child.hasAttribute(COVER) && child.matches(CANVAS)) {
      return child
    }
  }
  return null
}

/** 从淡入动画的时间进度估算当前透明度，避免快切时先跳回 `opacity: 1` 再淡出，也不触发样式重算。 */
function currentVeilOpacity(veilIn: Animation | null): number {
  if (veilIn === null || veilIn.playState !== 'running') return 1
  const time = veilIn.currentTime
  if (typeof time !== 'number') return 1
  return Math.min(1, Math.max(0, time / VEIL_IN_MS))
}

function reveal(layer: Element, cover: HTMLElement, state: CoverState): void {
  window.clearTimeout(state.timer)
  window.cancelAnimationFrame(state.frame)
  layer.classList.remove(css.switching)

  if (REDUCED?.matches === true) {
    stopCover(cover, state)
    settleCover(cover, state.observer)
    cover.remove()
    return
  }

  const canvas = liveCanvas(layer)
  // 藏着时卡片、线自己的入场已经放过了一截：直接放完，不随着露面再重播。
  if (canvas !== null) finishCssAnimations((target) => canvas.contains(target))

  const from = currentVeilOpacity(state.veilIn)
  state.veilIn?.cancel()
  state.veilIn = null
  if (from <= 0.01) {
    covers.delete(cover)
    settleCover(cover, state.observer)
    cover.remove()
    return
  }

  cover.setAttribute(LEAVING, '')
  const veilOut = cover.animate([{ opacity: from }, { opacity: 0 }], {
    duration: Math.max(40, Math.round(VEIL_OUT_MS * from)),
    easing: EASE_OUT,
    fill: 'forwards',
  })
  state.veilOut = veilOut
  const dropVeil = (): void => {
    covers.delete(cover)
    settleCover(cover, state.observer)
    cover.remove()
  }
  veilOut.finished.then(dropVeil, dropVeil)
}
