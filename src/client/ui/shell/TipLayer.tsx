/**
 * dsh-workflow-lite — 悬停提示：整个视图共用一个浮层。
 *
 * 元素上写 `data-wl-tip="…"` 就有提示，不用包组件、也不用加类名（不用原生 `title`：
 * 浏览器自带的提示样子、延迟都和插件对不上）。属性名带 `wl-`：别的插件有在整页上找 `data-tip` 弹自己提示的，
 * 用通用名会同一处冒出两个提示。
 *
 * - 视图里、弹窗层里（modalLayer.ts）带 `data-wl-tip` 的都算；浮层挂在弹窗层上，位置按它（和视图根一样大）算：
 *   不被滚动区、对话框裁掉，画布缩放时字号也不跟着变，弹出收起也不触发整页样式重算。
 * - 悬停一会儿或键盘聚焦才出来；刚收起一个又指向下一个时立刻出来，扫一排按钮不用每个都等。
 * - 文字比窗口还高、上下都放不下：放在空处大的一边，截到放得下为止，末尾淡出。
 * - 默认在元素正下方居中，下面放不下翻到上方，左右夹在视图里；长文字折行，`\n` 换行。
 *   窄栏里的短字配长提示（比如工作区名配完整路径）写 `data-wl-tip-align="start"`：和元素左边对齐、往右展开，不越出栏外。
 * - 提示就是元素本身的字、只在截断时才有用的，写 `data-wl-tip-overflow`：字放得下就不弹。
 * - 按下指针、滚动、滚轮、Esc 都收起；按过的那个元素在指针离开前不再弹，点完按钮不挡视线。
 * - `data-wl-tip` 变了（比如「复制路径」→「已复制」）跟着换字；元素没了就收起。
 * - 亮着时指向相邻的元素（扫一排工具按钮）：提示滑到新位置、换字，不先收再弹；
 *   中途划过按钮之间的空隙，稍等一下再收，接得上下一个。
 * - 提示里的字要拿来用的（地址这类），写 `data-wl-tip-hold`：指针能从元素挪进提示里，停在提示上不收，
 *   字能拖选、复制；在提示里按下、滚动都不收，离开提示再稍等一下才收。
 *   从元素往提示挪的路上（离开元素那一点和整个提示框围成的一片，连同两者之间的空隙）不收、也不换成路过元素的提示，
 *   走多慢、斜着走都行；半路停住不动一阵才收，走出这片再稍等一下才收（够绕回来）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/TipLayer
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ModalLayer } from './modalLayer.ts'
import css from './tipLayer.module.css'

/** 悬停多久才出来。 */
const OPEN_MS = 380
/** 收起后这么久之内指向下一个，立刻出来。 */
const WARM_MS = 400
/** 浮层与元素、视图边缘的间距。 */
const GAP = 8
/** 指针离开带提示的元素后，提示再留多久：这段时间里指向下一个就滑过去。 */
const LINGER_MS = 90
/** 指针离开能停留的提示、或往提示去的路上走偏了，多留一会儿：够挪回来。 */
const HOLD_LINGER_MS = 320
/** 往能停留的提示挪的路上停住不动，过这么久收起。 */
const STALL_MS = 700

interface Point {
  x: number
  y: number
}

interface Place {
  seq: number
  left: number
  top: number
  up: boolean
  glide: boolean
  /** 文字比空处还高时截到这个高度；放得下就是 `null`。 */
  clip: number | null
}

/** 收起时留下的影子：最后一次显示的字和位置。 */
interface Leaving {
  text: string
  left: number
  top: number
  up: boolean
  clip: number | null
}

/** 提示淡出的时长（和 tipLayer.module.css 的 tipOut 一致）。 */
const LEAVE_MS = 110

interface Shown {
  /** 每换一个元素加一：入场动画只在换元素时放。 */
  seq: number
  target: HTMLElement
  text: string
}

/** 指针 / 焦点所在处最近的、带非空提示的元素。 */
function tipOf(node: EventTarget | null, areas: readonly HTMLElement[]): HTMLElement | null {
  if (!(node instanceof Element)) return null
  const element = node.closest<HTMLElement>('[data-wl-tip]')
  if (element === null || !areas.some((area) => area.contains(element))) return null
  if ((element.dataset.wlTip ?? '') === '') return null
  if (element.dataset.wlTipOverflow !== undefined && !clipped(element)) return null
  return element
}

/** 这个元素的提示能不能停留（指针挪进去选字）。 */
function holds(element: HTMLElement | null): boolean {
  return element?.dataset.wlTipHold !== undefined
}

