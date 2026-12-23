/**
 * dsh-workflow-lite — 一列东西每一行的 React 键（规矩见 `model/slotKeys.ts`）：`owner` 换了，行按位置沿用。
 *
 * 行留着，行里自己记的状态也就留着：开着没有、改到一半这类要跟着那一项走的，用 {@link useOwnState}。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useSlotKeys
 */

import { useRef } from 'react'
import { NO_SLOTS, slotKeys } from '../model/slotKeys.ts'

export function useSlotKeys(owner: string, ids: readonly string[]): (id: string) => string {
  const held = useRef(NO_SLOTS)
  const now = slotKeys(held.current, owner, ids)
  held.current = now
  return (id) => now.keys.get(id) ?? id
}
