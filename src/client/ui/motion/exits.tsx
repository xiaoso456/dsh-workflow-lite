/**
 * dsh-workflow-lite — 出现 / 消失的动效：卸掉时留影子放退场（{@link useExit} / {@link ExitSeat}）、
 * 画布上节点和连线被删的影子（{@link useCanvasExits} / {@link useLineExit}）、宽度跟着内容滑（{@link useGlide}，
 * 同一排里被它挤动的邻居跟着滑：{@link useRowSlide}）、
 * 折叠区展开收起（{@link Presence}）。只动 `transform` / `opacity`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/exits
 */

import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cx } from '../kit/cx.ts'
import { ghostClone } from '../kit/ghost.ts'
import css from './exits.module.css'
import { afterPaint, EASE, fadeAway, leaving, REDUCED } from './shared.ts'
import { slide, slideFrom, slideOffset } from './slide.ts'
import { swappedAt } from './swap.tsx'
import {
  EASE_GLIDE,
  SWITCH,
  type SwapSwitch,
  swapDelay,
  switching,
  useSwapSwitch,
} from './swapScope.tsx'
import { revealText } from './swapText.tsx'

/** 退场：往哪边走、走多久（都是入场的反方向）。 */
const EXITS = {
  /** 底部轻提示、草稿栏：往下沉、略缩。 */
  down: { frames: 'translateY(8px) scale(0.97)', ms: 220 },
  /** 顶部提示条：往上收。 */
  up: { frames: 'translateY(-8px) scale(0.98)', ms: 200 },
  /** 就地弹出的菜单：原地缩回、淡出（缩向 CSS 里的 transform-origin）。 */
  shrink: { frames: 'scale(0.95)', ms: 140 },
  /** 从右边拉出来的抽屉：退回右边。 */
  right: { frames: 'translateX(16px)', ms: 180 },
} as const

type Exit = keyof typeof EXITS

/**
 * 卸掉时留个影子放退场：照它此刻的样子复制一份放回原处（定位方式由它自己的类决定），动完就删。
 * `inner`：动里面那一层——外面那层带着定位用的 transform（居中的 `translateX(-50%)`）时用，两个 transform 不打架。
 * 不动里面那层时，从它此刻的 transform、透明度接着走（入场还没放完就关也不跳）。
 */
function leave(node: HTMLElement, parent: Node, exit: Exit, inner: boolean): void {
  if (REDUCED?.matches === true || !parent.isConnected) return
  const live = inner ? (node.firstElementChild ?? node) : node
  const style = getComputedStyle(live)
  const base = style.transform === 'none' ? '' : `${style.transform} `
  const opacity = Number(style.opacity)
  const ghost = ghostClone(node)
  ghost.place(parent)
  const target = inner ? (ghost.node.firstElementChild ?? ghost.node) : ghost.node
  const { frames, ms } = EXITS[exit]
  const out = fadeAway(
    target,
    { opacity, transform: base === '' ? 'none' : base },
    `${base}${frames}`,
    ms,
  )
  const drop = (): void => ghost.node.remove()
  out.finished.then(drop, drop)
}

/**
 * 给按条件挂的一块加退场（就地菜单、抽屉、草稿栏）：返回的 ref 挂到它的根上，卸掉时留影子放 `exit`。
 * 调用方照常按条件挂，不用等动画。
 */
export function useExit<E extends HTMLElement>(
  exit: Exit,
  options: { inner?: boolean; skipOnSwap?: boolean } = {},
): RefObject<E | null> {
  const ref = useRef<E>(null)
  const inner = options.inner === true
  const skipOnSwap = options.skipOnSwap === true
  useLayoutEffect(() => {
    const node = ref.current
    const parent = node?.parentNode ?? null
    return () => {
      if (skipOnSwap && performance.now() - swappedAt < 80) return
      if (node !== null && parent !== null) leave(node, parent, exit, inner)
    }
  }, [exit, inner, skipOnSwap])
  return ref as RefObject<E | null>
}

/**
 * 卸掉时留个影子放退场的一块（轻提示、提示条）：调用方照常按条件挂、按 key 换，不用等动画。
 * 动的是里面那一层——外面这层常带着居中用的 `translateX(-50%)`，两个 transform 不打架。
 * 换了一条（key 变了）时旧的影子往外走、新的照常浮进来，两条错开。
 */
export function ExitSeat(props: {
  className: string
  exit: Exit
  children: React.ReactNode
}): React.JSX.Element {
  const ref = useExit<HTMLDivElement>(props.exit, { inner: true })
  return (
    <div ref={ref} className={props.className}>
      {props.children}
    </div>
  )
}

