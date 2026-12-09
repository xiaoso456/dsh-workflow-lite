/**
 * dsh-workflow-lite — 列表的动效：增删筛选时其余项滑到新位置（{@link useFlip}）、
 * 某一项展开收起时后面的项跟着滑（{@link useResizeFlip}）、面包屑从右端增减（{@link useTrail}）。
 *
 * 守 `ui.module.css` 开头那条规矩：只动 `transform` / `opacity`，交给合成器。
 * JS 只在列表内容变了的那一次渲染里读一遍各项的 `offsetTop`，动画本身不占主线程
 * （CSS transition / Web Animations 的 transform 都在合成器上跑）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/flip
 */

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { type Ghost, ghostClone } from '../kit/ghost.ts'
import { isCanvasMoving, whenStill } from './canvasMoving.ts'
import {
  afterLayout,
  afterPaint,
  EASE,
  EASE_OUT,
  fadeAway,
  leaving,
  REDUCED,
  seen,
} from './shared.ts'
import { swappedAt } from './swap.tsx'

const FLIP_MS = 240

/** 正在滑的项：位置又变了时，从它此刻看上去的地方接着滑，不是先跳回上一次的起点。 */
const sliding = new WeakMap<HTMLElement, Animation>()

export function slideOffset(child: HTMLElement): readonly [number, number] {
  if (sliding.get(child)?.playState !== 'running') return [0, 0]
  const [across = 0, down = 0] = getComputedStyle(child).translate.split(' ').map(Number.parseFloat)
  return [across || 0, down || 0]
}

/**
 * 让一项看上去还在 `offset`（新位置之上多少像素）、`across`（新位置左边多少像素）的地方，再滑到新位置。
 * 纵向列表只有 `offset`；一排会折行的小件（时刻框）两个方向都有；图上的点（定时的「接下来 7 天」）只有 `across`。
 * 还在半路又变了，从此刻看上去的地方接着滑。
 *
 * 动的是单独的 `translate` 属性，不是 `transform`：它排在 `scale` / `transform` 外面，
 * 项自己的缩放（下一次的点放大一圈）不会把位移也放大，项自己的 transform（入场的小位移）也不会被盖掉。
 * `ms`：滑多久，缺省和列表一样；跟着别的动画一起动时（{@link useRowSlide} 跟着 useGlide）给它的时长。
 */
export function slide(child: HTMLElement, offset: number, across = 0, ms = FLIP_MS): void {
  const [currentX, currentY] = slideOffset(child)
  const fromX = across + currentX
  const fromY = offset + currentY
  slideFrom(child, fromY, fromX, ms)
}

export function slideFrom(
  child: HTMLElement,
  fromY: number,
  fromX: number,
  ms: number,
  delay = 0,
  easing = EASE,
): void {
  const running = sliding.get(child)
  if (running !== undefined) {
    running.cancel()
    child.style.removeProperty('z-index')
  }
  if (Math.abs(fromY) < 0.5 && Math.abs(fromX) < 0.5) return
  const anim = child.animate([{ translate: `${fromX}px ${fromY}px` }, { translate: '0 0' }], {
    duration: ms,
    easing,
    delay,
    fill: 'backwards',
  })
  sliding.set(child, anim)
  // 滑动的项盖在新出现 / 正在淡出的项上面（项有不透明底色时像帘子一样把它们盖住再露出来）：
  // 放完（或被下一次滑动接手）再还原。
  child.style.zIndex = '1'
  anim.addEventListener('finish', () => {
    if (sliding.get(child) === anim) child.style.removeProperty('z-index')
  })
}

const ENTER_MS = 240
/** 第一次挂上时各项错开多少、最多错开几项（再往后的和第 12 项一起出来）。 */
const STAGGER_MS = 22
const STAGGER_MAX = 12

/**
 * 列表里要跟着滑的项：带 `data-flip` 的直接子项；分组的列表一组包一块（`data-flip-group`，钉住的组标题
 * 只在自己那一组里钉着，下一组上来时被顶走），块里带 `data-flip` 的子项也算。
 */
