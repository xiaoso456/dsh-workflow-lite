/**
 * dsh-workflow-lite — 展示模式里触发卡怎么摆。
 *
 * - 一列（`side`）：叠起来不比流程骨架（连同停靠条、「全流程」框）高，就在第一步左边竖着排一列，各自一根线接入口；
 *   整列尽量对着入口，在骨架上下沿之间挪，不让整张图变高。骨架很矮时也至少容得下 {@link SIDE_MIN} 张（多出的那点高可以接受）。
 * - 顶带（`band`）：再多就排到流程上方一条带子里，带宽跟流程一样宽（至少两列），从左往右、放不下折行；
 *   框成一组，整组一根线从带子底边落下、拐进入口。流程是横着长的，宽度已经被流程占了，空着的是流程上方。
 *
 * 纯函数，不碰界面；坐标是画布坐标。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showTriggers
 */

import { type Box, SHOW_GEO } from './showGeo.ts'
import { orthPath, type Pt } from './showPaths.ts'

export interface ShowTrigger extends Box {
  id: string
  /** 连到第一步入口的线；排在顶带里的各自不连（整组一根，见 {@link ShowTriggerBand}）。 */
  feed: string
}

/** 顶带：框住所有触发卡的那一框，和整组接到入口的一根线。 */
export interface ShowTriggerBand {
  box: Box
  /** 从框底落到入口；没有入口是空串。 */
  feed: string
}

/** 怎么摆：一列（带着骨架坐标里的上沿），或顶带。 */
export type TriggerPlan = { kind: 'side'; top: number } | { kind: 'band' }

/** 骨架再矮，一列也至少容得下几张。 */
const SIDE_MIN = 4

export const triggerStackH = (count: number): number =>
  count * SHOW_GEO.triggerH + (count - 1) * SHOW_GEO.triggerGap

/**
 * 挑摆法。`flow` 是骨架占的上下范围、`mid` 是第一步的中线（都是骨架坐标）。
 * 只看个数和骨架高，和视口、折行无关：同一张图每次摆法一样。
 */
export function planTriggers(
  count: number,
  flow: { top: number; bottom: number },
  mid: number,
): TriggerPlan {
  const total = triggerStackH(count)
  const height = flow.bottom - flow.top
  if (total > Math.max(height, triggerStackH(SIDE_MIN))) return { kind: 'band' }
  const centred = mid - total / 2
  // 骨架够高：在它的上下沿之间挪；不够高（容 SIDE_MIN 张的那种）就围着中线，上下各多出一点。
  const top = total <= height ? Math.min(Math.max(centred, flow.top), flow.bottom - total) : centred
  return { kind: 'side', top }
}

/** 一列：`x`、`w` 是那一列的位置，`into` 是第一步入口的圆心。 */
export function sideTriggers(
  ids: readonly string[],
  x: number,
  w: number,
  top: number,
  into: Pt | undefined,
): ShowTrigger[] {
  const G = SHOW_GEO
  return ids.map((id, i) => {
    const y = top + i * (G.triggerH + G.triggerGap)
    const cy = y + G.triggerH / 2
    const mx = x + w + 12
    const feed =
      into === undefined
        ? ''
        : orthPath([
            [x + w, cy],
            [mx, cy],
            [mx, into[1]],
            [into[0] - 5, into[1]],
          ])
    return { id, x, y, w, h: G.triggerH, feed }
  })
}

/**
 * 顶带：`flow` 是流程摆好以后占的范围（步骤、停靠条、线和小字都算上），带子压在它上方。
 * 落下来的线在入口左边竖着走（「全流程」框和第一步之间的空隙里），带子左沿不比它更靠右。
 */
export function bandTriggers(
  ids: readonly string[],
  flow: Box,
  into: Pt | undefined,
): { triggers: ShowTrigger[]; band: ShowTriggerBand } {
  const G = SHOW_GEO
  const dropX = into === undefined ? flow.x + G.bandIn : into[0] - G.bandDrop
  const left = Math.min(flow.x, dropX - G.bandIn)
  const pitch = G.triggerW + G.bandColGap
  const fits = Math.floor((flow.x + flow.w - left - 2 * G.bandPad + G.bandColGap) / pitch)
  const cols = Math.min(ids.length, Math.max(2, fits))
  const rows = Math.ceil(ids.length / cols)
  const w = cols * pitch - G.bandColGap + 2 * G.bandPad
  const h = G.bandTop + triggerStackH(rows) + G.bandPad
  const box: Box = { x: left, y: flow.y - G.bandOff - h, w, h }
  const triggers = ids.map((id, i) => ({
    id,
    x: box.x + G.bandPad + (i % cols) * pitch,
    y: box.y + G.bandTop + Math.floor(i / cols) * (G.triggerH + G.triggerGap),
    w: G.triggerW,
    h: G.triggerH,
    feed: '',
  }))
  const feed =
    into === undefined
      ? ''
      : orthPath([
          [dropX, box.y + box.h],
          [dropX, into[1]],
          [into[0] - 5, into[1]],
        ])
  return { triggers, band: { box, feed } }
}