const VANISH_MS = 200

/**
 * 画布上删掉的步骤、资源、连线：留个影子原地退场（步骤卡缩小淡出，连线和线上的小牌子淡出），不是一下没了。
 *
 * 只在"同一份文档里少了几个 id"时放（`loadKey` 没变）：换工作流、换实例时整张图换掉，不放。
 * React Flow 删 DOM 的时机由它自己定（可能晚一次提交），所以这里先记下哪些 id 没了，
 * 再用 MutationObserver 等那些元素真的被摘掉，照它们最后的样子复制影子放回原处。
 *
 * 认元素：节点外壳、连线 `<g>` 上的 `data-id`（React Flow 加的），线上小牌子写 `data-vanish`。
 */
export function useCanvasExits(
  root: RefObject<HTMLElement | null>,
  loadKey: string,
  ids: readonly string[],
): void {
  const last = useRef<{ loadKey: string; ids: Set<string> } | null>(null)
  const armed = useRef<{ ids: Set<string>; until: number } | null>(null)
  useLayoutEffect(() => {
    const now = new Set(ids)
    const was = last.current
    last.current = { loadKey, ids: now }
    if (was === null || was.loadKey !== loadKey) return
    const gone = [...was.ids].filter((id) => !now.has(id))
    if (gone.length > 0) armed.current = { ids: new Set(gone), until: performance.now() + 500 }
  }, [loadKey, ids])
  useEffect(() => {
    const host = root.current
    if (host === null) return
    const watch = new MutationObserver((records) => {
      const arm = armed.current
      if (arm === null) return
      if (performance.now() > arm.until) {
        armed.current = null
        return
      }
      if (REDUCED?.matches === true) return
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof Element) || node.isConnected || leaving.has(node)) continue
          const id =
            node.getAttribute('data-id') ??
            node.getAttribute('data-vanish') ??
            node.querySelector(':scope > [data-id]')?.getAttribute('data-id') ??
            null
          if (id === null || !arm.ids.has(id)) continue
          vanish(node, record.target, record.nextSibling)
        }
      }
    })
    watch.observe(host, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [root])
}

/** 照摘掉的元素复制一份放回原处（还在原来的兄弟之间），放退场，放完删。 */
function vanish(node: Element, parent: Node, before: Node | null): void {
  const ghost = ghostClone(node as HTMLElement)
  ghost.node.removeAttribute('data-id')
  ghost.node.removeAttribute('data-vanish')
  leaving.add(ghost.node)
  ghost.place(parent)
  if (before !== null && before.parentNode === parent) parent.insertBefore(ghost.node, before)
  // 节点外壳带着定位用的 translate：缩放放在里面那张卡上。
  const card = node.classList.contains('react-flow__node')
    ? (ghost.node.firstElementChild ?? ghost.node)
    : null
  const out =
    card === null
      ? ghost.node.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: VANISH_MS,
          easing: 'linear',
          fill: 'forwards',
        })
      : fadeAway(card, { opacity: 1, transform: 'none' }, 'scale(0.92)', VANISH_MS)
  const drop = (): void => ghost.node.remove()
  out.finished.then(drop, drop)
}

/** 药丸变宽 / 变窄的时长；变窄前先等一会（名字换了、状态字换了，别马上缩，等视线落稳再收）。 */
const GLIDE_GROW_MS = 280
const GLIDE_SHRINK_MS = 340
const GLIDE_HOLD_MS = 260

/**
 * 宽度随内容变的药丸（顶栏左边：名字、状态字一换，宽度就变）：不让宽度跳，只靠 transform 展开收缩。
 * 药丸里放一块 `data-glide-surface`（绝对定位铺满、左边为原点的底面：边框、底色、阴影都画在它上面），
 * 以及要跟着挪的 `data-glide` 小件（被挤到新位置的图标、状态按钮）：
 * 宽度一变，底面从旧宽度 `scaleX` 过渡到新宽度，小件从旧位置 `translateX` 滑到新位置；
 * 变宽立刻展开，变窄先停 `hold`（默认 {@link GLIDE_HOLD_MS}）毫秒再收；宽度是被布局挤变的、
 * 没有"等视线落稳"的需要时传 0（缩放条：右面板一开图例就收成按钮）。上一段还没放完就变了，从看上去的地方接着走。
 * `anchor="right"`：药丸贴着右边（左边随宽度动），底面要 `transform-origin: right`，小件按右边量。
 * 返回回调 ref，挂到药丸上。
 */
