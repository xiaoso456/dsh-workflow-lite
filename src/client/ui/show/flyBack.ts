/**
 * dsh-workflow-lite — 编辑 / 展示双画布交接飞行（全在 React 之外，只改属性与 `translate` / `scale` / `opacity`，不插拔 DOM）。
 *
 * 两个方向对称，卡片形态的切换始终发生在起飞瞬间（最高速度处），落定时已是目标画布自己的卡片，不存在停稳后再硬切画布的突变：
 *
 * 1. 切回编辑（{@link prepareLanding} → {@link landEdit}）：
 *    - 编辑层先透明挂在下面（`.landWait`）等待摆好视口并量完连接点，上面盖着活着的展示层；
 *    - 一次性读取展示层各块的实时屏幕位置（含滑行中途位置）与编辑层各节点静止位置（零强制重排），
 *      再一次性起飞编辑卡片、藏掉并清理展示层、揭开编辑层；
 *    - 卡片落定后连线与小牌子淡入（`.landFly` → `.landEnd`），淡完报 `onLanded`，控制器再卸掉藏着的展示层。
 * 2. 中途切回仍在 DOM 里的展示画布（{@link landShow}）：
 *    - 先读取仍在前台的编辑画布各卡片此刻的实时屏幕位置与飞行进度；
 *    - 清掉展示画布残留的旧动画后读取各展示块的静止位置；
 *    - 一次性起飞展示卡片（按中心对齐、随进度的缓出时长）、藏掉并清理编辑层，随后通知展示画布把连线收起并在卡片到位九成时重新长出。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/flyBack
 */

import { cardMeasured as measured } from '../motion/canvasCover.ts'
import { EASE, EASE_OUT, finishCssAnimations, REDUCED } from '../motion/shared.ts'
import css from './show.module.css'

/** 编辑画布落定的两个时刻：揭开时展示层已藏、编辑卡片已起飞；落定时卡片和连线都停稳了。 */
export interface LandingHooks {
  onReveal(): void
  onLanded(): void
}

/** 复用展示画布重新进场时的回调：`flyMs` 为本次展示卡片滑入时长（0 表示已在位或减少动效）。 */
export interface ShowLandingHooks {
  onReveal(flyMs: number): void
}

/** 用于中心对齐与缩放计算的屏幕矩形。 */
export interface RectBox {
  left: number
  top: number
  width: number
  height: number
}

/** 画布上各块的屏幕位置（按节点 id）。 */
export type ShowRects = ReadonlyMap<string, DOMRect>

const FLY_MS = 420
const FADE_MS = 220
/** 中途折返时剩下的路再短，也至少飞这么久（太短看着像跳）。 */
const TURN_MIN_MS = 200
/** 编辑卡片起飞时的缩放上下限（展示与编辑的缩放差太多时不缩得太离谱）。 */
const MIN_K = 0.5
const MAX_K = 2
/** 编辑画布一直没摆好（出错、没卡片）时最多藏多久。 */
const WAIT_MAX_MS = 1500
/** 等卡片量完连接点最多等多久，过了就不等了（那几张不缩放，只挪位置）。 */
const MEASURE_MAX_MS = 600

interface Flight {
  anims: Animation[]
  /** 位移最大的一条位移动画，用来读取当前飞行进度（零样式重算）。 */
  primary: Animation | null
}

const pending = new WeakMap<HTMLElement, number>()
/** 等卡片量完的那一帧。 */
const waiting = new WeakMap<HTMLElement, number>()
const editFlights = new WeakMap<HTMLElement, Flight>()
const showFlights = new WeakMap<HTMLElement, Flight>()

/** 把源矩形中心对齐到目标矩形中心，换算成目标画布坐标的起始位移与屏幕像素距离。 */
export function flightOffset(
  from: RectBox,
  to: RectBox,
  zoom: number,
): { dx: number; dy: number; screenDist: number } {
  const sx = from.left + from.width / 2 - (to.left + to.width / 2)
  const sy = from.top + from.height / 2 - (to.top + to.height / 2)
  return { dx: sx / zoom, dy: sy / zoom, screenDist: Math.hypot(sx, sy) }
}

