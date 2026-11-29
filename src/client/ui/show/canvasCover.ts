/**
 * dsh-workflow-lite — 切编辑 / 展示时盖住换画布的那几帧：旧画布一卸掉，新画布还要摆视口、量卡片，
 * 有几帧什么都没有（藏着等摆好），一闪。切换那一刻把旧画布此刻的样子复制一份（静态 DOM，不归 React 管）
 * 原地盖着，新画布露出来的那一帧揭掉：
 * - 进展示：展示画布摆好视口、露出场景的那次提交里揭（ShowCanvas）；
 * - 回编辑：编辑画布的卡片量完、开始飞回来（或不放动效直接露出来）的那一刻揭（flyBack.ts）。
 * 新卡片的起点就是旧画布上同一张卡的位置，揭掉时接得上。
 *
 * 副本不带画布底下的点（新画布自己的点在下面），iframe 换成空块（见 {@link ghostClone}）。
 * 一直没揭（新画布出错、没东西可摆）时自己撤掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/canvasCover
 */

import { ghostClone } from '../kit/ghost.ts'

/** 编辑、展示两种画布的外层。 */
const CANVAS = '[data-testid="wl-canvas"], [data-testid="wl-show"]'
const COVER = 'data-canvas-cover'
/** 新画布一直没露出来时最多盖多久。 */
const COVER_MAX_MS = 1500

const timers = new WeakMap<Element, number>()

/**
 * 切换之前调用：`root` 里现在的画布原地留一张副本盖着。上一次切换的副本还盖着（新画布还没露出来就又切回去）时
 * 留着那一张——屏幕上看到的就是它，底下那个还藏着的画布不用再复制。
 */
export function coverCanvas(root: HTMLElement | null): void {
  const canvas = root?.querySelector<HTMLElement>(CANVAS)
  const layer = canvas?.parentElement
  if (canvas === null || canvas === undefined || layer === null || layer === undefined) return
  let cover = layer.querySelector<HTMLElement>(`:scope > [${COVER}]`)
  if (cover === null) {
    const ghost = ghostClone(canvas)
    ghost.node.querySelector('.react-flow__background')?.remove()
    ghost.node.setAttribute(COVER, '')
    ghost.node.style.zIndex = '1'
    ghost.place(layer)
    cover = ghost.node
  }
  const node = cover
  window.clearTimeout(timers.get(node))
  timers.set(
    node,
    window.setTimeout(() => node.remove(), COVER_MAX_MS),
  )
}

/** 新画布露出来了：揭掉 `root` 里盖着的副本。 */
export function uncoverCanvas(root: Element | null | undefined): void {
  if (root === null || root === undefined) return
  for (const cover of root.querySelectorAll(`[${COVER}]`)) {
    window.clearTimeout(timers.get(cover))
    cover.remove()
  }
}