export function useGlide(
  hold: number = GLIDE_HOLD_MS,
  anchor: 'left' | 'right' = 'left',
  /** 紧挨在药丸右边、被它挤动的小件：宽度一变，跟着底面同一个时长、同一段等待滑过去，不跳。 */
  followers?: () => readonly HTMLElement[],
  /** 药丸自身宽度首次量到或每次变化时回调（由 ResizeObserver 在版面干净时触发）。 */
  onWidth?: (width: number) => void,
): (pill: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  const follow = useRef(followers)
  follow.current = followers
  const onWidthRef = useRef(onWidth)
  onWidthRef.current = onWidth
  useEffect(() => () => stop.current?.(), [])
  return useCallback(
    (pill: HTMLElement | null) => {
      stop.current?.()
      stop.current = null
      if (pill === null || typeof ResizeObserver === 'undefined') return
      // 起点在观察器第一次回调里记（版面已经算好）：挂上时当场量，碰上右栏整块换内容就逼整页重排。
      let width: number | null = null
      /** 各小件上次落定的位置（相对药丸左边）。 */
      let spots = new Map<HTMLElement, number>()
      const running = new Map<HTMLElement, Animation>()
      const surface = (): HTMLElement | null => pill.querySelector('[data-glide-surface]')
      const items = (): HTMLElement[] => [...pill.querySelectorAll<HTMLElement>('[data-glide]')]
      /**
       * 小件相对药丸的横向位置（贴着右边时从右边量）。按布局量（offsetLeft），不按屏幕上的矩形：
       * 药丸在正在入场的对话框里时，矩形带着祖先的缩放 / 位移，记下的起点会偏。
       * 不是药丸直接定位子孙的小件退回按矩形量。
       */
      const leftOf = (el: HTMLElement): number => {
        const left =
          el.offsetParent === pill
            ? el.offsetLeft
            : el.getBoundingClientRect().left - pill.getBoundingClientRect().left
        return anchor === 'right' ? left - pill.offsetWidth : left
      }
      const remember = (): void => {
        spots = new Map(items().map((el) => [el, leftOf(el)]))
      }

      const sizes = new ResizeObserver(() => {
        const next = pill.offsetWidth
        onWidthRef.current?.(next)
        if (width === null) {
          width = next
          remember()
          return
        }
        if (next === width) return
        const was = width
        width = next
        const base = surface()
        if (REDUCED?.matches === true || base === null) {
          remember()
          return
        }
        // 先读旧动画此刻的位移 / 缩放，再清掉它。起点是「旧布局 + 此刻的位移」：
        // 布局已经是新的了，直接量元素现在的位置会把新布局也算进去（宽度会被放大）。
        const shift = (el: HTMLElement): number =>
          running.has(el) ? new DOMMatrixReadOnly(getComputedStyle(el).transform).m41 : 0
        const seen = new Map<HTMLElement, number>()
        for (const el of items()) {
          const before = spots.get(el)
          if (before !== undefined) seen.set(el, before + shift(el))
        }
        const followerEls = follow.current?.() ?? []
        const followerShift = new Map<HTMLElement, number>()
        for (const el of followerEls) {
          if (running.has(el)) followerShift.set(el, shift(el))
        }
        const seenWidth = running.has(base)
          ? new DOMMatrixReadOnly(getComputedStyle(base).transform).a * was
          : was
        for (const anim of running.values()) anim.cancel()
        running.clear()

        const shrink = seenWidth > next
        const timing = {
          duration: shrink ? GLIDE_SHRINK_MS : GLIDE_GROW_MS,
          delay: shrink ? hold : 0,
          easing: EASE,
          fill: 'backwards' as const,
        }
        if (Math.abs(seenWidth / next - 1) > 0.002) {
          running.set(
            base,
            base.animate(
              [{ transform: `scaleX(${seenWidth / next})` }, { transform: 'none' }],
              timing,
            ),
          )
        }
        const fresh = new Map<HTMLElement, number>()
        for (const el of items()) {
          const now = leftOf(el)
          fresh.set(el, now)
          const from = seen.get(el) ?? spots.get(el)
          if (from === undefined || Math.abs(from - now) < 0.5) continue
          running.set(
            el,
            el.animate(
              [{ transform: `translateX(${from - now}px)` }, { transform: 'none' }],
              timing,
            ),
          )
        }
        // 右边挨着的小件：它们被布局挤动的距离正好是药丸宽度的差，先用同样的时长垫回去。
        if (Math.abs(seenWidth / next - 1) > 0.002) {
          for (const el of followerEls) {
            const offset = followerShift.get(el) ?? 0
            running.set(
              el,
              el.animate(
                [{ transform: `translateX(${was - next + offset}px)` }, { transform: 'none' }],
                timing,
              ),
            )
          }
        }
        spots = fresh
        for (const [el, anim] of running) {
          const forget = (): void => {
            if (running.get(el) === anim) running.delete(el)
          }
          anim.finished.then(forget, forget)
        }
      })
      sizes.observe(pill)
      stop.current = () => {
        sizes.disconnect()
        for (const anim of running.values()) anim.cancel()
      }
    },
    [hold, anchor],
  )
}

