/**
 * dsh-workflow-lite — 选中底块的动效：列表里的选中底块滑过去（{@link ListThumb}）、
 * 单选组里的选中块滑过去并弹一下（{@link PickThumb}）。只动 `transform` / `opacity`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/thumb
 */

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '../kit/cx.ts'
import shared from '../kit/ui.module.css'
import { afterLayout, afterPaint, EASE_OUT, REDUCED } from './shared.ts'
import { swappedAt } from './swap.tsx'
import css from './thumb.module.css'

export interface Place {
  top: number
  left: number
  width: number
  height: number
  /** 选中的项暂时不在（比如正在改名换成了输入框行）：底块原地淡掉，回来时再从这里滑。 */
  hidden: boolean
}

/** `ListThumb` 驱动底块 DOM 所需的最小宿主能力（方便纯单测模拟时序，不依赖 jsdom）。 */
export interface ThumbHost<TNode = HTMLElement> {
  isConnected(node: TNode): boolean
  contains(node: TNode): boolean
  isLaidOut(node: TNode): boolean
  isListLaidOut(): boolean
  selected(): TNode | null
  closestRow(item: unknown): TNode | null
  placeOf(node: TNode): Place
  spots(): WeakMap<object, Place>
  paint(box: Place | null): void
  setLive(): void
  scheduleFrame(run: () => void): () => void
  afterPaint(run: () => void): () => void
  reducedMotion(): boolean
}

/**
 * `ListThumb` 的唯一状态机：统一掌管底块位置、行几何缓存与「按下预览」所有权。
 *
 * 为什么不把位置同时放在 React state 和命令式 `paint()` 里：
 * 两者并存时，任何一次列表重渲染、ResizeObserver 或画后重测都可能把 React 里的旧位置写回 DOM，
 * 冲掉刚按下时的预览位移（看起来就是乱跳或瞬间闪回旧行）。这里由同一份 `applied` 记录唯一真相，
 * 位置相同时零写入，绝不打断正在合成器上运行的 `transform` 过渡。
 */
export class ListThumbController<TNode extends object = HTMLElement> {
  private previewRow: TNode | null = null
  private applied: Place | null = null
  private live = false
  private cancelLive: (() => void) | null = null
  private glideTo: Place | null = null
  private spots: WeakMap<object, Place> | null = null
  private measured: string | null = null
  private arranged: string | null = null
  private cancelMeasure: (() => void) | null = null

  constructor(
    private readonly host: ThumbHost<TNode>,
    private readonly carryStore: Map<string, Place> = thumbCarry,
  ) {}

  dispose(): void {
    this.cancelLive?.()
    this.cancelLive = null
    this.cancelMeasure?.()
    this.cancelMeasure = null
    // StrictMode 双重挂载时 cancelLive 被清理掉但还没标成 live：清掉 applied，让第二次同步补排 setLive。
    if (!this.live) this.applied = null
  }

  private apply(next: Place | null): void {
    if (next === null) {
      if (this.applied === null) {
        this.host.paint(null)
        return
      }
      this.applied = null
      this.host.paint(null)
      return
    }
    if (this.applied !== null && samePlace(this.applied, next)) return
    this.applied = next
    this.host.paint(next)
    if (!next.hidden && !this.live && this.cancelLive === null) {
      this.cancelLive = this.host.scheduleFrame(() => {
        this.cancelLive = null
        this.live = true
        this.host.setLive()
        if (this.glideTo !== null) {
          const target = this.glideTo
          this.glideTo = null
          this.apply(target)
        }
      })
    }
  }

  private hide(): void {
    this.glideTo = null
    this.apply(this.applied === null ? null : { ...this.applied, hidden: true })
  }

  private activeTarget(): TNode | null {
    if (this.previewRow !== null) {
      if (this.host.isConnected(this.previewRow) && this.host.contains(this.previewRow)) {
        return this.previewRow
      }
      this.previewRow = null
    }
    return this.host.selected()
  }

