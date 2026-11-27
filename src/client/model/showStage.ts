/**
 * dsh-workflow-lite — 展示模式的展台：看板在流程下面按先后排，一排不超过流程宽（{@link showLayout} 用）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showStage
 */

import { displayFootprint } from '../../shared/display.ts'
import type { Sorted } from './showDocks.ts'
import { SHOW_GEO } from './showGeo.ts'
import type { ShowBoard } from './showLayout.ts'

/**
 * 摆展台：保留编辑时的大小，一排放不下就折行；比一排还宽的看板等比缩到一排宽（不放大）。
 * 一排的宽度是流程的宽度，流程很窄时至少 {@link SHOW_GEO.stageMinW}。
 */
export function placeStage(
  boards: Sorted['boards'],
  left: number,
  width: number,
  top: number,
): ShowBoard[] {
  const { boardGap, capH, stageMinW } = SHOW_GEO
  const rowW = Math.max(width, stageMinW)
  const out: ShowBoard[] = []
  let x = left
  let y = top
  let rowH = 0
  for (const board of boards) {
    const base = displayFootprint(board.display)
    const scale = Math.min(1, rowW / base.width)
    const w = base.width * scale
    const h = base.height * scale + capH
    if (x > left && x + w > left + rowW) {
      x = left
      y += rowH + boardGap
      rowH = 0
    }
    out.push({
      id: board.id,
      step: board.step,
      writers: board.writers,
      display: board.display,
      scale,
      x,
      y,
      w,
      h,
      frameY: y + capH,
    })
    rowH = Math.max(rowH, h)
    x += w + boardGap
  }
  return out
}
