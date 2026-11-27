/**
 * dsh-workflow-lite — 把一组宽度不一的箱子码成几排（展示模式里停在步骤上下的那些）。
 *
 * 像码货：从挨着卡片的那排往外码，每排先放剩下最宽的一块，再从宽到窄塞进放得下的；箱子保持自己的宽度
 * （只有比一排还宽的截到一排宽）、每排靠左。放不下就另起一排，不为了凑成两块去缩名字——名字给全比排得紧要紧。
 * 每排打头的从里往外越来越窄：宽的挨着卡片。
 *
 * 不保留原来的先后。n 块是 O(n²)，一边通常只有几块到十几块。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/packRows
 */

/** 码好的一块：原来的下标、码好后的宽度（比一排宽的截过）、在这一排里离左边多远。 */
export interface Packed {
  index: number
  w: number
  x: number
}

/** 把宽度为 `widths` 的箱子码成排，每排不超过 `maxW`，块与块之间隔 `gap`。返回的第一排挨着卡片。 */
export function packRows(widths: readonly number[], maxW: number, gap: number): Packed[][] {
  const left = widths
    .map((w, index) => ({ index, w: Math.min(w, maxW) }))
    .sort((a, b) => b.w - a.w || a.index - b.index)
  const rows: { index: number; w: number }[][] = []
  let from = 0
  while (from < left.length) {
    const head = left[from] as { index: number; w: number }
    from += 1
    const row = [head]
    let used = head.w
    // 剩下的已经从宽到窄排好：放得下的依次收进来，收走的从剩下的里抽掉（其余保持顺序）。
    let keep = from
    for (let i = from; i < left.length; i += 1) {
      const one = left[i] as { index: number; w: number }
      if (used + gap + one.w <= maxW) {
        used += gap + one.w
        row.push(one)
      } else {
        left[keep] = one
        keep += 1
      }
    }
    left.length = keep
    rows.push(row)
  }
  return rows.map((row) => {
    let x = 0
    return row.map((one) => {
      const at = x
      x += one.w + gap
      return { index: one.index, w: one.w, x: at }
    })
  })
}