function* flipItems(list: HTMLElement): Generator<HTMLElement> {
  for (const child of list.children) {
    if (!(child instanceof HTMLElement)) continue
    if (child.dataset.flip !== undefined) yield child
    else if (child.dataset.flipGroup !== undefined) {
      for (const inner of child.children) {
        if (inner instanceof HTMLElement && inner.dataset.flip !== undefined) yield inner
      }
    }
  }
}

/**
 * 不触发布局的快速隐藏判断（供提交期 `useLayoutEffect` 与紧随提交的 `MutationObserver` 使用）：
 * 绝不在脏 DOM 上读 `clientHeight / clientWidth`（否则会当场逼出整页 `:has()` 重排）。
 */
function hasHiddenAncestor(list: HTMLElement): boolean {
  return !list.isConnected || list.closest('[hidden], [data-hidden="true"]') !== null
}

/** 排版后（`ResizeObserver` / `rAF` / `afterLayout`）可用的完整隐藏判断。 */
function isHidden(list: HTMLElement): boolean {
  return hasHiddenAncestor(list) || (list.clientHeight === 0 && list.clientWidth === 0)
}

/** 列表里各项（{@link flipItems}）各在哪（按键），一次读完 `list.offsetTop` 不在循环里重复读。 */
function flipTops(list: HTMLElement): Map<string, number> {
  const tops = new Map<string, number>()
  const baseTop = list.offsetTop
  for (const child of flipItems(list)) {
    const top = child.offsetParent === list ? child.offsetTop : child.offsetTop - baseTop
    tops.set(child.dataset.flip ?? '', top)
  }
  return tops
}

/**
 * 列表里带 `data-flip`（值是项的键）的项（直接子项，或分组块里的子项，见 {@link flipItems}）：`layout`（各项的键连起来）变了，
 * 留下来的项从旧位置滑到新位置；`enter` 时新出现的项从左边淡入——第一次挂上时依次错开。
 * 键没变的项换了个样子（比如改名时换成输入框行）不算新项，不放入场。
 *
 * 钉在顶上的项（`position: sticky` 的分组标题）位置跟着滚动变：列表（或外面的滚动层）一滚，
 * 下一帧把各项的位置重新记一遍。不然拿滚动前记的位置比，点一下别的项（`layout` 变了、其实没挪），
 * 钉住的标题会被当成「挪了」从老远滑回来，滑的那一下顶上还露出底下的行。
 */