  private spotOf(node: TNode): Place | null {
    const cached = this.spots?.get(node)
    if (cached !== undefined && (cached.width > 0 || cached.height > 0)) return cached
    if (!this.host.isLaidOut(node)) return null
    const fresh = this.host.placeOf(node)
    if (this.spots !== null && (fresh.width > 0 || fresh.height > 0)) this.spots.set(node, fresh)
    return fresh
  }

  private scheduleRemeasure(carry: string | undefined): void {
    this.cancelMeasure?.()
    this.cancelMeasure = this.host.afterPaint(() => {
      this.cancelMeasure = null
      if (!this.host.isListLaidOut()) return
      this.spots = this.host.spots()
      // 现取此刻的目标（预览中认预览行，否则认选中行），不沿用排期时闭包里的旧行。
      const active = this.activeTarget()
      if (active === null) return
      const real = this.spots.get(active)
      if (real === undefined || (real.width === 0 && real.height === 0)) return
      if (carry !== undefined) this.carryStore.set(carry, real)
      if (this.applied !== null && !this.applied.hidden) this.apply(real)
    })
  }

  syncLayout(params: {
    layout: string
    resized: number
    carry: string | undefined
    hasPick: boolean
  }): void {
    const { layout, resized, carry, hasPick } = params
    const shape = `${layout}|${String(resized)}|${carry ?? ''}`
    const arrangement = `${layout}|${carry ?? ''}`
    const reflowed = this.measured !== shape
    /*
     * 只有列表变宽变窄（出了滚动条、窗口缩放）时不作废量好的格子：先用上次的摆着，画完再量一遍。
     * 当场作废就要在提交里量（几十个 offsetWidth），大图上一百多毫秒，全卡在按下去那一下。
     */
    if (this.arranged !== arrangement) this.spots = null
    this.arranged = arrangement
    this.measured = shape
    // 常驻浮层（keepMounted）收起时是 display: none：绝不把 0×0 写进缓存、carry 或当前位置。
    if (!this.host.isListLaidOut()) {
      this.cancelMeasure?.()
      this.cancelMeasure = null
      return
    }
    const target = this.activeTarget()
    if (target === null) {
      this.hide()
      if (this.spots === null && hasPick) this.scheduleRemeasure(carry)
      return
    }
    const cached = this.spots?.get(target)
    const validCached =
      cached !== undefined && (cached.width > 0 || cached.height > 0) ? cached : undefined
    const from = carry === undefined ? undefined : this.carryStore.get(carry)
    // carry 重开时先用上次位置；真实几何画后再量，不在提交期逼整页重排。预览中直接认预览行，不借旧 carry。
    const next =
      validCached ?? (this.previewRow === null ? from : undefined) ?? this.host.placeOf(target)
    if (carry !== undefined && (next.width > 0 || next.height > 0)) {
      this.carryStore.set(carry, next)
    }
    if (this.applied === null) {
      if (from === undefined || from.top === next.top || this.host.reducedMotion()) {
        this.apply(next)
      } else {
        this.glideTo = next
        this.apply({ ...next, top: from.top })
      }
    } else {
      this.glideTo = null
      this.apply(next)
    }
    const remeasure =
      (validCached === undefined && (hasPick || from !== undefined)) ||
      (reflowed && validCached !== undefined)
    if (remeasure) this.scheduleRemeasure(carry)
  }

  syncPick(carry: string | undefined): void {
    if (!this.host.isListLaidOut()) return
    const item = this.host.selected()
    if (item === null) {
      if (this.previewRow === null) this.hide()
      return
    }
    if (this.previewRow !== null) {
      if (this.previewRow === item) {
        // 真选中追上了按下预览的那一行：无缝交接，位置不变，不打断过渡。
        this.previewRow = null
      } else if (this.host.isConnected(this.previewRow) && this.host.contains(this.previewRow)) {
        // 手快又点了更新的一行、真选中还在反映上一次结果：留住新的预览，别拉回去。
        return
      } else {
        this.previewRow = null
      }
    }
    const hadSpots = this.spots !== null
    const known = this.spotOf(item)
    if (known === null) return
    if (carry !== undefined) this.carryStore.set(carry, known)
    this.glideTo = null
    this.apply(known)
    if (!hadSpots) this.scheduleRemeasure(carry)
  }

