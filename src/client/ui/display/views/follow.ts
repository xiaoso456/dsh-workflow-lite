/**
 * dsh-workflow-lite — 展示区里内容的几个共用件：裁内容那层的溢出量、跟着末尾走、和上一份比出新加的几项，以及卡片里最多排的行数。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/views/follow
 */

import { type MutableRefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isCanvasMoving, whenStill } from '../../motion/canvasMoving.ts'
import { type CanvasSession, useCanvasSession } from '../../motion/canvasSession.tsx'
import css from '../display.module.css'

/** 纯文本在卡片里最多排多少行：卡片是预览，一屏只看得到几十行；整份在「打开」里看。表格同理。 */
export const WRAP_LINES = 1000

interface OverflowEntry {
  element: HTMLDivElement
  pin: MutableRefObject<boolean>
  session: CanvasSession
  update: (next: { x: boolean; y: boolean }) => void
}

/**
 * 所有展示卡共用一个 ResizeObserver 批处理器：
 * 1. 先在一轮里集中读完所有变脏卡片的 `scrollWidth / clientWidth / scrollHeight / clientHeight`，
 *    再统一写 `scrollTop` 与状态，杜绝多张卡同时挂上时的读写交替重排；
 * 2. 画布正在切换（`session.isSwitching()`）或正在平移缩放（`isCanvasMoving()`）时延后到停稳再量，
 *    避免拖动画布时新挂上的展示卡在拖拽帧里触发同步排版。
 */
const overflowBatcher = (() => {
  const entries = new Map<HTMLDivElement, OverflowEntry>()
  const owners = new WeakMap<Element, HTMLDivElement>()
  const dirty = new Set<HTMLDivElement>()
  let waitingStill = false
  const waitingSessions = new Set<CanvasSession>()
  let observer: ResizeObserver | null = null

  const flush = (): void => {
    if (dirty.size === 0) return
    if (isCanvasMoving()) {
      if (!waitingStill) {
        waitingStill = true
        whenStill(() => {
          waitingStill = false
          flush()
        })
      }
      return
    }
    const ready: OverflowEntry[] = []
    for (const element of dirty) {
      const entry = entries.get(element)
      if (entry === undefined || !element.isConnected) {
        dirty.delete(element)
        continue
      }
      if (entry.session.isSwitching()) {
        if (!waitingSessions.has(entry.session)) {
          waitingSessions.add(entry.session)
          const stop = entry.session.subscribeSwitching(() => {
            if (entry.session.isSwitching()) return
            stop()
            waitingSessions.delete(entry.session)
            flush()
          })
        }
        continue
      }
      dirty.delete(element)
      ready.push(entry)
    }
    if (ready.length === 0) return
    // 第一轮只读：一次布局把所有展示卡的溢出量读齐。
    const reads = ready.map((entry) => {
      const el = entry.element
      return {
        entry,
        x: el.scrollWidth > el.clientWidth + 1,
        y: el.scrollHeight > el.clientHeight + 1,
        scrollHeight: entry.pin.current ? el.scrollHeight : null,
      }
    })
    // 第二轮只写：不再触发中途二次重排。
    for (const item of reads) {
      if (item.scrollHeight !== null) item.entry.element.scrollTop = item.scrollHeight
      item.entry.update({ x: item.x, y: item.y })
    }
  }

  const ensureObserver = (): ResizeObserver | null => {
    if (typeof ResizeObserver === 'undefined') return null
    if (observer === null) {
      observer = new ResizeObserver((list) => {
        for (const item of list) {
          const owner = owners.get(item.target)
          if (owner !== undefined) dirty.add(owner)
        }
        flush()
      })
    }
    return observer
  }

  return {
    observe(entry: OverflowEntry): () => void {
      const ro = ensureObserver()
      if (ro === null) return () => {}
      const { element } = entry
      const child = element.firstElementChild
      entries.set(element, entry)
      owners.set(element, element)
      ro.observe(element)
      if (child !== null) {
        owners.set(child, element)
        ro.observe(child)
      }
      return () => {
        entries.delete(element)
        dirty.delete(element)
        owners.delete(element)
        ro.unobserve(element)
        if (child !== null) {
          owners.delete(child)
          ro.unobserve(child)
        }
      }
    },
  }
})()

