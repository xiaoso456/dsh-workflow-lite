/**
 * dsh-workflow-lite — 展示切回编辑：卡片从展示画布上的位置飞回编辑画布上各自的位置（和进展示时对称）。
 *
 * 三段，全在 React 之外、只改属性和 `translate` / `opacity`，不插拔元素：
 *
 * 1. 切走前（{@link captureShow}）量下展示画布上每块的屏幕位置，给编辑画布的容器挂上「等着」：
 *    编辑画布挂上后先藏着，免得在终点闪一下再跳回起点；
 * 2. 编辑画布摆好视口、挂着的卡都量完连接点后（{@link landEdit}，接在画布的 `onSettled` 上）：每张卡按中心对中心，
 *    从展示里的位置、大小滑回原位；展示里没有的卡（藏起来的类型）原地淡入。这时连线还藏着；
 * 3. 卡片落定，连线和线上的小牌子淡入。
 *
 * 为什么要等量完：React Flow 量连接点时取屏幕位置、减去节点外层的位置，缩放加在里面那张卡上，
 * 缩着的时候量，点就跟着缩歪了，之后尺寸不变就不会重量，线一直接不上点。`onSettled` 在一帧的开头调，
 * React Flow 第一次量卡片在同一帧稍后（ResizeObserver），直接起飞就正好量在缩着的时候。
 * 卡片量完会在根元素上带 `data-measured`（见 useHandlesMeasured），等到都带上了再飞；等的时候画布照样藏着。
 * 飞的途中卡片又变了大小时，画布等卡片落定后会再量一次（见 useSteadyHandles）。
 *
 * 编辑画布只挂视口附近的卡（大图），量、动的也只有这些。系统设了减少动效时也等量完，然后直接露出来、不飞。
 * 等的这几帧上面盖着切换前展示画布的副本（canvasCover.ts），露出来时揭掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/flyBack
 */

import { EASE, REDUCED } from '../motion/shared.ts'
import { uncoverCanvas } from './canvasCover.ts'
import css from './show.module.css'

/** 展示画布上每块的屏幕位置（按节点 id）。 */
export type ShowRects = ReadonlyMap<string, DOMRect>

const FLY_MS = 420
const FADE_MS = 220
/** 卡片起飞时的缩放上下限（展示与编辑的缩放差太多时不缩得太离谱）。 */
const MIN_K = 0.5
const MAX_K = 2
/** 编辑画布一直没摆好（出错、没卡片）时最多藏多久。 */
const WAIT_MAX_MS = 1500
/** 等卡片量完连接点最多等多久，过了就不等了（那几张不缩放，只挪位置）。 */
const MEASURE_MAX_MS = 600

const pending = new WeakMap<HTMLElement, number>()
/** 等卡片量完的那一帧。 */
const waiting = new WeakMap<HTMLElement, number>()

/** React Flow 量过这张卡的连接点了（卡片根元素带 `data-measured`）。 */
const measured = (node: HTMLElement): boolean =>
  node.firstElementChild?.hasAttribute('data-measured') !== false

/**
 * 切回编辑之前调用：量下展示画布上每块的位置，并让 `root` 里接下来挂上的编辑画布先藏着。
 * 展示画布不在（已经是编辑模式）时返回 `null`、什么都不做。
 */
export function captureShow(root: HTMLElement | null): ShowRects | null {
  const scene = root?.querySelector('[data-testid="wl-show"]')
  if (root === null || scene === null || scene === undefined) return null
  const rects = new Map<string, DOMRect>()
  for (const box of scene.querySelectorAll<HTMLElement>('[data-box]')) {
    const id = box.dataset.box
    if (id !== undefined && !rects.has(id)) rects.set(id, box.getBoundingClientRect())
  }
  root.classList.remove(css.landFly, css.landEnd)
  root.classList.add(css.landWait)
  window.clearTimeout(pending.get(root))
  pending.set(
    root,
    window.setTimeout(() => root.classList.remove(css.landWait), WAIT_MAX_MS),
  )
  return rects
}