/**
 * 指针是不是正从元素（`from`）往提示里挪：在提示上；或在两者之间那条空隙里；
 * 或从元素朝提示那一侧离开、落在离开点和提示框围成的一片里（从离开点看过去提示框遮住的那一片，斜着走也算）。
 * 往反方向离开的不算。
 */
function heading(exit: Point, from: DOMRect, tip: DOMRect, at: Point): boolean {
  if (at.x >= tip.left && at.x <= tip.right && at.y >= tip.top && at.y <= tip.bottom) return true
  const below = tip.top + tip.bottom > from.top + from.bottom
  const near = below ? from.bottom : from.top
  const edge = below ? tip.top : tip.bottom
  const inGap =
    at.y >= Math.min(near, edge) - 2 &&
    at.y <= Math.max(near, edge) + 2 &&
    at.x >= Math.min(from.left, tip.left) &&
    at.x <= Math.max(from.right, tip.right)
  if (inGap) return true
  const towardTip = below ? exit.y >= from.top : exit.y <= from.bottom
  if (!towardTip) return false
  const corners: Point[] = [
    { x: tip.left, y: tip.top },
    { x: tip.right, y: tip.top },
    { x: tip.right, y: tip.bottom },
    { x: tip.left, y: tip.bottom },
  ]
  // 离开点和提示框的凸包 = 离开点到提示框每条边的三角之并。
  return corners.some((corner, i) => inTriangle(at, exit, corner, corners[(i + 1) % 4] as Point))
}

function inTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
  const cross = (o: Point, u: Point, v: Point): number =>
    (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x)
  const d1 = cross(p, a, b)
  const d2 = cross(p, b, c)
  const d3 = cross(p, c, a)
  const negative = d1 < 0 || d2 < 0 || d3 < 0
  const positive = d1 > 0 || d2 > 0 || d3 > 0
  return !(negative && positive)
}

