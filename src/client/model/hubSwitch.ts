/**
 * dsh-workflow-lite — 工作流中心顶栏切页调度与平滑过渡状态机：
 * 1. 把顶栏分段高亮（立即可见）与下方重内容切换拆开，连切冷页签时短暂合并，跳过路过的中间页；
 * 2. 维护「进场 / 退场 / 驻留 / 隐藏」四态：旧页留作底层滑出淡去（不重绘、不接指针），
 *    新页沿页签方向滑入浮现，播完后旧页切回 `content-visibility: hidden`，兼顾跟手与流畅过渡。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/hubSwitch
 */

export type HubPage =
  | 'runs'
  | 'workflows'
  | 'triggers'
  | 'memories'
  | 'discover'
  | 'storage'
  | 'settings'

/** 常驻复用的五个主页面（首次访问后保留在隐藏槽位中，切回零重建）。 */
export type KeptHubPage = 'runs' | 'workflows' | 'triggers' | 'memories' | 'discover'

export const KEPT_HUB_PAGES: readonly KeptHubPage[] = [
  'runs',
  'workflows',
  'triggers',
  'memories',
  'discover',
]

/** 换页滑动方向：向右切页为 `forward`，向左切页为 `backward`。 */
export type HubSlideDir = 'forward' | 'backward'

/** 单个页面槽位的展示阶段。 */
export type HubSlotPhase = 'active' | 'entering' | 'leaving' | 'hidden'

/** 正在进行中的一次两层交接。 */
export interface HubTransition {
  from: HubPage
  to: HubPage
  dir: HubSlideDir
  seq: number
  /** 目标页是否为首次挂载：冷页进场立刻拉数据；已常驻热页等滑入落定后再静默刷新，不打断过渡。 */
  cold: boolean
}

/** 两次切页点击落在这么短的窗口内视作「连切」。 */
export const HUB_RAPID_WINDOW_MS = 220

/** 连切时的短合并窗口：短于顶栏滑块 420ms 过渡，快速扫过多个页签时跳过路过的中间页，停手即落定。 */
export const HUB_RAPID_DEFER_MS = 90

/** 整段换页过渡时长（与 `hubDialog.module.css` 入场动画时长保持一致）。 */
export const HUB_TRANSITION_MS = 240

export function isKeptHubPage(page: HubPage): page is KeptHubPage {
  return (KEPT_HUB_PAGES as readonly HubPage[]).includes(page)
}

/**
 * 本次切页在「下一帧让顶栏滑块先上合成器」之前要不要额外并一拍：
 * - 单次点击（空闲且距离上次点击超过窗口）：0ms，和直接切一样快；
 * - 快速连切时短暂合并（90ms），跳过顺路经过的中间页签与过渡，停手直接从起点滑向终点。
 */
export function hubSwitchDeferMs(params: {
  now: number
  lastPickAt: number
  visited: boolean
}): number {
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

/** 根据当前页与进行中的交接，算出某页槽位的阶段。 */
export function slotPhaseOf(
  page: HubPage,
  shown: HubPage,
  transition: HubTransition | null,
): HubSlotPhase {
  if (page === shown) {
    return transition !== null && transition.to === page ? 'entering' : 'active'
  }
  if (transition !== null && transition.from === page) return 'leaving'
  return 'hidden'
}

/** 次页面（存储 / 设置）在激活或退场动画期间保持挂载，退完后卸载。 */
export function shouldMountSecondary(
  page: 'storage' | 'settings',
  shown: HubPage,
  transition: HubTransition | null,
): boolean {
  return page === shown || transition?.from === page
}

/**
 * 常驻主页面拿到的 `active` 信号（控制数据刷新、轮询与拖放拦截）：
 * - 驻留（`active`）或冷页首次进场（`entering && cold`）：`true`，立刻拉取数据；
 * - 已常驻热页进场（`entering && !cold`）：`false`，先以现成 DOM 零打断滑完，落定后再静默刷新；
 * - 退场（`leaving`）与隐藏（`hidden`）：`false`（退场期间 `KeepSlot` 冻结子树，落回 `hidden` 时统一收尾）。
 */
export function pageActiveOf(
  page: KeptHubPage,
  shown: HubPage,
  transition: HubTransition | null,
): boolean {
  if (page !== shown) return false
  return transition === null || transition.to !== page || transition.cold
}