type RowReact = (entries: readonly ResizeObserverEntry[]) => (() => void)[]

/**
 * 所有 {@link useRowSlide} 共用一个 ResizeObserver：同一帧里几排一起变了宽窄（换一项时标题行、来源行、状态条、
 * 状态按钮里那一排一起变），先把每一排要读的位置都读完，再一起放动画。各排各用一个观察器的话，
 * 每一排都是「读了就放」，下一排一读就得把上一排刚放的动画连同整页样式当场重算一遍（宿主页面的 `:has` 让这一下很贵）。
 */
const rowSizes = (() => {
  const reacts = new Map<Element, Set<RowReact>>()
  let sizes: ResizeObserver | null = null
  const deliver = (entries: ResizeObserverEntry[]): void => {
    const byRow = new Map<RowReact, ResizeObserverEntry[]>()
    for (const entry of entries) {
      for (const react of reacts.get(entry.target) ?? []) {
        const list = byRow.get(react)
        if (list === undefined) byRow.set(react, [entry])
        else list.push(entry)
      }
    }
    const writes = Array.from(byRow, ([react, list]) => react(list)).flat()
    for (const write of writes) write()
  }
  return {
    watch(el: Element, react: RowReact): void {
      sizes ??= new ResizeObserver(deliver)
      const set = reacts.get(el)
      if (set === undefined) {
        reacts.set(el, new Set([react]))
        sizes.observe(el)
      } else set.add(react)
    },
    unwatch(el: Element, react: RowReact): void {
      const set = reacts.get(el)
      if (set === undefined) return
      set.delete(react)
      if (set.size > 0) return
      reacts.delete(el)
      sizes?.unobserve(el)
    },
  }
})()

/**
 * 一排挨着的小按钮（工作台顶栏）：其中一个变宽变窄了（它自己用 {@link useGlide} 展开收起），
 * 被挤动的其余几个从原处滑到新位置，和它的底面同样的时长、同时起步——不跳。
 * 自己展开收起的那个不挪（它的底面、小件 useGlide 管着）；别的单元被挤动了就滑，哪怕它自己的字也换了长短
 * （「触发」页状态条：状态字、问题图标一变，后面的「上一次」整段滑过去）。整排自己变宽变窄（窗口缩放）时只重新记位置，不滑。
 * 直接子项是一个单元；动的是 `translate`（{@link slide}），不碰各单元自己的 transform。返回回调 ref，挂到这一排上。
 * 单元带 `data-row-hidden="true"` 是挪出排版藏起来了（标题行里放不下的标签），不算一个位置；它藏起、露出时
 * 别的单元一下子换了位置却没人变宽，这时只重新记、不滑。
 *
 * 在 {@link SwapScope} 里列表换了一项时（{@link slideOnSwitch}）：等前面的字先换（按这一排的 `data-swap-tier` 晚一点），
 * 各单元按同一条缓动从原处滑到新处；前面的字变长了，新字跟着露出来；被挤动的单元里刚换的字只淡入淡出。
 *
 * 藏着（`hidden`、`display: none`）的单元不算位置：露出来时从左边长出来（{@link growIn}），后面的同时让开，
 * 长出来的正好填上让出来的空当，不先压在别人身上。占满剩下宽度的那格（`data-row-fill`）左边被推动时右边不动：
 * 里面的字滑、带 `data-row-fill-bar` 的条从右边伸缩（{@link stretch}），不整格横移。
 * `plain`：单元自己管进场、切换（工作流的标签有自己的一套，见 tagMotion）——只在挤动时滑，不跟切换的节奏、不放长出来。
 */
