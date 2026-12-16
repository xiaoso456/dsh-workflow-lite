/**
 * dsh-workflow-lite — 缩放条里的整排图例换一版时（编辑 ↔ 展示、展示画布上有的几种变了、整块收起 / 摊开）的展开收起。
 *
 * 两版里都有的项是同一个元素（按 `data-legend-id`），字不动，只换样子（形变、换色，CSS 过渡，见 dock.module.css）；
 * 这里管位置：
 * - 只在旧的一版里有的：留个影子在原处收起（略缩、淡出，往左边收）；
 * - 只在新的一版里有的：从左边长出来（从略小放大、淡入）；
 * - 两版都有、被前后的增减挤动了的：从原处滑到新位置（FLIP），不跳。
 * 缩放条的底面由 useGlide 横向收放。放不下整排、收成「图例」按钮时不放。只动 transform / opacity，不插拔 React 管的元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/legendSwap
 */

import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { type Ghost, ghostClone } from '../kit/ghost.ts'
import { whenStill } from '../motion/canvasMoving.ts'
import { useCanvasSwitching } from '../motion/canvasSession.tsx'
import { afterLayout, afterPaint, EASE, REDUCED } from '../motion/shared.ts'

/** 挤动的项滑多久；收起的项缩多久；长出来的项长多久、晚多久起步（先让旁边的让开一点）。 */
const SLIDE_MS = 320
const OUT_MS = 200
const IN_MS = 280
const IN_LAG_MS = 60
/** 收起、长出来时缩到多小。 */
const SMALL = 0.5

/** 缩放条底面变窄前先等多久：收起的项还没缩完就收，会露在底面外面。 */
export const LEGEND_HOLD_MS = 80

interface Seen {
  left: number
  top: number
  ghost: Ghost
}

/** 相对 `root`（缩放条，定位的）的位置：按布局量（offsetLeft 一层层往上加），不带缩放条自己正在挪的 transform。 */
function offsetIn(el: HTMLElement, root: HTMLElement): { left: number; top: number } {
  let left = 0
  let top = 0
  let at: Element | null = el
  while (at instanceof HTMLElement && at !== root) {
    left += at.offsetLeft
    top += at.offsetTop
    at = at.offsetParent
  }
  return { left, top }
}

/** 图例里的各项（分隔线、每种线、连接点；「图例」按钮不算）。 */
function parts(slot: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>()
  for (const el of slot.querySelectorAll<HTMLElement>('[data-legend-id]')) {
    out.set(el.dataset.legendId ?? '', el)
  }
  return out
}

/** 整排图例这会儿摊开着、看得见（没有收成按钮、座位没藏）。 */
function spread(slot: HTMLElement): boolean {
  if (slot.hidden) return false
  const list = slot.querySelector('ul')
  return list !== null && getComputedStyle(list).visibility !== 'hidden'
}

/** 正在滑的项（再挤一次时从看上去的地方接着走）。 */
const sliding = new WeakMap<HTMLElement, Animation>()

interface Settled {
  dockWidth: number
  items: Map<string, Seen>
}

/**
 * `key` 是图例这一版的样子（哪种模式、有哪几种）；返回的 ref 挂到图例的座位上（它的父元素是定位的缩放条）。
 */