/** 编辑画布摆好视口之后调用：等挂着的卡都量完连接点，卡片再从 `from` 里各自的位置飞回来。 */
export function landEdit(root: HTMLElement | null, from: ShowRects): void {
  if (root === null) return
  window.cancelAnimationFrame(waiting.get(root) ?? 0)
  const since = performance.now()
  const check = (): void => {
    const viewport = root.querySelector<HTMLElement>(
      '[data-testid="wl-canvas"] .react-flow__viewport',
    )
    if (viewport === null) {
      window.clearTimeout(pending.get(root))
      root.classList.remove(css.landWait)
      uncoverCanvas(root)
      return
    }
    const nodes = [...viewport.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')]
    if (!nodes.every(measured) && performance.now() - since < MEASURE_MAX_MS) {
      waiting.set(root, window.requestAnimationFrame(check))
      return
    }
    waiting.delete(root)
    fly(root, viewport, nodes, from)
  }
  check()
}

function fly(
  root: HTMLElement,
  viewport: HTMLElement,
  nodes: HTMLElement[],
  from: ShowRects,
): void {
  window.clearTimeout(pending.get(root))
  uncoverCanvas(root)
  if (REDUCED?.matches === true) {
    root.classList.remove(css.landWait)
    return
  }
  const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a || 1
  // 先把位置都读完，再一起写。
  const moves = nodes.map((node) => {
    const was = from.get(node.dataset.id ?? '')
    if (was === undefined) return { node, dx: null, dy: null, k: 1 }
    const now = node.getBoundingClientRect()
    return {
      node,
      dx: (was.left + was.width / 2 - (now.left + now.width / 2)) / zoom,
      dy: (was.top + was.height / 2 - (now.top + now.height / 2)) / zoom,
      k: now.width > 0 ? Math.min(Math.max(was.width / now.width, MIN_K), MAX_K) : 1,
    }
  })
  // 飞回来的卡本来就在屏幕上（揭掉的副本里就是它们）：卡片自己的入场（淡入、略放大）直接放完，
  // 不从半透明再长一遍。一次取完整页的动画，不逐张问（每问一次都要先把样式算一遍）。
  const carried = new Set(
    moves.filter((move) => move.dx !== null).map((move) => move.node.firstElementChild),
  )
  for (const one of document.getAnimations()) {
    if (
      one instanceof CSSAnimation &&
      carried.has((one.effect as KeyframeEffect | null)?.target ?? null)
    ) {
      one.finish()
    }
  }
  const timing = { duration: FLY_MS, easing: EASE, fill: 'backwards' as const }
  for (const { node, dx, dy, k } of moves) {
    if (dx === null || dy === null) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_MS,
        delay: FLY_MS - FADE_MS,
        easing: 'linear',
        fill: 'backwards',
      })
      continue
    }
    node.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], timing)
    const card = node.firstElementChild
    // 大小也从展示里那么大收放回来：缩放放在里面那张卡上（绕它自己的中心），
    // 外层的 transform 是 React Flow 定位用的，在外层缩放会连位置一起缩。
    // 等超时了还没量的卡不缩放（缩着量会量歪），只挪位置。
    if (card instanceof HTMLElement && Math.abs(k - 1) > 0.02 && measured(node)) {
      card.animate([{ scale: `${k}` }, { scale: '1' }], timing)
    }
  }
  root.classList.remove(css.landWait)
  root.classList.add(css.landFly)
  pending.set(
    root,
    window.setTimeout(() => {
      root.classList.remove(css.landFly)
      root.classList.add(css.landEnd)
      pending.set(
        root,
        window.setTimeout(() => root.classList.remove(css.landEnd), FADE_MS),
      )
    }, FLY_MS),
  )
}

/** 切走又切回来、或视图卸掉：收掉没走完的那几段。 */
export function cancelLanding(root: HTMLElement | null): void {
  if (root === null) return
  window.clearTimeout(pending.get(root))
  window.cancelAnimationFrame(waiting.get(root) ?? 0)
  waiting.delete(root)
  root.classList.remove(css.landWait, css.landFly, css.landEnd)
}