export function useRowSlide(
  duration?: number,
  keepApart = false,
  plain = false,
): (row: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const swap = useRef<SwapSwitch | null>(null)
  swap.current = useSwapSwitch()
  return useCallback(
    (row: HTMLElement | null) => {
      stop.current?.()
      stop.current = null
      if (row === null || typeof ResizeObserver === 'undefined') return
      // 位置按这一排自己算，不按 offsetParent：外面哪一层定位变了（右栏入场完了收掉定位），各单元
      // offsetLeft 整体跟着变，可谁也没变宽、ResizeObserver 不报；按旧数比，下一次一挤整排都跳一下。
      type Spots = Map<HTMLElement, { left: number; width: number }>
      const measure = (): Spots => {
        const spots = new Map<HTMLElement, { left: number; width: number }>()
        for (const child of row.children) {
          if (
            child instanceof HTMLElement &&
            child.dataset.rowHidden !== 'true' &&
            child.offsetParent !== null
          ) {
            const base = child.offsetParent === row ? 0 : row.offsetLeft
            spots.set(child, { left: child.offsetLeft - base, width: child.offsetWidth })
          }
        }
        return spots
      }
      /**
       * 各单元上次落定的位置；`null` = 还没记（刚挂上、单元换了）：下一次回调只记不滑。
       * 不在挂上、单元增删的那一刻当场量：那是在提交里，碰上右栏整块换内容就逼整页样式、排版当场算一遍；
       * 观察器的回调在版面算好之后，读是现成的（刚开始观察时它自己会回调一次）。
       */
      let spots: Spots | null = null
      let settle: (() => void) | null = null
      /** 这一排有单元变了宽窄：现在就把要读的读完，返回之后再放的动画（{@link rowSizes} 把各排的读写分开批着做）。 */
      const react = (entries: readonly ResizeObserverEntry[]): (() => void)[] => {
        const writes: (() => void)[] = []
        const next = measure()
        if (spots === null) {
          spots = next
          return writes
        }
        const before = spots
        const whole = entries.some((entry) => entry.target === row)
        const switched = plain ? null : swap.current
        // 切换时不看整排变没变宽：排是按内容占宽的（标题加铅笔），字一长整排跟着变宽，照样要滑。
        if (REDUCED?.matches !== true && switching(switched)) {
          writes.push(slideOnSwitch(row, spots, next, switched))
          const base = swapDelay(row) + SWITCH.enterAt
          const was = spots
          writes.push(() =>
            growIn(was, next, { duration: SWITCH.glide, delay: base, easing: EASE_GLIDE }),
          )
        } else if (!whole && REDUCED?.matches !== true && keepApart) {
          if ([...next].some(([child, now]) => before.get(child)?.left !== now.left)) {
            let leastShift = 0
            const shifts = Array.from(next, ([child, now]) => {
              const [current] = slideOffset(child)
              const shift = (before.get(child)?.left ?? now.left) - now.left + current
              leastShift = Math.max(leastShift, shift)
              return { child, current, shift: leastShift }
            })
            for (const { child, current, shift } of shifts) {
              if (shift !== 0 || current !== 0)
                writes.push(() => slideFrom(child, 0, shift, duration ?? GLIDE_SHRINK_MS))
            }
          }
          if (!plain) {
            const was = spots
            writes.push(() =>
              growIn(was, next, { duration: duration ?? GLIDE_SHRINK_MS, delay: 0, easing: EASE }),
            )
          }
        } else if (!whole && REDUCED?.matches !== true) {
          for (const [child, now] of next) {
            const was = spots.get(child)
            if (was === undefined || was.left === now.left) continue
            // 自己展开收起的（里面有 useGlide 的底面）由 useGlide 管，不挪；按内容占宽的字换了长短照样滑。
            if (was.width !== now.width && child.querySelector('[data-glide-surface]') !== null) {
              continue
            }
            // 往左挪 = 右边有一个变宽了（展开的时长），往右挪 = 变窄了（收的时长）。
            const ms = duration ?? (now.left < was.left ? GLIDE_GROW_MS : GLIDE_SHRINK_MS)
            if (child.dataset.rowFill !== undefined) {
              writes.push(
                stretch(child, now.left - was.left, { duration: ms, delay: 0, easing: EASE }),
              )
            } else {
              const [currentX, currentY] = slideOffset(child)
              const fromX = was.left - now.left + currentX
              writes.push(() => slideFrom(child, currentY, fromX, ms))
            }
          }
          if (!plain) {
            const was = spots
            writes.push(() =>
              growIn(was, next, { duration: duration ?? GLIDE_GROW_MS, delay: 0, easing: EASE }),
            )
          }
        }
        spots = next
        return writes
      }
      const watched = new Set<Element>()
      const watch = (): void => {
        const want = new Set<Element>([row, ...row.children])
        for (const el of watched) if (!want.has(el)) rowSizes.unwatch(el, react)
        for (const el of want) if (!watched.has(el)) rowSizes.watch(el, react)
        watched.clear()
        for (const el of want) watched.add(el)
      }
      watch()
      // 单元换了（换了一种触发方式，顶栏里的按钮不一样了）、有单元藏起露出：重新记、重新看，不滑。
      // 只看直接子项增删（单元里面换字不算，那是要滑的）；藏起露出看子项上的那个属性。
      // 下一次回调只记不滑；没有回调（谁都没变宽窄）就画完之后记。
      const remeasure = (): void => {
        spots = null
        watch()
        settle?.()
        settle = afterPaint(() => {
          settle = null
          if (spots === null) spots = measure()
        })
      }
      const kids = new MutationObserver(remeasure)
      kids.observe(row, { childList: true })
      const hidden = new MutationObserver(remeasure)
      hidden.observe(row, { subtree: true, attributeFilter: ['data-row-hidden'] })
      stop.current = () => {
        settle?.()
        for (const el of watched) rowSizes.unwatch(el, react)
        watched.clear()
        kids.disconnect()
        hidden.disconnect()
      }
    },
    [duration, keepApart, plain],
  )
}

