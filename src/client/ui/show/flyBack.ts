/**
 * dsh-workflow-lite — 展示切回编辑：卡片直接从活着的展示画布位置飞回编辑画布位置（和进展示时对称）。
 *
 * 三段，全在 React 之外、只改属性和 `translate` / `opacity`，不复制 DOM、不插拔元素：
 *
 * 1. 开始切回编辑（{@link prepareLanding}）：给编辑画布的槽位挂上 `.landWait`，
 *    让编辑画布先透明挂在下面，免得在终点闪一下再跳回起点，同时上面还直接盖着活着的展示画布；
 * 2. 编辑画布摆好视口、挂着的卡都量完连接点后（{@link landEdit}）：
 *    一次性批量读取展示画布上各块的屏幕位置（{@link captureShowRects}）与编辑画布各节点的屏幕位置
 *    （两层都处于干净排版，零强制重排），再一次性启动飞回动画并同时揭开展示画布；
 * 3. 卡片落定，连线和线上的小牌子淡入（`.landFly` → `.landEnd`）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/flyBack
 */

import { cardMeasured as measured } from '../motion/canvasCover.ts'
import { EASE, finishCssAnimations, REDUCED } from '../motion/shared.ts'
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

/**
 * 切回编辑开始时调用：让 `editSlot` 里挂上的编辑画布先透明等着量好连接点，免得闪一下。
 */
export function prepareLanding(editSlot: HTMLElement | null): void {
  if (editSlot === null) return
  window.clearTimeout(pending.get(editSlot))
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  waiting.delete(editSlot)
  editSlot.classList.remove(css.landFly, css.landEnd)
  editSlot.classList.add(css.landWait)
  pending.set(
    editSlot,
    window.setTimeout(() => editSlot.classList.remove(css.landWait), WAIT_MAX_MS),
  )
}

/** 纯读取：量下 `showSlot` 里展示画布各块的屏幕位置。 */
export function captureShowRects(showSlot: HTMLElement | null): ShowRects {
  const rects = new Map<string, DOMRect>()
  if (showSlot === null) return rects
  for (const box of showSlot.querySelectorAll<HTMLElement>('[data-box]')) {
    const id = box.dataset.box
    if (id !== undefined && !rects.has(id)) rects.set(id, box.getBoundingClientRect())
  }
  return rects
}

/**
 * 编辑画布摆好视口之后调用：等挂着的卡都量完连接点，批量读完两边屏幕位置后再同时揭开展示画布、起飞卡片。
 */
export function landEdit(
  editSlot: HTMLElement | null,
  showSlot: HTMLElement | null,
  onReveal: () => void,
): void {
  if (editSlot === null) {
    if (showSlot !== null) showSlot.style.opacity = '0'
    onReveal()
    return
  }
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  const since = performance.now()
  const check = (): void => {
    const viewport = editSlot.querySelector<HTMLElement>('.react-flow__viewport')
    if (viewport === null) {
      window.clearTimeout(pending.get(editSlot))
      editSlot.classList.remove(css.landWait)
      if (showSlot !== null) showSlot.style.opacity = '0'
      onReveal()
      return
    }
    const nodes = [...viewport.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')]
    if (!nodes.every(measured) && performance.now() - since < MEASURE_MAX_MS) {
      waiting.set(editSlot, window.requestAnimationFrame(check))
      return
    }
    waiting.delete(editSlot)
    fly(editSlot, showSlot, viewport, nodes, onReveal)
  }
  check()
}

function fly(
  editSlot: HTMLElement,
  showSlot: HTMLElement | null,
  viewport: HTMLElement,
  nodes: HTMLElement[],
  onReveal: () => void,
): void {
  window.clearTimeout(pending.get(editSlot))
  if (REDUCED?.matches === true) {
    editSlot.classList.remove(css.landWait)
    if (showSlot !== null) showSlot.style.opacity = '0'
    onReveal()
    return
  }
  // ── 纯 READ 批次：两边画布都已完成排版，零强制重排 ──
  const from = captureShowRects(showSlot)
  const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a || 1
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
  // ── 纯 WRITE 批次：启动飞回、藏掉展示层并通知控制器揭开 ──
  // 飞回来的卡本来就在屏幕上（展示画布里就是它们）：卡片自己的入场（淡入、略放大）直接放完，
  // 不从半透明再长一遍。
  const carried = new Set<Element | null>(
    moves.filter((move) => move.dx !== null).map((move) => move.node.firstElementChild),
  )
  finishCssAnimations((target) => carried.has(target))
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
  editSlot.classList.remove(css.landWait)
  editSlot.classList.add(css.landFly)
  if (showSlot !== null) showSlot.style.opacity = '0'
  onReveal()
  pending.set(
    editSlot,
    window.setTimeout(() => {
      editSlot.classList.remove(css.landFly)
      editSlot.classList.add(css.landEnd)
      pending.set(
        editSlot,
        window.setTimeout(() => editSlot.classList.remove(css.landEnd), FADE_MS),
      )
    }, FLY_MS),
  )
}

/** 切走又切回来、或视图卸掉：收掉没走完的那几段。 */
export function cancelLanding(editSlot: HTMLElement | null): void {
  if (editSlot === null) return
  window.clearTimeout(pending.get(editSlot))
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  waiting.delete(editSlot)
  editSlot.classList.remove(css.landWait, css.landFly, css.landEnd)
}