  preview(item: unknown, carry: string | undefined): void {
    if (!this.host.isListLaidOut()) return
    const row = this.host.closestRow(item)
    if (row === null || !this.host.contains(row)) return
    const box = this.spotOf(row)
    if (box === null) return
    this.previewRow = row
    this.glideTo = null
    if (carry !== undefined) this.carryStore.set(carry, box)
    this.apply(box)
  }

  settle(carry: string | undefined): void {
    if (this.previewRow === null) return
    this.previewRow = null
    if (!this.host.isListLaidOut()) return
    const item = this.host.selected()
    if (item === null) {
      this.hide()
      return
    }
    const box = this.spotOf(item)
    if (box === null) return
    if (carry !== undefined) this.carryStore.set(carry, box)
    this.glideTo = null
    this.apply(box)
  }
}

/**
 * 选中底块：列表里 `data-selected="true"` 的那一项底下垫一块，换选中时滑过去（不是这块灭、那块亮）。
 * 放在列表的第一个子位置（列表要 `position: relative`）；项自己不再画选中底色。
 * `layout` 同 {@link useFlip}：选中项、列表内容变了才重新量。
 *
 * 列表是自己的父元素（不收外面的 ref）：外面那个 ref 在子组件的 layout effect 跑的时候还没挂上。
 *
 * `carry`：列表会整个卸掉又挂上（下拉每次打开都是新的一份）时，给个名字，
 * 新挂上的这块从上次停的地方滑到现在选中的那一项（没变就原地淡入），不是凭空出现在新位置。
 *
 * `pick`：选中的是哪一项，和 `layout`（各项怎么排）分开给时，只换选中不当场量：
 * 换选中的那次渲染里右栏整块换了内容，这时读 `offsetTop` 会逼浏览器当场把整页样式、排版算一遍（几十毫秒，
 * 控制台报 Forced reflow）。各项的位置在每次画完之后（版面已经算好，读是现成的）记一份，换选中时直接拿；
 * 画完再对一次，记的不对就挪过去。`layout` 变了、列表变宽变窄时照旧当场量。
 */
interface ListThumbProps {
  layout: string
  /** 选中的是哪一项（见上）；不给 = 选中算在 `layout` 里，变了就当场量。 */
  pick?: string
  className?: string
  carry?: string
  /** 列表所在槽位是否处于激活可见状态（常驻隐藏时跳过几何读取、不占测试锚点）。 */
  active?: boolean
}

export interface ListThumbHandle {
  /**
   * 指针按下一行：底块立刻挪到它底下。
   *
   * 不走 React：按下这一下要是先改状态，那次渲染（实例里整块右栏都可能跟着动）几十毫秒起步，
   * 块就排在这后面才动——手已经按下去了，块还停在原处，就是"不跟手"。这里直接写样式，
   * 这一次提交里只有底块的 transform，下一帧就能开始滑。
   *
   * 真选中跟上来那次（{@link ListThumb} 里按 `pick` 摆位置）会把这次预览收掉；
   * 没换成（点的那一行没开成）也由那一次把块摆回选中的位置。
   */
  preview(item: Element | null): void
  /**
   * 那次按下有没有换成：换成了这里就是新位置（摆了也不动），没换成（点的那一行没开成）
   * 把块摆回真选中那一行，别停在按过的那一行底下。
   */
  settle(): void
}