/** 元素里的字有没有被截掉（放不下、出了省略号）。 */
function clipped(element: HTMLElement): boolean {
  // 会原地换字的（SwapText），省略号打在它里面那层上。
  const texts = element.querySelectorAll<HTMLElement>(':scope > [data-swap-text] > [data-swap-now]')
  return [element, ...texts].some(
    (one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight,
  )
}

export function TipLayer(props: {
  /** 视图根。 */
  root: HTMLElement | null
  /** 弹窗层：弹窗里的提示也归这里管，提示本身挂在它给提示的格子里。 */
  layer: ModalLayer | null
}): React.ReactNode {
  const { root } = props
  const layer = props.layer?.root ?? null
  const tips = props.layer?.tips ?? null
  const [shown, setShown] = useState<Shown | null>(null)
  /** 按下收起的提示直接消失、不留淡出的影子（点击常常紧跟着弹出别的东西，影子会晚一拍冒出来闪一下）。 */
  const pressed = useRef(false)
  /**
   * 量好的位置。`seq` 记是给哪一次弹出量的：新弹出的提示拿不到上一个的位置。
   * `glide`：这一次弹出之前已经摆好过（是从上一个元素移过来的），换位置时滑过去；
   * 刚弹出那一下不滑——不然会从左上角（还没量时的 0, 0）滑进来。
   */
  const [place, setPlace] = useState<Place | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (root === null || layer === null) return
    const areas = [root, layer]
    let timer = 0
    let seq = 0
    /** 正显示或等着显示的元素。 */
    let current: HTMLElement | null = null
    let visible = false
    let hiddenAt = Number.NEGATIVE_INFINITY
    /** 刚按过的元素：指针离开它之前不弹。 */
    let muted: HTMLElement | null = null
    /** 正显示着的提示是谁的（指针划到空处时 `current` 已经空了，提示还亮着）。 */
    let owner: HTMLElement | null = null
    /** 在能停留的提示里按下、正在拖选字：松开之前不收。 */
    let selecting = false
    /** 指针离开能停留的元素时在哪；正往提示里挪时有值，挪到了、回来了、走岔了就清掉。 */
    let exit: Point | null = null
    /** 指针在能停留的提示上：离开时多留一会儿，够挪回元素。 */
    let onTip = false
    const inTip = (node: EventTarget | null): boolean =>
      node instanceof Node && tipRef.current?.contains(node) === true

    const watch = new MutationObserver(() => {
      if (current === null || !visible) return
      const target = current
      const text = target.dataset.wlTip ?? ''
      if (!target.isConnected || text === '') hide()
      else setShown((was) => (was === null || was.text === text ? was : { ...was, text }))
    })

    function hide(): void {
      window.clearTimeout(timer)
      if (visible) hiddenAt = performance.now()
      visible = false
      current = null
      owner = null
      selecting = false
      exit = null
      onTip = false
      watch.disconnect()
      setShown(null)
    }
    function show(target: HTMLElement): void {
      visible = true
      owner = target
      seq += 1
      setShown({ seq, target, text: target.dataset.wlTip ?? '' })
      for (const area of areas) {
        watch.observe(area, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-wl-tip'],
        })
      }
    }
    /** `fromTip`：指针刚离开能停留的提示。 */
    function aim(target: HTMLElement | null, fromTip = false): void {
      if (target === current) return
      window.clearTimeout(timer)
      if (visible) {
        current = target
        // 亮着：指向别的就滑过去；指向空处稍等再收。
        if (target === null) {
          timer = window.setTimeout(hide, fromTip ? HOLD_LINGER_MS : LINGER_MS)
        } else {
          owner = target
          setShown({ seq, target, text: target.dataset.wlTip ?? '' })
        }
        return
      }
      const warm = performance.now() - hiddenAt < WARM_MS
      hide()
      if (target === null) return
      current = target
      if (warm) show(target)
      else timer = window.setTimeout(() => show(target), OPEN_MS)
    }

    /** 指针正往能停留的提示里挪：留着；停住不动一阵才收。 */
    function enRoute(event: PointerEvent): boolean {
      const tip = tipRef.current
      if (exit === null || !visible || tip === null || owner === null) return false
      const at = { x: event.clientX, y: event.clientY }
      if (!heading(exit, owner.getBoundingClientRect(), tip.getBoundingClientRect(), at)) {
        exit = null
        return false
      }
      window.clearTimeout(timer)
      current = null
      timer = window.setTimeout(hide, STALL_MS)
      return true
    }
    function pointAt(node: EventTarget | null, fromTip = false): void {
      const target = tipOf(node, areas)
      if (target !== muted) muted = null
      aim(target === muted ? null : target, fromTip)
    }

    const onOver = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || selecting) return
      // 挪进了能停留的提示：留着，算还指着原来的元素。
      if (visible && holds(owner) && inTip(event.target)) {
        exit = null
        onTip = true
        window.clearTimeout(timer)
        current = owner
        return
      }
      const fromTip = onTip
      onTip = false
      const target = tipOf(event.target, areas)
      if (exit !== null && target !== owner && enRoute(event)) return
      exit = null
      pointAt(event.target, fromTip)
    }
    /** 往提示挪的路上：走出那片就按指针下的元素照常处理（多半是收起或换成别的提示）。 */
    const onMove = (event: PointerEvent): void => {
      if (exit === null || selecting || event.pointerType === 'touch') return
      if (enRoute(event)) return
      window.clearTimeout(timer)
      if (tipOf(event.target, areas) === null) timer = window.setTimeout(hide, HOLD_LINGER_MS)
      else pointAt(event.target)
    }
    const onOut = (event: PointerEvent): void => {
      if (selecting) return
      const next = event.relatedTarget
      // 离开能停留的元素（不是挪进它自己的子元素、也不是直接进了提示）：记下离开点，看是不是往提示里去。
      if (
        visible &&
        owner !== null &&
        holds(owner) &&
        event.target instanceof Node &&
        owner.contains(event.target) &&
        !(next instanceof Node && owner.contains(next)) &&
        !inTip(next)
      ) {
        exit = { x: event.clientX, y: event.clientY }
      }
      if (!(next instanceof Node) || !areas.some((area) => area.contains(next))) {
        muted = null
        aim(null, onTip)
      }
    }
    const onDown = (event: PointerEvent): void => {
      if (inTip(event.target)) {
        selecting = true
        return
      }
      muted = tipOf(event.target, areas)
      pressed.current = true
      hide()
    }
    const onFocusIn = (event: FocusEvent): void => {
      const target = tipOf(event.target, areas)
      if (target !== null && target === event.target && target !== muted) {
        if (target.matches(':focus-visible')) aim(target)
      }
    }
    const onFocusOut = (event: FocusEvent): void => {
      if (event.target === current) aim(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') hide()
    }
    const onUp = (): void => {
      selecting = false
    }
    /** 滚动、滚轮收起提示，提示自己里面的除外（能停留的提示截断了也能滚着看）。 */
    const onScroll = (event: Event): void => {
      if (!inTip(event.target)) hide()
    }

    for (const area of areas) {
      area.addEventListener('pointerover', onOver)
      area.addEventListener('pointerout', onOut)
      area.addEventListener('pointermove', onMove)
      area.addEventListener('pointerdown', onDown, true)
      area.addEventListener('focusin', onFocusIn)
      area.addEventListener('focusout', onFocusOut)
      area.addEventListener('keydown', onKey, true)
      area.addEventListener('scroll', onScroll, true)
      area.addEventListener('wheel', onScroll, { capture: true, passive: true })
    }
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer)
      watch.disconnect()
      for (const area of areas) {
        area.removeEventListener('pointerover', onOver)
        area.removeEventListener('pointerout', onOut)
        area.removeEventListener('pointermove', onMove)
        area.removeEventListener('pointerdown', onDown, true)
        area.removeEventListener('focusin', onFocusIn)
        area.removeEventListener('focusout', onFocusOut)
        area.removeEventListener('keydown', onKey, true)
        area.removeEventListener('scroll', onScroll, true)
        area.removeEventListener('wheel', onScroll, { capture: true })
      }
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('blur', hide)
    }
  }, [root, layer])

  useLayoutEffect(() => {
    const tip = tipRef.current
    if (shown === null || layer === null || tip === null) {
      setPlace(null)
      return
    }
    const box = shown.target.getBoundingClientRect()
    const area = layer.getBoundingClientRect()
    const width = tip.offsetWidth
    // `scrollHeight`：上一次截过的话 `offsetHeight` 是截后的，这里要量全文有多高。
    const height = tip.scrollHeight
    const start =
      shown.target.dataset.wlTipAlign === 'start'
        ? box.left - area.left
        : box.left + box.width / 2 - area.left - width / 2
    const left = Math.max(GAP, Math.min(start, area.width - width - GAP))
    const below = box.bottom - area.top + GAP
    const roomBelow = area.height - GAP - below
    const roomAbove = box.top - area.top - GAP - GAP
    // 下面放得下就在下面；不然上面放得下就在上面；都放不下取空处大的一边、截到放得下。
    const up = height > roomBelow && (height <= roomAbove || roomAbove > roomBelow)
    const room = Math.max(up ? roomAbove : roomBelow, 0)
    const clip = height > room ? room : null
    const top = up ? box.top - area.top - GAP - (clip ?? height) : below
    const seq = shown.seq
    setPlace((was) => ({ seq, left, top, up, clip, glide: was?.seq === seq }))
  }, [shown, layer])

  // 收起：留一个不接指针、没有 testid 的影子原地淡出（和出来时对称），弹出新的提示就立刻收掉影子。
  const resting = useRef<Leaving | null>(null)
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  const gone = shown === null
  useEffect(() => {
    if (!gone) {
      pressed.current = false
      setLeaving(null)
      return
    }
    if (pressed.current) {
      pressed.current = false
      resting.current = null
      return
    }
    if (resting.current === null) return
    setLeaving(resting.current)
    resting.current = null
    const id = window.setTimeout(() => setLeaving(null), LEAVE_MS)
    return () => window.clearTimeout(id)
  }, [gone])

  if (shown === null || tips === null) {
    if (leaving === null || tips === null) return null
    return createPortal(
      <div
        className={css.tipSeat}
        aria-hidden="true"
        style={{ transform: `translate(${leaving.left}px, ${leaving.top}px)` }}
      >
        <div
          className={css.tipLayer}
          data-up={leaving.up}
          data-leaving="true"
          data-clipped={leaving.clip === null ? undefined : true}
          style={leaving.clip === null ? undefined : { maxHeight: leaving.clip }}
        >
          {leaving.text}
        </div>
      </div>,
      tips,
    )
  }
  // 只有给这一次量过的位置才算数：新弹出时（换了 seq）先藏着量，量好直接出现在原地；
  // 不然会带着上一个提示的位置（或者还没量时的左上角）滑过来。
  const placed = place !== null && place.seq === shown.seq ? place : null
  if (placed !== null) {
    resting.current = {
      text: shown.text,
      left: placed.left,
      top: placed.top,
      up: placed.up,
      clip: placed.clip,
    }
  }
  return createPortal(
    <div
      key={shown.seq}
      ref={tipRef}
      className={css.tipSeat}
      data-glide={placed?.glide === true}
      data-hold={holds(shown.target) || undefined}
      style={{
        transform: `translate(${placed?.left ?? 0}px, ${placed?.top ?? 0}px)`,
        // 第一帧还没量好位置：先藏着量尺寸，摆好了再出现。
        visibility: placed === null ? 'hidden' : 'visible',
      }}
    >
      <div
        className={css.tipLayer}
        role="tooltip"
        data-up={placed?.up === true}
        data-clipped={placed === null || placed.clip === null ? undefined : true}
        style={placed === null || placed.clip === null ? undefined : { maxHeight: placed.clip }}
        data-testid="wl-tip"
      >
        {shown.text}
      </div>
    </div>,
    tips,
  )
}
