/**
 * dsh-workflow-lite — 工作流中心顶栏切页调度：把顶栏分段高亮（立即可见）与下方重内容切换拆开，
 * 并在快速连切多个页签时合并中间态，避免顺路经过的页签把主线程堵死。
 *
 * 与 `model/switchTarget.ts`（左上角工作流下拉切换）同一设计原则：
 * - 单次点击：顶栏滑块当帧出发，内容槽位排到下一帧（0ms 额外等待），已常驻的页签只翻可见态；
 * - 快速连切：落在窗口内的连续点击短暂合并（90ms），跳过路过的冷页签，停手即落到最后点中的页签。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/hubSwitch
 */

export type HubPage = 'runs' | 'workflows' | 'triggers' | 'memories' | 'storage' | 'settings'

/** 常驻复用的四个主页面（首次访问后保留在隐藏槽位中，切回零重建）。 */
export type KeptHubPage = 'runs' | 'workflows' | 'triggers' | 'memories'

export const KEPT_HUB_PAGES: readonly KeptHubPage[] = ['runs', 'workflows', 'triggers', 'memories']

/** 两次切页点击落在这么短的窗口内视作「连切」。 */
export const HUB_RAPID_WINDOW_MS = 220

/** 连切到尚未挂载过的冷页签时合并等待时长：短于顶栏滑块 420ms 过渡，停手即挂载目标页。 */
export const HUB_RAPID_DEFER_MS = 90

export function isKeptHubPage(page: HubPage): page is KeptHubPage {
  return page === 'runs' || page === 'workflows' || page === 'triggers' || page === 'memories'
}

/**
 * 本次切页在「下一帧让顶栏滑块先上合成器」之前要不要额外并一拍：
 * - 已常驻的页签切回只需翻可见属性，不额外等（0ms）；
 * - 首次单点冷页签不额外等（0ms）；
 * - 快速连切时路过冷页签合并 `HUB_RAPID_DEFER_MS`，避免白白挂载中间页签。
 */
export function hubSwitchDeferMs(params: {
  now: number
  lastPickAt: number
  visited: boolean
}): number {
  if (params.visited) return 0
  if (params.lastPickAt > 0 && params.now - params.lastPickAt < HUB_RAPID_WINDOW_MS) {
    return HUB_RAPID_DEFER_MS
  }
  return 0
}

/** 把常驻页签记入已访问集合；非主页面或已在集合里时沿用原集合引用。 */
export function recordVisitedPage(
  visited: ReadonlySet<KeptHubPage>,
  page: HubPage,
): ReadonlySet<KeptHubPage> {
  if (!isKeptHubPage(page) || visited.has(page)) return visited
  const next = new Set(visited)
  next.add(page)
  return next
}