export const ListThumb = forwardRef<ListThumbHandle, ListThumbProps>(
  function ListThumb(props, handle): React.JSX.Element {
    const ref = useRef<HTMLSpanElement>(null)
    const carryRef = useRef(props.carry)
    carryRef.current = props.carry
    const active = props.active !== false
    const activeRef = useRef(active)
    activeRef.current = active
    /**
     * 列表是否已有非零尺寸：由 ResizeObserver 在排版之后、画之前被动写入（零强制重排），
     * 避免在 useLayoutEffect 里读 `list.offsetWidth` 逼浏览器当场把整个脏树算一遍。
     */
    const laidOutRef = useRef<boolean | null>(null)
    const resizeSeqRef = useRef(0)
    const hasPick = props.pick !== undefined
    const latestSync = useRef({ layout: props.layout, carry: props.carry, hasPick })
    latestSync.current = { layout: props.layout, carry: props.carry, hasPick }
    const controllerRef = useRef<ListThumbController | null>(null)
    if (controllerRef.current === null) {
      controllerRef.current = new ListThumbController(
        createDomThumbHost(ref, activeRef, laidOutRef),
      )
    }
    const controller = controllerRef.current
    /** 列表首次排版或宽窄变化：直接由 ResizeObserver 在画前同步底块，不再多走一轮 React 重渲染。 */
    useLayoutEffect(() => {
      const list = ref.current?.parentElement
      if (list == null || typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1]
        if (entry === undefined) return
        const visible = entry.contentRect.width > 0 || entry.contentRect.height > 0
        laidOutRef.current = visible
        if (!activeRef.current) return
        resizeSeqRef.current += 1
        controller.syncLayout({
          layout: latestSync.current.layout,
          resized: resizeSeqRef.current,
          carry: latestSync.current.carry,
          hasPick: latestSync.current.hasPick,
        })
      })
      observer.observe(list)
      return () => observer.disconnect()
    }, [controller])
    useLayoutEffect(() => () => controller.dispose(), [controller])
    // layout / carry / active 变了才同步布局。
    useLayoutEffect(() => {
      if (!active) return
      controller.syncLayout({
        layout: props.layout,
        resized: resizeSeqRef.current,
        carry: props.carry,
        hasPick,
      })
    }, [controller, props.layout, props.carry, hasPick, active])
    /*
     * 换选中：优先用上一次量好的格子挪过去，不逼重排；若还没量过则现量这一行并补记全表。
     */
    useLayoutEffect(() => {
      if (!active || props.pick === undefined) return
      controller.syncPick(props.carry)
    }, [controller, props.pick, props.carry, active])
    useImperativeHandle(
      handle,
      () => ({
        preview(item: Element | null): void {
          controller.preview(item, carryRef.current)
        },
        settle(): void {
          controller.settle(carryRef.current)
        },
      }),
      [controller],
    )
    return (
      <span
        ref={ref}
        aria-hidden="true"
        className={cx(shared.listThumb, props.className)}
        // 自己管位置（行内 transform），不参与列表的滑动：藏起来（display: none）时 offsetTop 会变，会被当成"挪了"。
        data-no-flip=""
        data-testid={active ? 'wl-list-thumb' : undefined}
        /*
         * 位置一律走 transform（横竖都在里面），且宽度、高度、transform、opacity、data-hidden、data-live
         * 全由 ListThumbController 单一维护，不通过 JSX style 反复回写，避免重渲染冲掉按下时的预览位移。
         */
        style={{ left: 0 }}
      />
    )
  },
)

function createDomThumbHost(
  ref: React.RefObject<HTMLSpanElement | null>,
  activeRef: React.RefObject<boolean>,
  laidOutRef: React.RefObject<boolean | null>,
): ThumbHost<HTMLElement> {
  const listOf = (): HTMLElement | null => ref.current?.parentElement ?? null
  return {
    isConnected: (node) => node.isConnected,
    contains: (node) => listOf()?.contains(node) === true,
    isLaidOut: (node) => node.offsetWidth > 0 || node.offsetHeight > 0,
    isListLaidOut: () => {
      if (activeRef.current === false) return false
      const list = listOf()
      if (list === null || list.closest('[hidden]') !== null) return false
      if (typeof ResizeObserver !== 'undefined') return laidOutRef.current === true
      return list.offsetWidth > 0 || list.offsetHeight > 0
    },
    selected: () => listOf()?.querySelector<HTMLElement>(SELECTED) ?? null,
    closestRow: (item) => {
      /*
       * 按下来的可能是行里面的按钮：量的是行（`data-selected` 那一层），不是按钮——
       * 按钮的 offsetTop 是相对行算的，照它摆会跑到列表顶上去。
       */
      const row = item instanceof Element ? item.closest('[data-selected]') : null
      return row instanceof HTMLElement ? row : null
    },
    placeOf,
    spots: () => {
      const list = listOf()
      return list === null ? new WeakMap() : spotsOf(list)
    },
    paint: (box) => paint(ref.current, box),
    setLive: () => {
      if (ref.current !== null) ref.current.dataset.live = 'true'
    },
    scheduleFrame: (run) => {
      const frame = requestAnimationFrame(run)
      return () => cancelAnimationFrame(frame)
    },
    afterPaint,
    reducedMotion: () => REDUCED?.matches === true,
  }
}

