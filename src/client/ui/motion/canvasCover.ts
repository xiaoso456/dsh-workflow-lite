/**
 * dsh-workflow-lite — 换画布时盖住新画布还没摆好的那几帧：旧画布此刻的样子复制一份（静态 DOM，不归 React 管）
 * 原地盖着，新画布在底下摆好视口、量完卡片、重新走完线，再露出来。两种换法，揭开的方式不同：
 *
 * - `mode`（切编辑 / 展示）：新卡片的起点就是旧画布上同一张卡的位置，新画布露出来的那一帧直接揭掉，接得上：
 *   进展示时由展示画布摆好视口、露出场景的那次提交里揭（ShowCanvas）；回编辑时由卡片开始飞回来的那一刻揭（flyBack.ts）。
 * - `switch`（切工作流、切实例）：两张图没有对应关系。新画布在副本底下整层藏着（画布上的点照常露着），
 *   摆完后副本淡出、略放大，新画布淡入、从略小长到原大，整张图只交叉淡一次；
 *   卡片、线自己的入场在藏着时已经放过，露出来时直接放完，不再各自淡入、放大。
 *   新的一份迟迟不来（大图）时，副本过一会儿压暗，表示还在读。
 *
 * 揭开的一方只管说「我摆好了」（{@link uncoverCanvas}），怎么揭由盖的时候定。
 * 副本不带画布底下的点（新画布自己的点在下面），iframe 换成空块（见 {@link ghostClone}）。
 * 一直没揭（新画布出错、没东西可摆）时自己撤掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/canvasCover
 */

import { ghostClone } from '../kit/ghost.ts'
import css from './canvasCover.module.css'
import { finishCssAnimations, REDUCED } from './shared.ts'

/** 编辑、展示两种画布的外层。 */
const CANVAS = '[data-testid="wl-canvas"], [data-testid="wl-show"]'
const COVER = 'data-canvas-cover'
/** 揭开时正在淡出的副本：再换一次时不接着用它（它已经半透明了），另盖一张。 */
const LEAVING = 'data-canvas-leaving'

export type CoverKind = 'mode' | 'switch'

/** 新画布一直没露出来时最多盖多久（切工作流要等读文件、大图要排很久，等得长一些）。 */
const COVER_MAX_MS: Record<CoverKind, number> = { mode: 1500, switch: 6000 }
/** 切换等了这么久新的还没摆好：副本压暗，表示还在读（平常切一次约半秒，不到这么久）。 */
const DIM_AFTER_MS = 700
const DIM_OPACITY = 0.45
/** 等卡片量完连接点最多等多久，过了就不等了。 */
const MEASURE_MAX_MS = 600
/**
 * 交叉淡入淡出：旧的先走、很快淡掉（略放大），新的晚一点起、从略小长到原大。
 * 两张图都半透明叠在一起的那段很糊，所以错开：新的起来时旧的已经淡得差不多了。
 */
const IN_MS = 260
const IN_DELAY_MS = 70
const OUT_MS = 140
/**
 * 切换用的幕布：一层纯底色在开切时盖上来、新图铺好后淡掉。
 * 不复制旧画布——复制一份要把整棵画布的布局重做一遍（400 张卡约 500ms），
 * 那才是切换里最贵的一步；幕布只有一个元素。
 */
const VEIL_IN_MS = 110
const VEIL_OUT_MS = 200
const IN_SCALE = 0.985
const OUT_SCALE = 1.01
const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

interface CoverState {
  kind: CoverKind
  timer: number
  /** 压暗的那段动画（揭开时从它此刻的透明度接着淡出）。 */
  dim: Animation | null
  /** 揭开前等卡片量完、等走线重算的那几帧。 */
  frame: number
}

const covers = new WeakMap<Element, CoverState>()

/** 只登记本模块给 renderer 加的淡入；切换时直接取消，不再枚举页面上的动画。 */
export interface RendererFade {
  readonly finished: Promise<unknown>
  cancel(): void
}

export class RendererFadeRegistry {
  private readonly fades = new WeakMap<object, RendererFade>()