export function useLegendSwap(key: string): RefObject<HTMLSpanElement | null> {
  const slot = useRef<HTMLSpanElement>(null)
  /**
   * 上一版落定时的样子（位置 + 要收起的影子）。换版式时直接拿它当起点，
   * 渲染阶段不再量：那会儿刚插完一批节点，一次 `getComputedStyle` 会把整页样式重算一遍，几百张卡时很贵。
   */
  const settled = useRef<Settled | null>(null)
  const switching = useCanvasSwitching()
  const switchingRef = useRef(switching)
  switchingRef.current = switching

  useLayoutEffect(() => {
    // 消费即清空，防止连续切换期间同一组预克隆的影子被重复播放。
    const was = settled.current
    settled.current = null
    const node = slot.current
    const dock = node?.parentElement
    if (
      switchingRef.current ||
      was === null ||
      node === null ||
      !dock ||
      REDUCED?.matches === true
    ) {
      return
    }
    // 放到本帧排版后、画前再读样式与位置：换模式 / 换图同一次提交里挂着几百个新节点，
    // 在 useLayoutEffect 里立刻调 getComputedStyle / offsetLeft 会逼整页同步样式重算。
    return afterLayout(dock, () => {
      if (!node.isConnected || !dock.isConnected || switchingRef.current) return
      const now = spread(node) ? parts(node) : new Map<string, HTMLElement>()
      if (was.items.size === 0 && now.size === 0) return
      // 先把要读的都读完（新位置、正在滑的项此刻的位移、缩放条宽度），再一起放动画。
      const dockWidth = dock.offsetWidth
      const moves: { el: HTMLElement; from: number }[] = []
      const grows: HTMLElement[] = []
      for (const [id, el] of now) {
        const old = was.items.get(id)
        if (old === undefined) {
          grows.push(el)
          continue
        }
        const current = sliding.has(el) ? Number.parseFloat(getComputedStyle(el).translate) || 0 : 0
        const from = old.left + current - offsetIn(el, dock).left
        if (Math.abs(from) >= 0.5) moves.push({ el, from })
      }
      for (const { el, from } of moves) {
        sliding.get(el)?.cancel()
        const run = el.animate([{ translate: `${from}px 0` }, { translate: '0 0' }], {
          duration: SLIDE_MS,
          easing: EASE,
        })
        sliding.set(el, run)
        const forget = (): void => {
          if (sliding.get(el) === run) sliding.delete(el)
        }
        run.finished.then(forget, forget)
      }
      for (const el of grows) {
        el.animate(
          [
            { opacity: 0, scale: `${SMALL}`, transformOrigin: 'left center' },
            { opacity: 1, scale: '1', transformOrigin: 'left center' },
          ],
          {
            duration: IN_MS,
            delay: was.items.size === 0 ? 0 : IN_LAG_MS,
            easing: EASE,
            fill: 'backwards',
          },
        )
      }
      // 缩放条本身宽度变过时旧坐标已过期，跳过退出影子以免错位。
      if (dockWidth !== was.dockWidth) return
      for (const [id, old] of was.items) {
        if (now.has(id)) continue
        const { ghost } = old
        Object.assign(ghost.node.style, {
          position: 'absolute',
          left: `${old.left}px`,
          top: `${old.top}px`,
          margin: '0',
          transformOrigin: 'left center',
        })
        ghost.place(dock)
        const out = ghost.node.animate(
          [
            { opacity: 1, scale: '1' },
            { opacity: 0, scale: `${SMALL}` },
          ],
          { duration: OUT_MS, easing: EASE, fill: 'forwards' },
        )
        const drop = (): void => ghost.node.remove()
        out.finished.then(drop, drop)
      }
    })
  }, [key])
  // 这一排画完且画布彻底停稳后再记一份，下次换版式直接用它当起点：
  // 切换刚结束时旧画布可能正在同帧卸载，延后到停稳 + 下一帧绘制后再量，避免逼出整页 `:has()` 样式重算。
  useEffect(() => {
    if (switching) return
    let alive = true
    let cancelPaint: (() => void) | null = null
    let timer = 0
    whenStill(() => {
      if (!alive || switchingRef.current) return
      cancelPaint = afterPaint(() => {
        if (!alive || switchingRef.current) return
        timer = window.setTimeout(() => {
          if (!alive || switchingRef.current) return
          const node = slot.current
          const dock = node?.parentElement
          if (node === null || !dock || !node.isConnected) return
          const items = new Map<string, Seen>()
          if (REDUCED?.matches !== true && spread(node)) {
            for (const [id, el] of parts(node)) {
              items.set(id, { ...offsetIn(el, dock), ghost: ghostClone(el) })
            }
          }
          settled.current = { dockWidth: dock.offsetWidth, items }
        }, 60)
      })
    })
    return () => {
      alive = false
      cancelPaint?.()
      window.clearTimeout(timer)
    }
  }, [key, switching])
  return slot
}
