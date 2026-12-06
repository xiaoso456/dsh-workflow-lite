/**
 * dsh-workflow-lite — 工作流中心左栏点选调度状态机：
 *
 * 把「左栏高亮（立刻跟手）」和「右栏详情切换（等高亮条先上合成器 + 必要冷预读）」拆成两层，
 * 四个主页签（运行实例、工作流、触发、记忆）共用同一套节奏与仲裁规则（对齐顶栏 `switchTarget.ts`）：
 * - 单次点击且当前空闲：零额外合并等待（仅让高亮条先画出一帧再切右栏，不堵按下去那一帧）；
 * - 快速连点或上一项仍在冷预读中：短暂合并（{@link HUB_PICK_DEFER_MS}），跳过路过的中间项，
 *   不白发中间 RPC、不反复重绘右栏，停手立刻落到最后点中的那一项；
 * - 冷预读统一限时（{@link HUB_PICK_PRIME_CAP_MS}）：快读（如本地 SQLite 几毫秒）无闪屏直切右栏，
 *   慢读绝不无限期卡住右栏，左栏则始终在首帧即落定，不受加载快慢牵连。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/hubPick
 */

/** 两次点击落在这个窗口内视作「连点」：左栏高亮照常跟手，右栏切入与预读短暂合并。 */
export const HUB_PICK_RAPID_WINDOW_MS = 220

/** 连点或正在冷预读时的合并窗口：短于高亮条 400ms 滑行，停手立刻加载最后一项。 */
export const HUB_PICK_DEFER_MS = 90

/** 右栏冷预读最多等待时长：超时即切过去展示头部与加载态，不让慢请求把右栏无限卡住。 */
export const HUB_PICK_PRIME_CAP_MS = 160

/**
 * 本次点选在「等高亮条先上合成器」之前要不要额外并一拍：
 * - 空闲单点：0ms，次帧即刻启动预读或切换右栏；
 * - 快速连点或已有冷预读在途：并入 {@link HUB_PICK_DEFER_MS}，跳过路过的中间项。
 */
export function hubPickDeferMs(params: {
  now: number
  lastPickAt: number
  priming: boolean
}): number {
  if (params.priming) return HUB_PICK_DEFER_MS
  if (params.lastPickAt > 0 && params.now - params.lastPickAt < HUB_PICK_RAPID_WINDOW_MS) {
    return HUB_PICK_DEFER_MS
  }
  return 0
}

/**
 * 结合当前可见条目列表，算出左栏应高亮哪一项、右栏应展示哪一项：
 * - 左栏优先认 `highlighted`（用户刚点下的项），不在列表中时回退到 `committed`，再回退到第一项；
 * - 右栏优先认 `committed`（已落定项），不在列表中时回退到第一项。
 */
export function resolveHubPick<T>(params: {
  items: readonly T[]
  keyOf(item: T): string
  highlighted: string | null
  committed: string | null
}): {
  highlighted: T | undefined
  committed: T | undefined
} {
  const { items, keyOf, highlighted, committed } = params
  const find = (id: string | null): T | undefined =>
    id === null ? undefined : items.find((item) => keyOf(item) === id)
  const detail = find(committed) ?? items[0]
  const side = find(highlighted) ?? detail
  return { highlighted: side, committed: detail }
}
