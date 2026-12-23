/**
 * dsh-workflow-lite — 很长的一列滚到哪挂到哪，现在挂到第几行：换了列的是谁，先挂够一屏，滚到末尾再往下接。
 *
 * 已经挂着的行接着用，不先摘掉再补；同一份里增删照旧当场就全。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/growingRows
 */

export interface GrownRows {
  /** 列的是谁；`null` = 还没列过。 */
  readonly owner: string | null
  /** 一共几行、挂了前面几行。 */
  readonly count: number
  readonly shown: number
}

export const NO_ROWS: GrownRows = { owner: null, count: 0, shown: 0 }

/** 一屏放得下的行数（工作流中心最高 900px，一行 32px），多留一点。 */
const SCREEN = 32

/** 要列 `owner` 的 `count` 行了：现在挂几行。 */
export function rowsFor(before: GrownRows, owner: string, count: number): GrownRows {
  if (before.owner !== owner) {
    return { owner, count, shown: Math.min(count, Math.max(SCREEN, before.shown)) }
  }
  if (before.count === count) return before
  const whole = before.shown === before.count
  return { owner, count, shown: whole ? count : Math.min(before.shown, count) }
}

/** 还差 `rows` 行才接得上看得见的地方：往下接，一次至少一屏（拖着滚动条跳到底时一次接够）。 */
export function growRows(now: GrownRows, rows: number): GrownRows {
  return { ...now, shown: Math.min(now.count, now.shown + Math.max(SCREEN, rows)) }
}