/** 把底块摆到 {@link Place}：唯一写入口（布局同步、换选中与按下预览都走这里）。 */
function paint(node: HTMLSpanElement | null, box: Place | null): void {
  if (node === null) return
  if (box === null) {
    node.dataset.hidden = 'true'
    node.style.opacity = '0'
    return
  }
  node.dataset.hidden = box.hidden ? 'true' : 'false'
  node.style.width = `${box.width}px`
  node.style.height = `${box.height}px`
  node.style.transform = `translate(${box.left}px, ${box.top}px)`
  node.style.opacity = box.hidden ? '0' : '1'
}

/** 选中的项：列表的直接子项，或分组块（`data-flip-group`，见 flip.ts）里的子项。 */
const SELECTED =
  ':scope > [data-selected="true"], :scope > [data-flip-group] > [data-selected="true"]'
/** 能选中的各项（带 `data-selected`，选没选中都算）。 */
const ITEMS = ':scope > [data-selected], :scope > [data-flip-group] > [data-selected]'

function placeOf(item: HTMLElement): Place {
  return {
    top: item.offsetTop,
    left: item.offsetLeft,
    width: item.offsetWidth,
    height: item.offsetHeight,
    hidden: false,
  }
}

function samePlace(a: Place, b: Place): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height &&
    a.hidden === b.hidden
  )
}

/** 列表里各项此刻的位置（画完之后调：版面已经算好，读不逼重排）。 */
function spotsOf(list: HTMLElement): WeakMap<Element, Place> {
  const spots = new WeakMap<Element, Place>()
  for (const item of list.querySelectorAll<HTMLElement>(ITEMS)) spots.set(item, placeOf(item))
  return spots
}

/** 各列表的选中底块上次停在哪儿（见 {@link ListThumb} 的 `carry`）。 */
const thumbCarry = new Map<string, Place>()

/** 选中块的位置、尺寸（相对单选组的内边距框）。 */
interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * 元素在 `group` 里的位置：沿 offsetParent 一路加到 group（group 要是定位元素）。
 * 不用 getBoundingClientRect：对话框正在缩放入场时量出来的是缩过的值。
 */
function boxIn(group: HTMLElement, element: HTMLElement): Box {
  let x = 0
  let y = 0
  let at: HTMLElement | null = element
  while (at !== null && at !== group) {
    x += at.offsetLeft
    y += at.offsetTop
    const parent: HTMLElement | null =
      at.offsetParent instanceof HTMLElement ? at.offsetParent : null
    if (parent !== null && parent !== group) {
      x += parent.clientLeft
      y += parent.clientTop
    }
    at = parent
  }
  return { x, y, w: element.offsetWidth, h: element.offsetHeight }
}

const PICK_MS = 320
/** 选中滑块换格的时长（弹簧要留出收住的时间）。 */
const SLIDE_MS = 420

/** 视图根上的 `--wl-spring` 令牌（`linear()` 采样的弹簧，或老内核上的贝塞尔），读不到退回缓出。 */
function springOf(element: Element): string {
  return getComputedStyle(element).getPropertyValue('--wl-spring').trim() || EASE_OUT
}
/** 新选中那项里的小图标弹一下：稍微冲过头再落定。 */
const POP_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)'

/** 选中项里带 `data-pick-pop` 的小图标从小弹到原大（属性值是起始大小，空 = 0.55；文字用 0.9 左右）。 */
function popIn(item: HTMLElement): void {
  for (const mark of item.querySelectorAll<HTMLElement>('[data-pick-pop]')) {
    const from = Number(mark.dataset.pickPop) || 0.55
    mark.animate([{ transform: `scale(${from})` }, { transform: 'none' }], {
      duration: 380,
      easing: POP_EASE,
    })
  }
}