/**
 * 裁内容的那层（和展示区一样大）：量内容是不是真的超出了、超出的是哪一边（内容、字号、卡片大小变了都重量）。
 * `pin` 为真时停在最底下（日志跟着末尾）：没进交互时裁的就是这层，量完顺手拉到底。
 *
 * 只在共享 ResizeObserver 回调里批量量，挂上时不先量一次，平移或切图期间延到停稳后一起量。
 */
export function useOverflow(
  pin: boolean,
): [React.RefObject<HTMLDivElement>, { x: boolean; y: boolean }] {
  const session = useCanvasSession()
  const clip = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState({ x: false, y: false })
  const pinned = useRef(pin)
  pinned.current = pin
  useLayoutEffect(() => {
    const element = clip.current
    if (element === null) return
    return overflowBatcher.observe({
      element,
      pin: pinned,
      session,
      update: (next) => setOver((last) => (last.x === next.x && last.y === next.y ? last : next)),
    })
  }, [session])
  return [clip, over]
}

/**
 * 跟着末尾走（日志）：没进交互时裁的那层停在底下；进了交互展示区自己滚——一进来先到底，
 * 之后人还在底下（差一点也算）才跟着新内容往下走，往上翻着看时不拽回来。
 * 没进交互时由 {@link useOverflow} 的 `pin` 拉到底（它量尺寸时顺手拉），这里不再读尺寸：挂上时读会逼浏览器提前算样式、排版。
 */
export function useFollow(
  clip: React.RefObject<HTMLDivElement>,
  follow: boolean,
  interactive: boolean,
  content: unknown,
): void {
  const atBottom = useRef(true)
  const scroller = (): HTMLElement | null =>
    interactive ? (clip.current?.closest<HTMLElement>(`.${css.body}`) ?? null) : clip.current
  // 记住人在不在底下（进了交互才会自己滚）。
  useEffect(() => {
    if (!follow || !interactive) return
    const element = scroller()
    if (element === null) return
    const onScroll = (): void => {
      atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => element.removeEventListener('scroll', onScroll)
  })
  // 进出交互、开始跟随：回到底下。
  useLayoutEffect(() => {
    atBottom.current = true
    if (!interactive) return
    const element = scroller()
    if (follow && element !== null) element.scrollTop = element.scrollHeight
  }, [follow, interactive])
  // 新内容来了（`content` 只是「变了」的信号）：人在底下才跟。
  useLayoutEffect(() => {
    if (!interactive) return
    const element = scroller()
    if (follow && element !== null && atBottom.current) element.scrollTop = element.scrollHeight
  }, [content])
}

/** 这一份比上一份新加了什么：哪几项（行号或表格行号），连同一个交替的记号（每次更新换一个，高亮从头再淡一次）。 */
export interface Marks {
  items: ReadonlySet<number>
  parity: 0 | 1
}

/**
 * 内容变了（现在的文件更新了）：和上一份比出新的几项。比在渲染里做（不是等画完再补），新的行一出现就带着高亮，不闪一下。
 * 第一份不标；看旧版时卡片整个换一层（见 {@link RunFileView}），也不标。
 */
export function useMarks<V>(
  value: V,
  diff: (before: V, after: V) => ReadonlySet<number>,
): Marks | null {
  const [seen, setSeen] = useState<{ value: V; marks: Marks | null }>({ value, marks: null })
  if (seen.value !== value) {
    const items = diff(seen.value, value)
    const parity: 0 | 1 = seen.marks?.parity === 0 ? 1 : 0
    const next = { value, marks: items.size === 0 ? null : { items, parity } }
    setSeen(next)
    return next.marks
  }
  return seen.marks
}
