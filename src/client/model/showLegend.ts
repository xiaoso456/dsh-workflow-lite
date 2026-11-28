/**
 * dsh-workflow-lite — 展示画布的图例要写哪几种：只写这张图上真有的（纯计算）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showLegend
 */

import { markParts } from './showLanes.ts'
import type { ShowLayout } from './showLayout.ts'

/**
 * 展示画布上能出现的几种东西：
 * - 流程线：`tint` 无条件的线（颜色跟着出发的步骤）、三种条件的小脸、`order` 只管先后的虚线、`bubble` 交接说明的气泡；
 * - 悬停步骤时亮出的虚线：读取、产出、更新、提问。
 */
export type ShowLegendKey =
  | 'tint'
  | 'passFace'
  | 'failFace'
  | 'customFace'
  | 'order'
  | 'bubble'
  | 'read'
  | 'produce'
  | 'update'
  | 'ask'

/** 图例里的先后：流程线几种在前，悬停虚线几种在后。 */
export const SHOW_LEGEND_ORDER: readonly ShowLegendKey[] = [
  'tint',
  'passFace',
  'failFace',
  'customFace',
  'order',
  'bubble',
  'read',
  'produce',
  'update',
  'ask',
]

/** 这张图上有哪几种（按 {@link SHOW_LEGEND_ORDER} 的先后）。 */
export function showLegendKeys(
  layout: Pick<ShowLayout, 'lines' | 'links'>,
): readonly ShowLegendKey[] {
  const seen = new Set<ShowLegendKey>()
  for (const line of layout.lines) {
    const { face } = markParts(line)
    if (face !== null) seen.add(`${face}Face`)
    if (line.when === 'always' && !line.orderOnly) seen.add('tint')
    if (line.orderOnly) seen.add('order')
    if (line.note !== undefined) seen.add('bubble')
  }
  for (const link of layout.links) {
    if (link.access !== 'board') seen.add(link.access)
  }
  return SHOW_LEGEND_ORDER.filter((key) => seen.has(key))
}
