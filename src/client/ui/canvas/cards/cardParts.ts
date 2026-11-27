/**
 * dsh-workflow-lite — 卡片共用的小零件：卡种。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/cards/cardParts
 */

import type { CardKind } from '../../../model/connect.ts'

/** React Flow 节点类型 → 拖线起点的卡种。 */
export function cardKindOf(type: string | undefined): CardKind {
  return type === 'wfResource' ? 'resource' : type === 'wfInput' ? 'input' : 'step'
}