  track(renderer: object | null, fade: RendererFade | null): void {
    if (renderer === null) return
    if (fade === null) {
      this.cancel(renderer)
      return
    }
    this.cancel(renderer)
    this.fades.set(renderer, fade)
    const clear = (): void => {
      if (this.fades.get(renderer) === fade) this.fades.delete(renderer)
    }
    fade.finished.then(clear, clear)
  }

  cancel(renderer: object | null): void {
    if (renderer === null) return
    const fade = this.fades.get(renderer)
    if (fade === undefined) return
    this.fades.delete(renderer)
    fade.cancel()
  }
}

const rendererFades = new RendererFadeRegistry()

/**
 * 正盖着的幕布（换图还没揭）：给别处读「画布这会儿不能算数」用。
 * 换图期间指针底下的东西会被整批换掉、页面短暂接不到点击，凡是靠指针位置做的判断都得先让开。
 */
const liveCovers = new Set<Element>()
const coverWatchers = new Set<() => void>()

/** 画布还没换好（幕布还盖着）。 */
export function canvasSwitching(): boolean {
  return liveCovers.size > 0
}

/** 订阅「换好了 / 又换了」：返回退订。 */
export function watchCanvasSwitching(watch: () => void): () => void {
  coverWatchers.add(watch)
  return () => {
    coverWatchers.delete(watch)
  }
}

function markCovered(node: Element): void {
  if (liveCovers.has(node)) return
  liveCovers.add(node)
  for (const watch of coverWatchers) watch()
}

function markSettled(node: Element): void {
  if (!liveCovers.delete(node)) return
  for (const watch of coverWatchers) watch()
}

/**
 * 换画布之前调用，按换法盖住画布：
 *
 * - `mode`（切编辑 / 展示）：把现在的画布复制一份盖着，旧图的卡片位置和新图对得上，揭开时接得紧；
 * - `switch`（切工作流、切实例）：只盖一层纯底色。复制旧画布要把整棵画布的布局重做一遍（400 张卡约 500ms），
 *   而这两张图本来就没有对应关系，留旧图没有意义——幕布只花一个元素的代价。
 *
 * 上一次的盖层还盖着（新画布还没露出来就又换了）时留着它，只把盖法升到 `switch`。
 */
export function coverCanvas(root: HTMLElement | null, kind: CoverKind = 'mode'): void {
  if (kind === 'switch' && REDUCED?.matches === true) return
  const canvas = root?.querySelector<HTMLElement>(CANVAS)
  const layer = canvas?.parentElement
  if (canvas === null || canvas === undefined || layer === null || layer === undefined) return
  let cover = layer.querySelector<HTMLElement>(`:scope > [${COVER}]:not([${LEAVING}])`)
  if (cover === null) cover = kind === 'switch' ? placeVeil(layer) : placeGhost(layer, canvas)
  const node = cover
  const was = covers.get(node)
  if (was !== undefined) {
    window.clearTimeout(was.timer)
    window.cancelAnimationFrame(was.frame)
  }
  const next: CoverState = {
    kind: was?.kind === 'switch' ? 'switch' : kind,
    timer: 0,
    dim: was?.dim ?? null,
    frame: 0,
  }
  if (next.kind === 'switch') {
    // 底下的画布换成新的一份之前就藏起来（正在淡入的那一份也停下、藏回去）。
    rendererFades.cancel(liveRenderer(layer))
    layer.classList.add(css.switching)
    // 幕布是一整层底色，压暗没有意义；只有旧画布的副本才需要"还在读"的提示。
    if (node.dataset.veil !== '1') {
      next.dim ??= node.animate([{ opacity: 1 }, { opacity: DIM_OPACITY }], {
        duration: 240,
        delay: DIM_AFTER_MS,
        easing: 'linear',
        fill: 'forwards',
      })
    }
  }
  next.timer = window.setTimeout(() => reveal(layer, node, next), COVER_MAX_MS[next.kind])
  covers.set(node, next)
}

