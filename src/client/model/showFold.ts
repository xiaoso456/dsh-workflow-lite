/**
 * dsh-workflow-lite — 展示模式折成几排时每排放几个位置（{@link showLayout} 用）。
 *
 * 换排的线在两排之间那一段要从右往左走（目标在它那一排里不比出发靠右）时，会横穿大半个画面，
 * 只能断开画（两头各画一小段，悬停才补上）；从左往右的照画。排数定了以后，每排的位置数在
 * 「均分 ±1」里挑：断开的线最少的优先，一样少时两排之间的真线少的优先，再一样挑更匀的。
 *
 * 纯函数，只看位置序号，不碰坐标。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showFold
 */

/** 一条线两头所在的位置（从 0 数）。 */
export interface FoldLine {
  from: number
  to: number
}

/** 一种折法：每排从第几个位置起；断开几条、两排之间画几条真线、多不匀、最长一排几个位置。 */
export interface Fold {
  starts: number[]
  cuts: number
  cross: number
  skew: number
  widest: number
}

/** 某个位置在第几排（`starts` 升序，第一个是 0）。 */
export function rowAt(starts: readonly number[], slot: number): number {
  let row = 0
  while (row + 1 < starts.length && (starts[row + 1] as number) <= slot) row += 1
  return row
}

/** 两头在不同排，且目标在它那一排里不比出发靠右：两排之间那一段从右往左，断开画。 */
export function isCut(starts: readonly number[], from: number, to: number): boolean {
  const a = rowAt(starts, from)
  const b = rowAt(starts, to)
  if (a === b) return false
  return to - (starts[b] as number) <= from - (starts[a] as number)
}

const better = (a: Fold, b: Fold): number =>
  a.cuts - b.cuts ||
  a.cross - b.cross ||
  a.skew - b.skew ||
  a.starts.join(',').localeCompare(b.starts.join(','))

/**
 * 折成 `ceil(count / perRow)` 排的几种折法，好的在前：除最后一排外每排 `perRow ± 1` 个位置，
 * 最后一排放剩下的（不超过 `perRow + 1`），第一排至少 `least` 个。逐排往下摆，每排只留最好的 `keep` 种。
 */
export function folds(
  count: number,
  perRow: number,
  least: number,
  lines: readonly FoldLine[],
  keep = 32,
): Fold[] {
  const rows = Math.ceil(count / perRow)
  if (rows <= 1) return [{ starts: [0], cuts: 0, cross: 0, skew: 0, widest: count }]
  // 每条线挂在它靠后的那一头上：摆到那一排时两头的排都定了。
  const byLater = new Map<number, FoldLine[]>()
  for (const line of lines) {
    const later = Math.max(line.from, line.to)
    byLater.set(later, [...(byLater.get(later) ?? []), line])
  }
  const ideal = count / rows
  let beam: Fold[] = [{ starts: [0], cuts: 0, cross: 0, skew: 0, widest: 0 }]
  for (let row = 0; row < rows; row += 1) {
    const next: Fold[] = []
    const last = row === rows - 1
    for (const part of beam) {
      const from = part.starts[row] as number
      const lens = last ? [count - from] : [perRow - 1, perRow, perRow + 1]
      for (const len of lens) {
        if (len < (row === 0 ? least : 1) || len > perRow + 1) continue
        const end = from + len
        const left = rows - 1 - row
        if (!last && (count - end < left || count - end > left * (perRow + 1))) continue
        let { cuts, cross } = part
        for (let slot = from; slot < end; slot += 1) {
          for (const line of byLater.get(slot) ?? []) {
            if (Math.min(line.from, line.to) >= from) continue
            if (isCut(part.starts, line.from, line.to)) cuts += 1
            else cross += 1
          }
        }
        next.push({
          starts: last ? part.starts : [...part.starts, end],
          cuts,
          cross,
          skew: part.skew + Math.abs(len - ideal),
          widest: Math.max(part.widest, len),
        })
      }
    }
    beam = next.sort(better).slice(0, keep)
  }
  return beam
}