/** 这次切换里各段字已经跟着露出过多少（同一段字在里外两排里都是「前面的那个」，只露一次）。 */
const revealed = new WeakMap<HTMLElement, number>()

/**
 * 切换时一排里被挤动的单元：照切换的节奏滑（{@link useRowSlide}）。
 * - 往右挪（前面的字变长了）：和新字一起起步，前面那个单元里带 `data-swap-lead` 的字跟着露出来（{@link revealText}）；
 * - 往左挪（前面的字变短了）：等旧字退完再滑，不压在旧字上；
 * - 单元里这次换了的字（`data-swap-serial` 是这一次）只淡入淡出，不再上下滚——同一时刻只朝一个方向动。
 */
function slideOnSwitch(
  row: HTMLElement,
  spots: ReadonlyMap<HTMLElement, { left: number; width: number }>,
  next: ReadonlyMap<HTMLElement, { left: number; width: number }>,
  swap: SwapSwitch,
): () => void {
  const base = swapDelay(row)
  const serial = String(swap.serial)
  // 先把要读的都读完（此刻的位移、条的宽度），再一起放动画、改属性：读写交错的话，
  // 每放一个动画之后的下一次读都要整页重算一遍样式。
  const plans: (() => void)[] = []
  const fades: HTMLElement[] = []
  let leader: { child: HTMLElement; grew: number } | null = null
  for (const [child, now] of next) {
    const was = spots.get(child)
    if (was === undefined) continue
    const moved = now.left - was.left
    if (Math.abs(moved) >= 0.5) {
      const grow = moved > 0
      const timing = {
        duration: SWITCH.glide,
        delay: base + (grow ? SWITCH.enterAt : SWITCH.out),
        easing: EASE_GLIDE,
      }
      if (child.dataset.rowFill !== undefined) plans.push(stretch(child, moved, timing))
      else {
        const [current] = slideOffset(child)
        plans.push(() =>
          slideFrom(child, 0, current - moved, timing.duration, timing.delay, timing.easing),
        )
      }
      fades.push(...swappedTexts(child, serial))
      if (grow && leader !== null) {
        const by = leader.grew
        for (const text of leader.child.querySelectorAll<HTMLElement>('[data-swap-lead]')) {
          if (text.dataset.swapSerial !== serial || revealed.get(text) === swap.serial) continue
          revealed.set(text, swap.serial)
          plans.push(() => revealText(text, by, timing))
        }
      }
    }
    if (now.width > was.width + 0.5) leader = { child, grew: now.width - was.width }
  }
  return () => {
    for (const run of plans) run()
    for (const text of fades) text.dataset.swapFade = ''
  }
}

interface RowTiming {
  duration: number
  delay: number
  easing: string
}

/**
 * 刚露出来的单元（上一次量的时候藏着）：从左边长出来、同时淡入，和后面让开的单元同样的时长、缓动——
 * 它的右边缘正好跟着让开的那个走，长的过程中不压在别人身上。只动 `scale` / `opacity`。
 */
function growIn(
  spots: ReadonlyMap<HTMLElement, unknown>,
  next: ReadonlyMap<HTMLElement, unknown>,
  timing: RowTiming,
): void {
  if (spots.size === 0) return
  for (const child of next.keys()) {
    if (spots.has(child)) continue
    child.animate(
      [
        { opacity: 0, scale: '0', transformOrigin: 'left center' },
        { opacity: 1, scale: '1', transformOrigin: 'left center' },
      ],
      { ...timing, fill: 'backwards' },
    )
  }
}

