/**
 * dsh-workflow-lite — 把一组宽度不一的箱子码成几排（展示模式里停在步骤上下的那些）。
 *
 * 像码货：从挨着卡片的那排往外码，每排先放剩下最宽的一块，再从宽到窄塞进放得下的；箱子保持自己的宽度、
 * 每排靠左。一块都塞不进去、又还有剩下的，就把打头那块缩到正好能和最窄的一块并排（两块都宽过半排时各占一半），
 * 所以除了最外一排，每排至少两块，不会有长名字独占一排；最外一排落单的那块也不比下面那排打头的宽。
 * 排按打头那块的宽窄排先后：宽的挨着卡片。
 *
 * 不保留原来的先后。n 块是 O(n²)，一边通常只有几块到十几块。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/packRows
 */

/** 码好的一块：原来的下标、码好后的宽度（可能被缩过）、在这一排里离左边多远。 */
export interface Packed {
  index: number
  w: number
  x: number
}

/** 把宽度为 `widths` 的箱子码成排，每排不超过 `maxW`，块与块之间隔 `gap`。返回的第一排挨着卡片。 */
export function packRows(widths: readonly number[], maxW: number, gap: number): Packed[][] {
  const half = Math.floor((maxW - gap) / 2)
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
    if (row.length === 1 && from < left.length) {
      // 找不到伴：和剩下最窄的一块并排，缩打头的那块。
      const partner = left.pop() as { index: number; w: number }
      partner.w = Math.min(partner.w, half)
      head.w = Math.min(head.w, maxW - gap - partner.w)
      row.push(partner)
    }
    rows.push(row)
  }
  // 落单的只会是最后码的那块：别比下面那排打头的宽，好留在最外面（前面几排的打头被缩过时会这样）。
  const last = rows[rows.length - 1]
  if (rows.length > 1 && last?.length === 1) {
    const lone = last[0] as { index: number; w: number }
    lone.w = Math.min(lone.w, ...rows.slice(0, -1).map((row) => (row[0] as { w: number }).w))
  }
  return rows
    .map((row, order) => ({ row, order }))
    .sort((a, b) => (b.row[0]?.w ?? 0) - (a.row[0]?.w ?? 0) || a.order - b.order)
    .map(({ row }) => {
      let x = 0
      return row.map((one) => {
        const at = x
        x += one.w + gap
        return { index: one.index, w: one.w, x: at }
      })
    })
}
