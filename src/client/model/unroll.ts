/**
 * dsh-workflow-lite — 一列行增删时像抽屉一样拉出、推回：每一行从哪来、到哪去。
 *
 * 一段新加的行和它下面留着的行当成一整张：留着的滑多远，新的就从多远之外来，正好从上面那一行背后露出来；
 * 删掉的一段反过来，跟着下面留着的行一起推回上一行背后。末尾的一段下面没有行，就按整列的末端变了多少算。
 * 于是串着各行的那条线从头到尾不断开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/unroll
 */

/** 一行占的地方（相对列表顶端）。 */
export interface RowSpan {
  top: number
  height: number
}

export interface UnrollPlan<K> {
  /** 新加的：从落定处的多少像素之外来。 */
  entering: Map<K, RowMove<K>>
  /** 删掉的：从原处走多少像素。 */
  leaving: Map<K, RowMove<K>>
}

export interface RowMove<K> {
  by: number
  /** 同一处又删又加：藏不到别的行背后，淡着换。 */
  fade: boolean
  /** 在末尾（下面没有留着的行）。 */
  tail: boolean
  /** 上面紧挨着的那一行（两边都有的）：从它背后出来、回它背后去；没有就是列表顶端。 */
  gate: K | null
}

/** 一趟等间隔取多少个时刻。 */
const STEPS = 24

/**
 * 一行这一趟各时刻的位移：整段一起走，但还没轮到它露出来之前一直藏在 `gate` 那一行正背后，
 * 不会从更上面的行之间漏出来。
 *
 * `from` → `to`：整段走的一趟；`hide`：底边和挡着它的那一行对齐要挪多少；`gate`：那一行自己这一趟起点离落定处多远；
 * `ease`：时间进度到路程进度。
 */
export function rowPath(
  move: { from: number; to: number; hide: number; gate: number },
  ease: (t: number) => number,
): number[] {
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const done = ease(step / STEPS)
    const y = move.from + (move.to - move.from) * done
    return Math.max(y, move.hide + move.gate * (1 - done))
  })
}

/**
 * `before`、`after` 从上到下。`reach`：看得见的地方到哪为止，再往下的不算进要走的路（很长的一列不一下蹿过去）。
 * `tip`：上一次还没收完，末端此刻看上去在哪。
 */
export function unrollPlan<K>(
  before: ReadonlyMap<K, RowSpan>,
  after: ReadonlyMap<K, RowSpan>,
  reach: number,
  tip = 0,
): UnrollPlan<K> {
  const end = (rows: ReadonlyMap<K, RowSpan>): number => {
    const last = [...rows.values()].at(-1)
    return last === undefined ? 0 : Math.min(last.top + last.height, reach)
  }
  const added = gaps(after, before)
  const removed = gaps(before, after)
  const endBefore = end(before)
  const endAfter = end(after)
  /** 这一段下面留着的那一行往下挪了多少。 */
  const shift = (next: K | null, from: number): number => {
    const was = next === null ? undefined : before.get(next)
    const now = next === null ? undefined : after.get(next)
    return was === undefined || now === undefined ? endAfter - from : now.top - was.top
  }
  const plan: UnrollPlan<K> = { entering: new Map(), leaving: new Map() }
  for (const [next, { keys, gate }] of added) {
    const by = -shift(next, Math.max(endBefore, tip))
    const move = { by, fade: removed.has(next), tail: next === null, gate }
    for (const key of keys) plan.entering.set(key, move)
  }
  for (const [next, { keys, gate }] of removed) {
    const move = { by: shift(next, endBefore), fade: added.has(next), tail: next === null, gate }
    for (const key of keys) plan.leaving.set(key, move)
  }
  return plan
}

interface Gap<K> {
  keys: K[]
  /** 上面紧挨着的那一行（两边都有的）。 */
  gate: K | null
}

/** `rows` 里 `other` 没有的几行，按下面紧挨着的那一行（两边都有的）归成段；末尾那一段是 `null`。 */
function gaps<K>(
  rows: ReadonlyMap<K, unknown>,
  other: ReadonlyMap<K, unknown>,
): Map<K | null, Gap<K>> {
  const found = new Map<K | null, Gap<K>>()
  let own: Gap<K> = { keys: [], gate: null }
  for (const key of rows.keys()) {
    if (!other.has(key)) {
      own.keys.push(key)
      continue
    }
    if (own.keys.length > 0) found.set(key, own)
    own = { keys: [], gate: key }
  }
  if (own.keys.length > 0) found.set(null, own)
  return found
}