/** 编辑卡片起飞时的宽比缩放（夹在 `[MIN_K, MAX_K]`）。 */
export function flightScale(fromWidth: number, toWidth: number): number {
  return toWidth > 0 ? Math.min(Math.max(fromWidth / toWidth, MIN_K), MAX_K) : 1
}

/** 本次飞行时长：几乎没移动（< 2px）时为 0；其余按上一程进度缩放，`TURN_MIN_MS` 兜底、`FLY_MS` 封顶。 */
export function flightDuration(maxScreenDist: number, progress: number): number {
  if (maxScreenDist < 2) return 0
  const clamped = Math.min(Math.max(progress, 0), 1)
  return Math.round(Math.max(TURN_MIN_MS, FLY_MS * clamped))
}

function flightProgress(store: WeakMap<HTMLElement, Flight>, slot: HTMLElement | null): number {
  const primary = slot === null ? undefined : store.get(slot)?.primary
  if (primary === null || primary === undefined) return 1
  const progress = primary.effect?.getComputedTiming().progress
  return typeof progress === 'number' ? progress : 1
}

function dropFlight(store: WeakMap<HTMLElement, Flight>, slot: HTMLElement | null): void {
  if (slot === null) return
  for (const anim of store.get(slot)?.anims ?? []) anim.cancel()
  store.delete(slot)
}

/** 纯读取：量下 `showSlot` 里展示画布各块的屏幕位置（含滑行中途位置）。 */
export function captureShowRects(showSlot: HTMLElement | null): ShowRects {
  const rects = new Map<string, DOMRect>()
  if (showSlot === null) return rects
  for (const box of showSlot.querySelectorAll<HTMLElement>('[data-box]')) {
    const id = box.dataset.box
    if (id !== undefined && !rects.has(id)) rects.set(id, box.getBoundingClientRect())
  }
  return rects
}

/** 纯读取：量下 `editSlot` 里编辑画布各节点的实时屏幕位置（含飞行中途位置）。 */
export function captureEditRects(editSlot: HTMLElement | null): ShowRects {
  const rects = new Map<string, DOMRect>()
  if (editSlot === null) return rects
  for (const node of editSlot.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')) {
    const id = node.dataset.id
    if (id !== undefined && !rects.has(id)) rects.set(id, node.getBoundingClientRect())
  }
  return rects
}

/**
 * 切回编辑开始时调用：让 `editSlot` 里挂上的编辑画布先透明等着量好连接点，免得闪一下。
 */
export function prepareLanding(editSlot: HTMLElement | null): void {
  if (editSlot === null) return
  window.clearTimeout(pending.get(editSlot))
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  waiting.delete(editSlot)
  dropFlight(editFlights, editSlot)
  editSlot.classList.remove(css.landFly, css.landEnd)
  editSlot.classList.add(css.landWait)
  pending.set(
    editSlot,
    window.setTimeout(() => editSlot.classList.remove(css.landWait), WAIT_MAX_MS),
  )
}

/** 不飞（没有编辑画布、减少动效）：当场揭开、当场落定。 */
function revealEditNow(showSlot: HTMLElement | null, hooks: LandingHooks): void {
  if (showSlot !== null) showSlot.style.opacity = '0'
  cancelShowFlight(showSlot)
  hooks.onReveal()
  hooks.onLanded()
}

/**
 * 编辑画布摆好视口之后调用：等挂着的卡都量完连接点，批量读完两边屏幕位置后再同时揭开展示画布、起飞编辑卡片。
 */