/**
 * 选中块跨"重新挂载"接着滑：整个单选组随面板一起卸掉又挂上时（实例右栏的「运行 / 编辑」切换：
 * 两个面各带一份标题栏），卸掉前记下块停在哪、选的是什么，新挂上的那份从那里滑过去。
 */
const carried = new Map<string, { box: Box; layout: string; time: number }>()

/**
 * 单选组的选中块：放在组里（组要 `position: relative`），垫在 `aria-checked="true"` 的那一项下面；
 * 换选中时从旧的一项滑到新的一项（横竖都行，宽窄不同时一边滑一边变宽变窄），不是这块灭、那块亮。
 *
 * 只动 transform：块先摆到新位置（改一次 left / top / 宽高），再从"看上去还在旧位置"的
 * `translate + scale` 放回原样（FLIP）。半路上又换了，从它此刻的样子接着滑。
 *
 * - `part`：垫在选中项里面的某一块下面（主题卡只框缩略图），给选择器；
 * - `tone`：块有几种颜色（状态色）时每种叠一层，换色时交叉淡过去（只动 opacity），不是颜色瞬切；
 *   `attr` 是层上用来挑颜色的属性名，`className` 画每一层的样子。
 *
 * 没有选中项时原地淡掉；再选中时在新位置淡入、略放大。新选中项里带 `data-pick-pop` 的图标弹一下。
 */