/**
 * 占满剩下宽度的那格被前面推了 `moved`（往右为正）、右边不动：里面的字从原处滑过来，
 * 带 `data-row-fill-bar` 的条按右边为原点从原来的宽度伸缩到现在的宽度——看上去是这一格在收、在放，不是整格横移。
 */
function stretch(cell: HTMLElement, moved: number, timing: RowTiming): () => void {
  // 先读（条的宽度、字此刻的位移），返回一个之后再放动画的函数：调用方把一排的读都做完再一起放。
  const plans: (() => void)[] = []
  for (const part of cell.children) {
    if (!(part instanceof HTMLElement)) continue
    if (part.dataset.rowFillBar !== undefined) {
      const width = part.offsetWidth
      if (width <= 0) continue
      plans.push(() =>
        part.animate(
          [
            { scale: `${(width + moved) / width} 1`, transformOrigin: 'right center' },
            { scale: '1 1', transformOrigin: 'right center' },
          ],
          { ...timing, fill: 'backwards' },
        ),
      )
    } else {
      const [current] = slideOffset(part)
      plans.push(() =>
        slideFrom(part, 0, current - moved, timing.duration, timing.delay, timing.easing),
      )
    }
  }
  return () => {
    for (const run of plans) run()
  }
}

/** 单元里（含它自己）这次切换换了的字。 */
function swappedTexts(child: HTMLElement, serial: string): HTMLElement[] {
  const all = [child, ...child.querySelectorAll<HTMLElement>('[data-swap-text]')]
  return all.filter((el) => el.dataset.swapText !== undefined && el.dataset.swapSerial === serial)
}

/** 折叠区展开 / 收起的时长（和 exits.module.css 的 `.presence` 过渡一致；也是 transitionend 没来时的兜底）。 */
const PRESENCE_MS = 260

/** 要展开的内容还没读到时最多等多久（读得快就看不出等过；读得慢就先开着，读到了再长）。 */
const READY_WAIT_MS = 180

/**
 * 可以出现、也可以消失的一块（折叠区、行内的提示条 / 错误条）：
 * - 出现：高度从 0 长开、同时淡入，下面的内容被顺势推下去；
 * - 消失：高度收回 0、同时淡出，下面的内容顺势滑上来，再把它卸掉——不是「啪」地一下没了、下面的跳上来。
 * 走的是 CSS 过渡，不是关键帧：收到一半又要展开，从当前高度接着往回长，不是从 0 重来（iOS / macOS 的动画随时能反向）。
 * 第一次挂上时就是开着的不放动画（刷新页面不该看到所有折叠区重新展开一遍）。
 *
 * `show` 为假时，内容保留最后一次的样子放完退场动画，所以调用方照常写 `{cond && <X value={v} />}` 也行：
 * 把条件放进 `show`，把内容放进 children（`show` 为假时 children 可以是假值）。
 * 高度走 `grid-template-rows: 0fr ↔ 1fr`（布局属性，是「只动 transform / opacity」的例外）：折叠区不知道自己多高，
 * 这是不量高度就能从 0 长到内容那么高的办法；只在动的这段时间里动，内容区同时 `overflow: hidden`，平时不裁（阴影、焦点环照常画出来）。
 *
 * `axis="x"`：横着展开收起（一排小点里多出 / 少了几个）——宽度走 `grid-template-columns`，同一个例外；
 * 内容不裁，而是跟着宽度从中间放大缩小（圆点被裁掉一半很难看），一直正好填满长到一半的那一格。
 *
 * 内容要现读（展开一行才去读它的输出）时给 `ready`：没读到先不开，最多等 {@link READY_WAIT_MS}。
 * 高度是「内容的几分之几」，长到一半内容才到，就会一帧里蹿一大截；等到了再开，一口气从 0 长到整高。
 */
