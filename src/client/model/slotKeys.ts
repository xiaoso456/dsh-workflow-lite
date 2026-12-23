/**
 * dsh-workflow-lite — 右栏里的一列东西，换了列的是谁时行按位置沿用：第几行还是第几行，只换里面的字，不整列卸掉重挂。
 *
 * 同一份里照旧按每一项自己的 id 认：删掉中间一行，没的就是那一行，其余滑过去；新加的是新的一行。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/slotKeys
 */

export interface SlotKeys {
  /** 列的是谁（哪张工作流、哪个来源）。 */
  readonly owner: string
  /** 每一项的键，按现在的先后。 */
  readonly keys: ReadonlyMap<string, string>
  /** 下一个没用过的号。 */
  readonly next: number
}

export const NO_SLOTS: SlotKeys = { owner: '', keys: new Map(), next: 0 }

/** `ids` 现在各用哪个键：换了 `owner` 按位置沿用上一份的，多出来的给新的；没换就按 id。 */
export function slotKeys(before: SlotKeys, owner: string, ids: readonly string[]): SlotKeys {
  const swapped = before.owner !== owner
  const slots = [...before.keys.values()]
  let { next } = before
  const keys = new Map<string, string>()
  ids.forEach((id, at) => {
    const kept = swapped ? slots[at] : before.keys.get(id)
    if (kept !== undefined) {
      keys.set(id, kept)
      return
    }
    keys.set(id, `slot${next}`)
    next += 1
  })
  return { owner, keys, next }
}
