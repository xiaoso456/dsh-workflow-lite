import { describe, expect, it } from 'vitest'
import { type Packed, packRows } from '../../src/client/model/packRows.ts'
import { textWidth } from '../../src/client/model/textWidth.ts'

const W = 216
const GAP = 4

const widthsOf = (rows: Packed[][]): number[][] => rows.map((row) => row.map((one) => one.w))

/** 码好的排都要满足的几条。 */
function checkRows(widths: readonly number[], rows: Packed[][]): void {
  expect(
    rows
      .flat()
      .map((one) => one.index)
      .sort((a, b) => a - b),
  ).toEqual(widths.map((_, i) => i))
  for (const row of rows) {
    let x = 0
    for (const one of row) {
      expect(one.x).toBe(x)
      expect(one.w).toBe(Math.min(widths[one.index] as number, W))
      x += one.w + GAP
    }
    expect(x - GAP).toBeLessThanOrEqual(W)
  }
  const heads = rows.map((row) => row[0]?.w ?? 0)
  expect(heads).toEqual([...heads].sort((a, b) => b - a))
  for (const row of rows) {
    const ws = row.map((one) => one.w)
    expect(ws).toEqual([...ws].sort((a, b) => b - a))
  }
}

describe('码排与估宽', () => {
  it('按宽度优先并排、超宽截断到一排宽、等宽按原序且空输入返回空', () => {
    const rows = packRows([60, 110, 90, 100, 70], W, GAP)
    expect(widthsOf(rows)).toEqual([[110, 100], [90, 70], [60]])
    expect(widthsOf(packRows([400], W, GAP))).toEqual([[W]])
    expect(packRows([], W, GAP)).toEqual([])
    expect(
      packRows([70, 70, 70, 70, 50], W, GAP).map((row) => row.map((one) => one.index)),
    ).toEqual([
      [0, 1, 4],
      [2, 3],
    ])
  })

  it('300 组随机宽度全部满足排布不变式，且 1000 块单次小于 50ms', () => {
    let seed = 7
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 300; round += 1) {
      const widths = Array.from({ length: 1 + Math.floor(rand() * 14) }, () =>
        Math.round(52 + rand() * 220),
      )
      checkRows(widths, packRows(widths, W, GAP))
    }

    const big = Array.from({ length: 1000 }, (_, i) => 52 + ((i * 37) % 170))
    packRows(big, W, GAP)
    const start = performance.now()
    for (let i = 0; i < 10; i += 1) packRows(big, W, GAP)
    expect((performance.now() - start) / 10).toBeLessThan(50)
  })

  it('中日韩字与西文估宽比例正确', () => {
    expect(textWidth('上次踩过的坑', 12)).toBe(72)
    expect(textWidth('iiii', 12)).toBeLessThan(textWidth('mmmm', 12))
    expect(textWidth('', 12)).toBe(0)
  })
})