export function landEdit(
  editSlot: HTMLElement | null,
  showSlot: HTMLElement | null,
  hooks: LandingHooks,
): void {
  if (editSlot === null) {
    revealEditNow(showSlot, hooks)
    return
  }
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  const since = performance.now()
  // 编辑画布报「摆好了」时卡片可能还没进 DOM（首帧视口已知时挂上当场就绪，React Flow 下一轮才渲染节点）：
  // 展示里有块要飞，就等编辑画布的卡真挂上，否则零张卡起飞、展示层当场揭掉，露出一下空画布。
  const expectCards = showSlot?.querySelector('[data-box]') != null
  const check = (): void => {
    const viewport = editSlot.querySelector<HTMLElement>('.react-flow__viewport')
    if (viewport === null) {
      window.clearTimeout(pending.get(editSlot))
      editSlot.classList.remove(css.landWait)
      revealEditNow(showSlot, hooks)
      return
    }
    const nodes = [...viewport.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')]
    const unready = (expectCards && nodes.length === 0) || !nodes.every(measured)
    if (unready && performance.now() - since < MEASURE_MAX_MS) {
      waiting.set(editSlot, window.requestAnimationFrame(check))
      return
    }
    waiting.delete(editSlot)
    flyToEdit(editSlot, showSlot, viewport, nodes, hooks)
  }
  check()
}

function flyToEdit(
  editSlot: HTMLElement,
  showSlot: HTMLElement | null,
  viewport: HTMLElement,
  nodes: HTMLElement[],
  hooks: LandingHooks,
): void {
  window.clearTimeout(pending.get(editSlot))
  if (REDUCED?.matches === true) {
    editSlot.classList.remove(css.landWait)
    revealEditNow(showSlot, hooks)
    return
  }
  // ── 纯 READ 批次：两边画布都已完成排版，零强制重排 ──
  const from = captureShowRects(showSlot)
  const progress = flightProgress(showFlights, showSlot)
  const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a || 1
  let maxDist = 0
  const moves = nodes.map((node) => {
    const was = from.get(node.dataset.id ?? '')
    if (was === undefined) return { node, dx: null, dy: null, k: 1, screenDist: 0 }
    const now = node.getBoundingClientRect()
    const offset = flightOffset(was, now, zoom)
    if (offset.screenDist > maxDist) maxDist = offset.screenDist
    return {
      node,
      dx: offset.dx,
      dy: offset.dy,
      k: flightScale(was.width, now.width),
      screenDist: offset.screenDist,
    }
  })
  // ── 纯 WRITE 批次：启动编辑卡片飞入、藏掉并清理展示层、通知控制器揭开 ──
  // 飞回来的卡本来就在屏幕上（展示画布里就是它们）：卡片自己的入场（淡入、略放大）直接放完，
  // 不从半透明再长一遍。
  const carried = new Set<Element | null>(
    moves.filter((move) => move.dx !== null).map((move) => move.node.firstElementChild),
  )
  finishCssAnimations((target) => carried.has(target))
  const duration = flightDuration(maxDist, progress)
  const anims: Animation[] = []
  let primary: Animation | null = null
  let primaryDist = -1
  if (duration > 0) {
    const timing = { duration, easing: EASE, fill: 'backwards' as const }
    const fadeDuration = Math.min(FADE_MS, duration)
    const fadeTiming = {
      duration: fadeDuration,
      delay: Math.max(0, duration - fadeDuration),
      easing: 'linear',
      fill: 'backwards' as const,
    }
    for (const { node, dx, dy, k, screenDist } of moves) {
      if (dx === null || dy === null) {
        anims.push(node.animate([{ opacity: 0 }, { opacity: 1 }], fadeTiming))
        continue
      }
      const anim = node.animate(
        [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
        timing,
      )
      anims.push(anim)
      if (screenDist > primaryDist) {
        primaryDist = screenDist
        primary = anim
      }
      const card = node.firstElementChild
      // 大小也从展示里那么大收放回来：缩放放在里面那张卡上（绕它自己的中心），
      // 外层的 transform 是 React Flow 定位用的，在外层缩放会连位置一起缩。
      // 等超时了还没量的卡不缩放（缩着量会量歪），只挪位置。
      if (card instanceof HTMLElement && Math.abs(k - 1) > 0.02 && measured(node)) {
        anims.push(card.animate([{ scale: String(k) }, { scale: '1' }], timing))
      }
    }
  }
  const flight: Flight = { anims, primary }
  editFlights.set(editSlot, flight)
  editSlot.classList.remove(css.landWait)
  editSlot.classList.add(css.landFly)
  if (showSlot !== null) showSlot.style.opacity = '0'
  cancelShowFlight(showSlot)
  hooks.onReveal()
  settleEdit(editSlot, flight, hooks.onLanded)
}

/** 卡片飞到编辑的位置后落定：连线和小牌子淡入，淡完报落定。 */
function settleEdit(editSlot: HTMLElement, flight: Flight, onLanded: () => void): void {
  window.clearTimeout(pending.get(editSlot))
  void Promise.all(flight.anims.map((anim) => anim.finished)).then(
    () => {
      if (editFlights.get(editSlot) !== flight) return
      editSlot.classList.remove(css.landFly)
      editSlot.classList.add(css.landEnd)
      pending.set(
        editSlot,
        window.setTimeout(() => {
          if (editFlights.get(editSlot) !== flight) return
          editSlot.classList.remove(css.landEnd)
          onLanded()
        }, FADE_MS),
      )
    },
    // 取消或切走时旧动画被 cancel，`finished` 拒绝：这一段作废，什么都不做。
    () => undefined,
  )
}

/**
 * 复用仍在 DOM 里的展示画布（例如切回编辑途中又快速切回展示）：
 * 直接从编辑卡片此刻的实时位置起飞展示卡片，同步藏掉编辑层，消除停稳后再硬切画布的突变。
 */
export function landShow(
  showSlot: HTMLElement | null,
  editSlot: HTMLElement | null,
  hooks: ShowLandingHooks,
): void {
  if (showSlot === null || REDUCED?.matches === true) {
    if (editSlot !== null) editSlot.style.opacity = '0'
    cancelLanding(editSlot)
    hooks.onReveal(0)
    return
  }
  // 1. 先读取仍在前台的编辑画布各卡片此刻的实时位置与进度（编辑层此时未动，零强制重排）。
  const from = captureEditRects(editSlot)
  const progress = flightProgress(editFlights, editSlot)
  // 2. 清掉展示画布上可能残留的旧飞行 / CSS 进场动画，确保量到的是展示静止位置。
  cancelShowFlight(showSlot)
  finishCssAnimations((target) => showSlot.contains(target))
  // 3. 读取刚唤醒的展示画布各块的静止位置。
  const viewport = showSlot.querySelector<HTMLElement>('.react-flow__viewport')
  if (viewport === null) {
    if (editSlot !== null) editSlot.style.opacity = '0'
    cancelLanding(editSlot)
    hooks.onReveal(0)
    return
  }
  const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a || 1
  const boxes = [...showSlot.querySelectorAll<HTMLElement>('[data-box]')]
  let maxDist = 0
  const moves = boxes.map((box) => {
    const was = from.get(box.dataset.box ?? '')
    if (was === undefined) return { box, dx: null, dy: null, screenDist: 0 }
    const now = box.getBoundingClientRect()
    const offset = flightOffset(was, now, zoom)
    if (offset.screenDist > maxDist) maxDist = offset.screenDist
    return { box, dx: offset.dx, dy: offset.dy, screenDist: offset.screenDist }
  })
  // 4. 纯 WRITE 批次：启动展示卡片滑入、藏掉并清理编辑层、通知控制器揭开并重长连线。
  // 400 卡大图里编辑画布只挂视口附近的卡，未被编辑画布挂载的展示块（dx === null）保持原位直接显出，
  // 不为几百张视口外卡片额外创建透明度 WAAPI 动画。
  const duration = flightDuration(maxDist, progress)
  if (duration > 0) {
    const timing = { duration, easing: EASE_OUT, fill: 'backwards' as const }
    const anims: Animation[] = []
    let primary: Animation | null = null
    let primaryDist = -1
    for (const { box, dx, dy, screenDist } of moves) {
      if (dx === null || dy === null || screenDist < 0.5) continue
      const anim = box.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], timing)
      anims.push(anim)
      if (screenDist > primaryDist) {
        primaryDist = screenDist
        primary = anim
      }
    }
    if (anims.length > 0) showFlights.set(showSlot, { anims, primary })
  }
  if (editSlot !== null) editSlot.style.opacity = '0'
  cancelLanding(editSlot)
  hooks.onReveal(duration)
}

/** 切走或视图卸掉：收掉编辑画布没走完的飞行与计时。 */
export function cancelLanding(editSlot: HTMLElement | null): void {
  if (editSlot === null) return
  window.clearTimeout(pending.get(editSlot))
  window.cancelAnimationFrame(waiting.get(editSlot) ?? 0)
  waiting.delete(editSlot)
  dropFlight(editFlights, editSlot)
  editSlot.classList.remove(css.landWait, css.landFly, css.landEnd)
}

/** 收掉展示画布复用滑入时的动画。 */
export function cancelShowFlight(showSlot: HTMLElement | null): void {
  dropFlight(showFlights, showSlot)
}