export function Presence(props: {
  show: boolean
  children: ReactNode
  className?: string
  /** 内容准备好了没有（缺省是好了）。 */
  ready?: boolean
  /** 往哪个方向展开：缺省竖着（高度），`x` 横着（宽度）。 */
  axis?: 'x'
}): React.JSX.Element | null {
  const ready = useReadyOrWaited(props.show, props.ready !== false)
  const show = props.show && ready
  const still = REDUCED?.matches === true
  const ref = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(show)
  const [open, setOpen] = useState(show)
  const [moving, setMoving] = useState(false)
  const last = useRef<ReactNode>(props.children)
  if (show) last.current = props.children
  if (still) {
    if (show !== mounted) setMounted(show)
    if (show !== open) setOpen(show)
  } else if (show && !mounted) {
    setMounted(true)
  }
  useLayoutEffect(() => {
    if (still || !mounted || show === open) return
    // 新挂上的先以「关着」的样子渲染一帧，量一下版面把这个起点定住，再翻成开着，过渡才有地方起步。
    void ref.current?.offsetHeight
    setOpen(show)
    setMoving(true)
  }, [still, mounted, show, open])
  useEffect(() => {
    if (!moving) return
    const id = window.setTimeout(() => settle(), PRESENCE_MS + 80)
    return () => window.clearTimeout(id)
    // open 翻面（收到一半又展开）时重新计时
  }, [moving, open])
  const showRef = useRef(show)
  showRef.current = show
  function settle(): void {
    setMoving(false)
    if (!showRef.current) setMounted(false)
  }
  if (!mounted) return null
  return (
    <div
      ref={ref}
      className={cx(css.presence, props.className)}
      data-opened={open}
      data-axis={props.axis}
      data-moving={moving ? true : undefined}
      aria-hidden={show ? undefined : true}
      onTransitionEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.propertyName ===
            (props.axis === 'x' ? 'grid-template-columns' : 'grid-template-rows')
        ) {
          settle()
        }
      }}
    >
      <div className={css.presenceInner}>{show ? props.children : last.current}</div>
    </div>
  )
}

/** `want` 变真之后：`ready` 了，或者已经等了 {@link READY_WAIT_MS}。`want` 变假就从头来。 */
function useReadyOrWaited(want: boolean, ready: boolean): boolean {
  const [waited, setWaited] = useState(false)
  if (!want && waited) setWaited(false)
  useEffect(() => {
    if (!want || ready || waited) return
    const id = window.setTimeout(() => setWaited(true), READY_WAIT_MS)
    return () => window.clearTimeout(id)
  }, [want, ready, waited])
  return ready || waited
}

/** CSS 时间（`240ms` 或压缩后的 `.24s`）转毫秒；读不出来用 `fallback`。 */
function cssMs(value: string, fallback: number): number {
  const number = Number.parseFloat(value)
  if (Number.isNaN(number)) return fallback
  return value.trim().endsWith('ms') ? number : number * 1000
}

/**
 * 底线输入框（`ui.module.css` 的 `.lineField`）被卸掉时，线缩回左边：改名这类输入框一提交就整块换回文字，
 * 框里的线没机会走完 CSS 的收回。这里在卸掉的那一刻（DOM 还在）读一下线此刻伸出多长，
 * 在视图根里放一根一样的线（影子），从那个长度缩回左边再删掉；字已经换回去了，线是唯一留着的东西。
 * 线本来就没伸出来（缩到 0）、开了「减少动态效果」、找不到视图根时什么也不放。
 * 返回要挂到 `.lineField` 外层的 ref。
 */
export function useLineExit(): RefObject<HTMLSpanElement | null> {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const field = ref.current
    return () => {
      if (field === null || REDUCED?.matches === true || !field.isConnected) return
      const root = field.closest<HTMLElement>('[data-workflow-lite-view]')
      if (root === null) return
      const bar = getComputedStyle(field, '::after')
      const scale = new DOMMatrixReadOnly(bar.transform).a
      if (!(scale > 0.02)) return
      const at = field.getBoundingClientRect()
      const base = root.getBoundingClientRect()
      const height = Number.parseFloat(bar.height)
      const gap = Number.parseFloat(bar.bottom)
      const ghost = document.createElement('div')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, {
        position: 'absolute',
        zIndex: '9999',
        left: `${at.left - base.left + Number.parseFloat(bar.left)}px`,
        top: `${at.bottom - base.top + gap * -1 - height}px`,
        width: `${Math.max(0, at.width - Number.parseFloat(bar.left) - Number.parseFloat(bar.right))}px`,
        height: `${height}px`,
        borderRadius: bar.borderRadius,
        background: bar.backgroundColor,
        pointerEvents: 'none',
        transformOrigin: 'left center',
      })
      root.appendChild(ghost)
      const out = ghost.animate([{ transform: `scaleX(${scale})` }, { transform: 'scaleX(0)' }], {
        // 时长、缓动读 `.lineField` 上的同一份变量，和线伸出、缩回的 CSS 不会走样。
        duration: cssMs(getComputedStyle(field).getPropertyValue('--line-ms'), 240),
        easing: getComputedStyle(field).getPropertyValue('--wl-ease-out') || 'ease-out',
        fill: 'forwards',
      })
      const drop = (): void => ghost.remove()
      out.addEventListener('finish', drop)
      out.addEventListener('cancel', drop)
    }
  }, [])
  return ref
}