export function PickThumb(props: {
  /** 选中值、各项变了才重新量：调用方把它们拼成一串。 */
  layout: string
  part?: string
  /**
   * 哪一项是选中的：相对单选组的选择器，默认 `:scope > [aria-checked="true"]`。
   * 选中的不是直接子元素时写后代选择器（`[data-active="true"]`）；别用 `data-on`，块自己带着它。
   */
  item?: string
  className?: string
  /** 单选组会跟着面板一起卸掉重挂时给个名字（两份用同一个），块跨重挂接着滑，见 {@link carried}。 */
  carry?: string
  tone?: {
    list: readonly string[]
    on: string | null | undefined
    attr: string
    className?: string
    /** 各层自己的样式（颜色不在样式表里、按选项给的时候）。 */
    style?: (name: string) => React.CSSProperties | undefined
  }
}): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  /** 上一次摆到哪儿。 */
  const at = useRef<Box | null>(null)
  const running = useRef<Animation | null>(null)
  /** 上一次的 `layout`：只有它变了才放动画（组变宽变窄只重新摆）。 */
  const seen = useRef<string | null>(null)
  const [resized, setResized] = useState(0)
  useLayoutEffect(() => {
    const group = ref.current?.parentElement
    if (group == null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setResized((n) => n + 1))
    observer.observe(group)
    return () => observer.disconnect()
  }, [])
  const { layout, part, carry, item: match = ':scope > [aria-checked="true"]' } = props
  // 卸掉时记下块停在哪（半路上的话是此刻的位置）。
  useLayoutEffect(() => {
    const thumb = ref.current
    return () => {
      if (carry === undefined || thumb == null || at.current === null || seen.current === null) {
        return
      }
      let box = at.current
      if (running.current?.playState === 'running') {
        const m = new DOMMatrixReadOnly(getComputedStyle(thumb).transform)
        box = { x: box.x + m.e, y: box.y + m.f, w: box.w * m.a, h: box.h * m.d }
      }
      carried.set(carry, { box, layout: seen.current, time: performance.now() })
    }
  }, [carry])
  // layout / part / resized 变了才量；放到本帧排版后、画前（afterLayout），不把提交期脏树逼成同步整页重排。
  useLayoutEffect(() => {
    const thumb = ref.current
    const group = thumb?.parentElement
    if (thumb == null || group == null) return
    if (seen.current === null && carry !== undefined) {
      // 刚挂上：同一帧里卸掉的那份留了话，就从它停的地方接着滑。
      const last = carried.get(carry)
      carried.delete(carry)
      if (last !== undefined && performance.now() - last.time < 50) {
        at.current = last.box
        seen.current = last.layout
        thumb.dataset.on = 'true'
      }
    }
    const changed = seen.current !== null && seen.current !== layout
    seen.current = layout
    let liveFrame = 0
    const cancelMeasure = afterLayout(group, () => {
      if (!thumb.isConnected || !group.isConnected) return
      const item = group.querySelector<HTMLElement>(match)
      const target =
        item === null ? null : part === undefined ? item : item.querySelector<HTMLElement>(part)
      if (target === null) {
        thumb.dataset.on = 'false'
        return
      }
      const next = boxIn(group, target)
      const shown = thumb.dataset.on === 'true'
      let from = at.current
      const was = running.current
      // 只是被叫来重新量（比如刚挂上时 ResizeObserver 的第一次回调）、位置没变：别打断正在滑的这一下。
      if (
        !changed &&
        was !== null &&
        from !== null &&
        Math.abs(from.x - next.x) < 0.5 &&
        Math.abs(from.y - next.y) < 0.5 &&
        Math.abs(from.w - next.w) < 0.5 &&
        Math.abs(from.h - next.h) < 0.5
      ) {
        return
      }
      if (was !== null && was.playState === 'running' && from !== null) {
        // 半路上：读动画此刻的值（不是起点）。
        const m = new DOMMatrixReadOnly(getComputedStyle(thumb).transform)
        from = { x: from.x + m.e, y: from.y + m.f, w: from.w * m.a, h: from.h * m.d }
      }
      was?.cancel()
      running.current = null
      Object.assign(thumb.style, {
        left: `${next.x}px`,
        top: `${next.y}px`,
        width: `${next.w}px`,
        height: `${next.h}px`,
      })
      at.current = next
      thumb.dataset.on = 'true'
      if (thumb.dataset.live !== 'true') {
        // 第一次摆好之前不带过渡：打开时不从无到有淡一下。
        liveFrame = requestAnimationFrame(() => {
          thumb.dataset.live = 'true'
        })
      }
      // 右栏整块换了内容（换了一个步骤）：选中项跟着内容一起换过来，不单独滑。
      if (
        !changed ||
        REDUCED?.matches === true ||
        performance.now() - swappedAt < 80 ||
        next.w <= 0 ||
        next.h <= 0
      ) {
        return
      }
      if (!shown || from === null) {
        // 从没选中到选中：在新位置略放大、淡入（淡入是 CSS 的 opacity 过渡）。
        running.current = thumb.animate(
          [
            { transform: `translate(${next.w * 0.04}px, ${next.h * 0.04}px) scale(0.92)` },
            { transform: 'none' },
          ],
          { duration: PICK_MS, easing: EASE_OUT },
        )
        if (item !== null) popIn(item)
        return
      }
      const dx = from.x - next.x
      const dy = from.y - next.y
      const sx = from.w / next.w
      const sy = from.h / next.h
      if (
        Math.abs(dx) < 0.5 &&
        Math.abs(dy) < 0.5 &&
        Math.abs(sx - 1) < 0.01 &&
        Math.abs(sy - 1) < 0.01
      ) {
        return
      }
      // 滑块换格：弹簧（--wl-spring，读自视图根的令牌，老内核上是贝塞尔），到位略过冲再收住。
      running.current = thumb.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: 'none' }],
        { duration: SLIDE_MS, easing: springOf(thumb) },
      )
      if (item !== null) popIn(item)
    })
    return () => {
      cancelMeasure()
      cancelAnimationFrame(liveFrame)
    }
  }, [layout, part, match, resized, carry])
  const { tone } = props
  return (
    <span ref={ref} aria-hidden="true" className={cx(css.pickThumb, props.className)}>
      {tone?.list.map((name) => (
        <span
          key={name}
          className={cx(css.pickTone, tone.className)}
          style={tone.style?.(name)}
          data-on={name === tone.on}
          {...{ [tone.attr]: name }}
        />
      ))}
    </span>
  )
}