export function useFlip(
  ref: RefObject<HTMLElement | null>,
  layout: string,
  options: { enter?: boolean } = {},
): void {
  const tops = useRef<Map<string, number> | null>(null)
  const enter = options.enter === true
  useEffect(() => {
    const list = ref.current
    if (list === null) return
    let frame = 0
    const remember = (): void => {
      frame = 0
      if (tops.current !== null) tops.current = flipTops(list)
    }
    const onScroll = (event: Event): void => {
      // 滚的是列表自己或它外面的哪一层（文档本身也算）。
      if (frame !== 0 || !(event.target instanceof Node) || !event.target.contains(list)) return
      frame = requestAnimationFrame(remember)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      cancelAnimationFrame(frame)
    }
  }, [ref])
  // 只在列表内容变了时量（layout 就是为这个给的）。
  useLayoutEffect(() => {
    const list = ref.current
    if (list === null) return
    if (hasHiddenAncestor(list)) {
      tops.current = null
      return
    }
    const first = tops.current === null
    const still = REDUCED?.matches === true
    if (first) {
      // 首次挂上没有旧位置可比：不在提交期读几百行 offsetTop（逼整页重排），
      // 只给首屏内前几项放错开入场，位置留到画完之后再记。
      if (enter && !still) {
        let index = 0
        for (const child of flipItems(list)) {
          if (index > STAGGER_MAX) break
          child.animate(
            [
              { opacity: 0, transform: 'translateX(-6px)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              duration: ENTER_MS,
              easing: EASE,
              delay: index * STAGGER_MS,
              fill: 'backwards',
            },
          )
          index += 1
        }
      }
      return afterPaint(() => {
        if (!isHidden(list)) tops.current = flipTops(list)
      })
    }
    const next = flipTops(list)
    if (!still) {
      // 读写彻底分离：第一轮只用算术判断可视区并读完正在滑的偏移，不逐项调 getBoundingClientRect，也不中途写样式。
      let band: ReturnType<typeof clipBand> | null = null
      let origin = 0
      const enters: HTMLElement[] = []
      const moves: { child: HTMLElement; fromY: number; fromX: number }[] = []
      for (const child of flipItems(list)) {
        const key = child.dataset.flip ?? ''
        const top = next.get(key) ?? 0
        const was = tops.current?.get(key)
        if (was === undefined) {
          if (enter && enters.length <= STAGGER_MAX) {
            if (band === null) {
              band = clipBand(list)
              origin = list.getBoundingClientRect().top - (isScroller(list) ? list.scrollTop : 0)
            }
            if (seen(band, origin + top, child.offsetHeight)) enters.push(child)
          }
        } else if (was !== top) {
          if (band === null) {
            band = clipBand(list)
            origin = list.getBoundingClientRect().top - (isScroller(list) ? list.scrollTop : 0)
          }
          const height = child.offsetHeight
          if (seen(band, origin + top, height) || seen(band, origin + was, height)) {
            const [currentX, currentY] = slideOffset(child)
            moves.push({ child, fromY: was - top + currentY, fromX: currentX })
          }
        }
      }
      // 第二轮只写动画。
      for (const child of enters) {
        child.animate(
          [
            { opacity: 0, transform: 'translateX(-6px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: ENTER_MS, easing: EASE, fill: 'backwards' },
        )
      }
      for (const move of moves) slideFrom(move.child, move.fromY, move.fromX, FLIP_MS)
    }
    tops.current = next
  }, [layout])
}

/** 最近的滚动 / 裁切祖先（或视口）在视口坐标里的上下边，各放宽 32px。 */
function clipBand(list: HTMLElement): [number, number] {
  let el: HTMLElement | null = list
  while (el !== null && el !== document.documentElement) {
    if (getComputedStyle(el).overflowY !== 'visible') {
      const box = el.getBoundingClientRect()
      return [box.top - 32, box.bottom + 32]
    }
    el = el.parentElement
  }
  return [-32, window.innerHeight + 32]
}

/** 列表自己就是滚动的那一层（项的位置要减去它滚走的部分才是视口里的位置）。 */
function isScroller(list: HTMLElement): boolean {
  return list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY !== 'visible'
}

/** 一项在列表里占的地方（相对列表的内边距框）：删掉后影子照这个摆回去。 */
interface Slot {
  top: number
  left: number
  width: number
  height: number
}

const LEAVE_MS = 180
/**
 * 一次增删超过这么多项就当成整份换了内容（进了另一个目录、换了一份清单），不逐项放退场 / 入场：
 * 成百上千项各留一个影子，每插一个都逼整页重算一遍样式（宿主页面有条 `:has` 规则），会卡上好几秒。
 */
const BULK_CHANGE = 24

/**
 * 删掉的几项：照各自被删前的样子复制一份，按原来的位置绝对定位放回列表，原地淡出、略缩，放完就删。
 * 影子先都做好、一起挂上，再一起放动画：中间不读样式，浏览器只重算一次。
 * 列表要是定位元素（`position: relative`），不然摆不回原处，就不放。
 */
function leaveAll(list: HTMLElement, gone: readonly (readonly [HTMLElement, Slot])[]): void {
  if (gone.length === 0 || getComputedStyle(list).position === 'static') return
  const ghosts = gone.map(([node, slot]) => ghostAt(node, slot))
  for (const ghost of ghosts) ghost.place(list)
  for (const ghost of ghosts) {
    const out = fadeAway(ghost.node, { opacity: 1, transform: 'none' }, 'scale(0.97)', LEAVE_MS)
    const drop = (): void => ghost.node.remove()
    out.finished.then(drop, drop)
  }
}

/** 一项的影子，摆在它原来的位置（还没挂上）。 */
function ghostAt(node: HTMLElement, slot: Slot): Ghost {
  const ghost = ghostClone(node)
  ghost.node.removeAttribute('data-flip')
  ghost.node.removeAttribute('data-selected')
  Object.assign(ghost.node.style, {
    position: 'absolute',
    top: `${slot.top}px`,
    left: `${slot.left}px`,
    width: `${slot.width}px`,
    height: `${slot.height}px`,
    margin: '0',
    boxSizing: 'border-box',
    // 压在滑动的项（z-index 1）下面：它们滑过时盖住淡出中的影子，不叠出重影。
    zIndex: '0',
  })
  leaving.add(ghost.node)
  return ghost
}

/** 新加的一项：从左边一点淡入（和 {@link useFlip} 的入场一样）。 */
function enterIn(child: Element): void {
  child.animate(
    [
      { opacity: 0, transform: 'translateX(-6px)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: ENTER_MS, easing: EASE, fill: 'backwards' },
  )
}

/**
 * 列表里有一项变高变矮（展开、收起、内容换了）或增删了项：它后面的项从旧位置滑到新位置。
 * 和 {@link useFlip} 一样只动 transform，不同的是不用给 `layout`——ResizeObserver 看着每一项，
 * 尺寸一变（布局之后、绘制之前）就比一遍各项的 `offsetTop`；项按元素本身认（React 按 key 留着同一个元素）。
 *
 * - `exit`：删掉的项留个影子原地淡出（见 {@link leaveAt}），列表要 `position: relative`；
 * - `enter`：新加的项从左边淡入（项自己带入场动画的不用开）。
 *
 * 返回一个回调 ref，挂到列表上（列表可以晚挂上、可以换）。项要有不透明的底色：
 * 往下滑的项像帘子一样盖着、再露出上面刚展开的内容。
 */
export function useResizeFlip(
  options: { exit?: boolean; enter?: boolean } = {},
): (list: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  const exit = options.exit === true
  const enter = options.enter === true
  useEffect(() => () => stop.current?.(), [])
  return useCallback(
    (list: HTMLElement | null) => {
      stop.current?.()
      stop.current = null
      if (list === null || typeof ResizeObserver === 'undefined') return
      const measure = (): Map<HTMLElement, Slot> => {
        const slots = new Map<HTMLElement, Slot>()
        const baseTop = list.offsetTop
        const baseLeft = list.offsetLeft
        for (const child of list.children) {
          if (
            !(child instanceof HTMLElement) ||
            leaving.has(child) ||
            child.hasAttribute('data-no-flip')
          )
            continue
          const direct = child.offsetParent === list
          slots.set(child, {
            top: direct ? child.offsetTop : child.offsetTop - baseTop,
            left: direct ? child.offsetLeft : child.offsetLeft - baseLeft,
            width: child.offsetWidth,
            height: child.offsetHeight,
          })
        }
        return slots
      }
      // 第一次量放到 ResizeObserver 头一回叫的时候（布局刚算完，量起来不花钱）：挂上列表时正在提交，
      // 当场量会逼浏览器先把这一下改脏的整页样式、布局算一遍——换选中时右栏整块换掉，就卡在这里。
      let slots: Map<HTMLElement, Slot> | null = null
      let alive = true
      /** 由 ResizeObserver 直接记录容器是否 0×0，避免在 rAF 脏 DOM 上读 clientHeight 逼整页同步排版。 */
      let zeroSized = false
      const settle = (): void => {
        if (!alive) return
        // 容器藏着（例如常驻隐藏的切换下拉）：直接清空基线跳过量取，避免把几百行隐藏项都量成 0、下次展开误触发整列 FLIP。
        if (hasHiddenAncestor(list) || zeroSized) {
          slots = null
          return
        }
        const next = measure()
        const before = slots
        slots = next
        // 列表里有 Presence 正在长 / 收（它每一帧都在改布局，后面的项本来就是跟着走的）：不再补位移，
        // 两边叠起来，后面的项会被甩到别的项上面。
        if (
          before === null ||
          REDUCED?.matches === true ||
          list.querySelector('[data-moving]') !== null
        )
          return
        // 第一轮只读：一次求可视区与列表原点，纯算术筛选可见行（不逐行调 getBoundingClientRect，也不与写样式交错）。
        let band: ReturnType<typeof clipBand> | null = null
        let origin = 0
        const moves: { child: HTMLElement; fromY: number; fromX: number }[] = []
        for (const [child, slot] of next) {
          const was = before.get(child)
          if (was === undefined || (was.top === slot.top && was.left === slot.left)) continue
          if (band === null) {
            band = clipBand(list)
            origin = list.getBoundingClientRect().top - (isScroller(list) ? list.scrollTop : 0)
          }
          if (
            seen(band, origin + slot.top, slot.height) ||
            seen(band, origin + was.top, was.height)
          ) {
            const [currentX, currentY] = slideOffset(child)
            moves.push({
              child,
              fromY: was.top - slot.top + currentY,
              fromX: was.left - slot.left + currentX,
            })
          }
        }
        // 第二轮只写动画。
        for (const move of moves) slideFrom(move.child, move.fromY, move.fromX, FLIP_MS)
      }
      /*
       * 尺寸变化也放到下一帧再量：ResizeObserver 的回调就在这一帧的排版之后、画之前，和点下去那一次提交同一帧——
       * 二十行各读一次 offsetWidth/offsetHeight，400 张卡的页面上就是一百多毫秒，全压在按下去的那一帧里，
       * 底块的滑动只能等它算完。画布正在平移时延后到停稳再量，绝不在平移途中逼同步重排。
       */
      let pending = 0
      let waitingStill = false
      const settleSoon = (entries?: readonly ResizeObserverEntry[]): void => {
        if (entries !== undefined) {
          for (const entry of entries) {
            if (entry.target === list) {
              zeroSized = entry.contentRect.width === 0 && entry.contentRect.height === 0
            }
          }
        }
        if (isCanvasMoving()) {
          if (!waitingStill) {
            waitingStill = true
            whenStill(() => {
              waitingStill = false
              if (alive) settleSoon()
            })
          }
          return
        }
        if (pending !== 0) return
        pending = requestAnimationFrame(() => {
          pending = 0
          settle()
        })
      }
      const sizes = new ResizeObserver(settleSoon)
      let soon: (() => void) | null = null
      const watch = (): void => {
        for (const child of list.children) {
          if (!leaving.has(child) && !child.hasAttribute('data-no-flip')) sizes.observe(child)
        }
      }
      sizes.observe(list)
      watch()
      const children = new MutationObserver((records) => {
        // 提交后微任务里只做纯 DOM 属性判断（不读 clientHeight，避免逼出整页同步重排）。
        if (hasHiddenAncestor(list)) {
          slots = null
          watch()
          return
        }
        const changed = records.reduce(
          (sum, record) => sum + record.removedNodes.length + record.addedNodes.length,
          0,
        )
        const still =
          REDUCED?.matches === true || performance.now() - swappedAt < 80 || changed > BULK_CHANGE
        // 还没量过（刚挂上）：没有旧位置可比，不放退场 / 入场。
        if (!still && (exit || enter) && slots !== null) {
          const band = clipBand(list)
          const origin = list.getBoundingClientRect().top - (isScroller(list) ? list.scrollTop : 0)
          // 先读完（删掉的原来在哪、新来的在不在视野里），再一起放影子、动画：读写不交错。
          const gone: (readonly [HTMLElement, Slot])[] = []
          const fresh: HTMLElement[] = []
          for (const record of records) {
            if (exit) {
              for (const node of record.removedNodes) {
                // 挪了位置（删了又插回来）的不算删。
                if (!(node instanceof HTMLElement) || node.isConnected || leaving.has(node))
                  continue
                const slot = slots.get(node)
                if (slot !== undefined && seen(band, origin + slot.top, slot.height)) {
                  gone.push([node, slot])
                }
              }
            }
            if (enter) {
              for (const node of record.addedNodes) {
                if (node instanceof HTMLElement && !leaving.has(node) && !slots.has(node)) {
                  const box = node.getBoundingClientRect()
                  if (seen(band, box.top, box.height)) fresh.push(node)
                }
              }
            }
          }
          leaveAll(list, gone)
          for (const node of fresh) enterIn(node)
        }
        watch()
        // 删掉一项时其余项的尺寸没变、列表也可能是定高的：ResizeObserver 不一定叫，这里补一次——
        // 排完版再量（这时还在提交后的微任务里，当场量会逼整页重排），这一帧照样画出来。
        soon?.()
        soon = afterLayout(list, () => {
          soon = null
          settle()
        })
      })
      children.observe(list, { childList: true })
      stop.current = () => {
        alive = false
        soon?.()
        if (pending !== 0) cancelAnimationFrame(pending)
        sizes.disconnect()
        children.disconnect()
      }
    },
    [exit, enter],
  )
}

const TRAIL_IN_MS = 260
const TRAIL_OUT_MS = 200

/**
 * 路径栏那样沿一条线、从右端增减的一排（面包屑）：长出一级时新的一级从前一级背后「展开」出来，
 * 缩短时去掉的几级往前一级背后「收」进去——像抽屉拉出、推回，不是淡入淡出。
 *
 * 直接子项是一级一个单元。靠遮挡做出展开感，所以单元要**不透明底色**、`position: relative`，
 * 且越靠前的 `z-index` 越高（前一级盖在后一级上，影子垫在最底下）；整排要 `position: relative`、
 * 自己裁切（`overflow` 不是 visible）。只放 transform 动画，单元本身一次到位（布局不动，不占主线程）。
 * 返回一个回调 ref 挂到这一排上。
 */
export function useTrail(): (row: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  return useCallback((row: HTMLElement | null) => {
    stop.current?.()
    stop.current = null
    if (row === null || typeof MutationObserver === 'undefined') return
    const measure = (): Map<HTMLElement, Slot> => {
      const slots = new Map<HTMLElement, Slot>()
      for (const child of row.children) {
        if (!(child instanceof HTMLElement) || leaving.has(child)) continue
        slots.set(child, {
          top: child.offsetTop,
          left: child.offsetLeft,
          width: child.offsetWidth,
          height: child.offsetHeight,
        })
      }
      return slots
    }
    let slots = measure()
    const watcher = new MutationObserver((records) => {
      const gone: HTMLElement[] = []
      const fresh: HTMLElement[] = []
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (node instanceof HTMLElement && !node.isConnected && slots.has(node)) gone.push(node)
        }
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && !leaving.has(node) && !slots.has(node)) {
            fresh.push(node)
          }
        }
      }
      // 第一次装进来（路径栏刚挂上、原来是空的）不放展开。
      if (REDUCED?.matches !== true && slots.size > 0) {
        // 去掉的：留下的那一级（第一个被去掉的单元左边）就是收拢的地方，每个影子往左缩进它背后。
        const gate = Math.min(...gone.map((node) => slots.get(node)?.left ?? 0))
        for (const node of gone) {
          const slot = slots.get(node)
          if (slot === undefined) continue
          const ghost = ghostClone(node)
          ghost.node.removeAttribute('data-trail')
          Object.assign(ghost.node.style, {
            position: 'absolute',
            top: `${slot.top}px`,
            left: `${slot.left}px`,
            width: `${slot.width}px`,
            height: `${slot.height}px`,
            margin: '0',
            boxSizing: 'border-box',
            zIndex: '0',
          })
          leaving.add(ghost.node)
          ghost.place(row)
          const shift = slot.left - gate + slot.width
          const out = ghost.node.animate(
            [{ transform: 'none' }, { transform: `translateX(${-shift}px)` }],
            { duration: TRAIL_OUT_MS, easing: EASE_OUT, fill: 'forwards' },
          )
          const drop = (): void => ghost.node.remove()
          out.finished.then(drop, drop)
        }
        // 新长出的：从前一级背后（第一个新单元左边）向右展开，各自的右缘先对齐那条线。
        if (fresh.length > 0) {
          const origin = Math.min(...fresh.map((node) => node.offsetLeft))
          for (const node of fresh) {
            const shift = node.offsetLeft - origin + node.offsetWidth
            node.animate([{ transform: `translateX(${-shift}px)` }, { transform: 'none' }], {
              duration: TRAIL_IN_MS,
              easing: EASE_OUT,
            })
          }
        }
      }
      slots = measure()
    })
    watcher.observe(row, { childList: true })
    stop.current = () => watcher.disconnect()
  }, [])
}