/** 纯底色幕布：铺满画布层，淡上来盖住换图的那一下。 */
function placeVeil(layer: Element): HTMLElement {
  const node = document.createElement('div')
  node.className = css.veil
  node.dataset.veil = '1'
  node.setAttribute(COVER, '')
  node.setAttribute('aria-hidden', 'true')
  node.style.opacity = '0'
  layer.appendChild(node)
  markCovered(node)
  node.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: VEIL_IN_MS,
    easing: 'linear',
    fill: 'forwards',
  })
  return node
}

/** 旧画布的副本：切编辑 / 展示时用，旧图的卡片位置就是新图的起点。 */
function placeGhost(layer: Element, canvas: HTMLElement): HTMLElement {
  const ghost = ghostClone(canvas)
  ghost.node.querySelector('.react-flow__background')?.remove()
  ghost.node.setAttribute(COVER, '')
  ghost.node.style.zIndex = '1'
  ghost.place(layer)
  markCovered(ghost.node)
  return ghost.node
}

/**
 * 新画布摆好了（视口定了）：揭掉 `root` 里盖着的副本。切编辑 / 展示的当场揭；
 * 切换的再等卡片量完连接点、线按量出来的尺寸重走一遍，然后交叉淡过去。
 */
export function uncoverCanvas(root: Element | null | undefined): void {
  if (root === null || root === undefined) return
  for (const cover of root.querySelectorAll<HTMLElement>(`[${COVER}]:not([${LEAVING}])`)) {
    const state = covers.get(cover)
    const layer = cover.parentElement
    if (state === undefined || layer === null) {
      markSettled(cover)
      cover.remove()
      continue
    }
    if (state.kind === 'mode') {
      reveal(layer, cover, state)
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

function liveRenderer(layer: Element): HTMLElement | null {
  return liveCanvas(layer)?.querySelector<HTMLElement>('.react-flow__renderer') ?? null
}

function reveal(layer: Element, cover: HTMLElement, state: CoverState): void {
  window.clearTimeout(state.timer)
  window.cancelAnimationFrame(state.frame)
  covers.delete(cover)
  if (state.kind === 'mode' || REDUCED?.matches === true) {
    layer.classList.remove(css.switching)
    markSettled(cover)
    cover.remove()
    return
  }
  const canvas = liveCanvas(layer)
  const renderer = liveRenderer(layer)
  // 藏着时卡片、线自己的入场已经放过了一截：直接放完，整张图只随这一层淡入。
  if (canvas !== null) finishCssAnimations((target) => canvas.contains(target))
  // 幕布：新图已经铺满、静止，画布直接露出来、幕布淡掉就行——不再交叉，也就没有中途发空的那一段。
  if (cover.dataset.veil === '1') {
    state.dim?.cancel()
    layer.classList.remove(css.switching)
    cover.setAttribute(LEAVING, '')
    const veil = cover.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: VEIL_OUT_MS,
      easing: EASE_OUT,
      fill: 'forwards',
    })
    const dropVeil = (): void => {
      markSettled(cover)
      cover.remove()
    }
    veil.finished.then(dropVeil, dropVeil)
    return
  }
  const from = state.dim === null ? 1 : Number(getComputedStyle(cover).opacity)
  state.dim?.cancel()
  cover.setAttribute(LEAVING, '')
  const out = cover.animate(
    [
      { opacity: from, transform: 'scale(1)' },
      { opacity: 0, transform: `scale(${OUT_SCALE})` },
    ],
    { duration: OUT_MS, easing: EASE_OUT, fill: 'forwards' },
  )
  const drop = (): void => {
    markSettled(cover)
    cover.remove()
  }
  out.finished.then(drop, drop)
  const fade = renderer?.animate(
    [
      { opacity: 0, transform: `scale(${IN_SCALE})` },
      { opacity: 1, transform: 'scale(1)' },
    ],
    { duration: IN_MS, delay: IN_DELAY_MS, easing: EASE_OUT, fill: 'backwards' },
  )
  rendererFades.track(renderer, fade ?? null)
  layer.classList.remove(css.switching)
}
