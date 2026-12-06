/**
 * dsh-workflow-lite — 连线光带（FlowStreaks）的 DOM 槽位池。
 *
 * 宿主页面的 `:has()` 规则会让视图里任何一次元素插拔触发整页样式重算（100–250ms）；
 * 点卡、切卡、取消选中、展示模式悬停都会让连线光带反复启停。
 * 每个标签层（`LabelLayer`）维护一份可复用槽位池：用完的光带只藏起（`data-idle="true"`）不摘 DOM，
 * 下一条线活起来直接接过空槽位，避免在交互热路径上反复插拔元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/streakPool
 */

import css from './flowStreaks.module.css'

/** 一条线上最多几道光带（与 `FlowStreaks.tsx` 一致）。 */
export const MAX_STREAKS = 2

export interface StreakSlot {
  readonly root: HTMLDivElement
  readonly spans: readonly HTMLSpanElement[]
  /** 交替 `'a' | 'b'` 让每次复用都能重放 CSS 淡入关键帧，无需重挂元素。 */
  enterPhase: 'a' | 'b'
}

/** 每个 `LabelLayer` 容器对应的空闲槽位栈；画布卸载时随容器被 GC。 */
const pools = new WeakMap<HTMLElement, StreakSlot[]>()

function poolOf(layer: HTMLElement): StreakSlot[] {
  let pool = pools.get(layer)
  if (pool === undefined) {
    pool = []
    pools.set(layer, pool)
  }
  return pool
}

function createSlot(layer: HTMLElement): StreakSlot {
  const root = document.createElement('div')
  root.className = css.streaks
  const spans: HTMLSpanElement[] = []
  for (let i = 0; i < MAX_STREAKS; i += 1) {
    const span = document.createElement('span')
    span.className = css.streak
    root.appendChild(span)
    spans.push(span)
  }
  layer.appendChild(root)
  return { root, spans, enterPhase: 'a' }
}

/** 从指定标签层借一个光带槽位：优先复用空闲槽（零 DOM 插入），池空时新建一枚。 */
export function acquireStreakSlot(layer: HTMLElement): StreakSlot {
  const pool = poolOf(layer)
  const reused = pool.pop()
  const slot = reused ?? createSlot(layer)
  slot.enterPhase = slot.enterPhase === 'a' ? 'b' : 'a'
  slot.root.removeAttribute('data-idle')
  slot.root.setAttribute('data-leaving', 'false')
  slot.root.setAttribute('data-moving', 'false')
  slot.root.setAttribute('data-enter', slot.enterPhase)
  return slot
}

/** 更新槽位的颜色、半长与当前启用的光带条数（只给启用中的光带打 `wl-flow-streak`）。 */
export function configureStreakSlot(
  slot: StreakSlot,
  color: string,
  halfLength: number,
  activeCount: number,
): void {
  slot.root.style.setProperty('--wl-streak', color)
  slot.root.style.setProperty('--wl-streak-half', `${halfLength}px`)
  for (let i = 0; i < slot.spans.length; i += 1) {
    const span = slot.spans[i]
    if (span === undefined) continue
    if (i < activeCount) {
      span.setAttribute('data-testid', 'wl-flow-streak')
    } else {
      span.removeAttribute('data-testid')
    }
  }
}

/** 归还槽位到空闲池：不摘 DOM，清掉 `data-testid` 并隐藏，等下一条活起来的线复用。 */
export function releaseStreakSlot(layer: HTMLElement, slot: StreakSlot): void {
  for (const span of slot.spans) span.removeAttribute('data-testid')
  slot.root.setAttribute('data-idle', 'true')
  slot.root.setAttribute('data-leaving', 'false')
  slot.root.setAttribute('data-moving', 'false')
  slot.root.removeAttribute('data-enter')
  if (layer.isConnected && slot.root.parentNode === layer) {
    poolOf(layer).push(slot)
  }
}
