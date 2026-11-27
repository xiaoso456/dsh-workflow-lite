import { describe, expect, it } from 'vitest'
import { type Packed, packRows } from '../../src/client/model/packRows.ts'
import { textWidth } from '../../src/client/model/textWidth.ts'

const W = 216
const GAP = 4

const widthsOf = (rows: Packed[][]): number[][] => rows.map((row) => row.map((one) => one.w))

/** 码好的排都要满足的几条。 */
function checkRows(widths: readonly number[], rows: Packed[][]): void {
  // 每块恰好出现一次。
  expect(
    rows
      .flat()
      .map((one) => one.index)
      .sort((a, b) => a - b),
  ).toEqual(widths.map((_, i) => i))
  for (const row of rows) {
    // 靠左、依次排开、不超过一排宽；块只会被缩，不会被撑。
    let x = 0
    for (const one of row) {
      expect(one.x).toBe(x)
      expect(one.w).toBeLessThanOrEqual(Math.min(widths[one.index] as number, W))
      expect(one.w).toBeGreaterThan(0)
      x += one.w + GAP
    }
    expect(x - GAP).toBeLessThanOrEqual(W)
  }
  // 除了最外一排，每排至少两块。
  expect(rows.slice(0, -1).every((row) => row.length >= 2)).toBe(true)
  // 每排打头那块从里往外越来越窄，排内宽的靠左。
  const heads = rows.map((row) => row[0]?.w ?? 0)
  expect(heads).toEqual([...heads].sort((a, b) => b - a))
  for (const row of rows) {
    const ws = row.map((one) => one.w)
    expect(ws).toEqual([...ws].sort((a, b) => b - a))
  }
}

describe('码排', () => {
  it('放得下就并排、保持自己的宽度；宽的挨着卡片', () => {
    const rows = packRows([60, 110, 90, 100, 70], W, GAP)
    expect(widthsOf(rows)).toEqual([[110, 100], [90, 70], [60]])
    expect(rows[0]?.map((one) => one.index)).toEqual([1, 3])
  })

  it('长名字找不到伴：缩到正好能和最窄的一块并排，不独占一排', () => {
    const rows = packRows([180, 175, 90, 95], W, GAP)
    expect(widthsOf(rows)).toEqual([
      [W - GAP - 90, 90],
      [W - GAP - 95, 95],
    ])
    checkRows([180, 175, 90, 95], rows)
  })

  it('两块都宽过半排：各占一半', () => {
    const rows = packRows([200, 190], W, GAP)
    expect(widthsOf(rows)).toEqual([[106, 106]])
  })

  it('前面几排被缩过、最后落单一块：它也不比下面的宽，留在最外面', () => {
    const rows = packRows([200, 190, 180], W, GAP)
    expect(widthsOf(rows)).toEqual([[106, 106], [106]])
    expect(rows[1]?.[0]?.index).toBe(1)
  })

  it('只有一块：保持自己的宽度（超过一排宽时截到一排宽）', () => {
    expect(widthsOf(packRows([90], W, GAP))).toEqual([[90]])
    expect(widthsOf(packRows([400], W, GAP))).toEqual([[W]])
    expect(packRows([], W, GAP)).toEqual([])
  })

  it('一样宽时按原来的先后', () => {
    const rows = packRows([70, 70, 70, 70, 50], W, GAP)
    expect(rows.map((row) => row.map((one) => one.index))).toEqual([
      [0, 1, 4],
      [2, 3],
    ])
  })

  it('随便给一组宽度都满足那几条', () => {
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
  })

  it('块再多也快：O(n²)，一千块几毫秒', () => {
    const widths = Array.from({ length: 1000 }, (_, i) => 52 + ((i * 37) % 170))
    packRows(widths, W, GAP)
    const start = performance.now()
    for (let i = 0; i < 10; i += 1) packRows(widths, W, GAP)
    expect((performance.now() - start) / 10).toBeLessThan(50)
  })
})

describe('估文字宽度', () => {
  it('中日韩字一个字号宽，西文窄字比宽字窄', () => {
    expect(textWidth('上次踩过的坑', 12)).toBe(72)
    expect(textWidth('iiii', 12)).toBeLessThan(textWidth('mmmm', 12))
    expect(textWidth('', 12)).toBe(0)
    expect(textWidth('docs/architecture', 12)).toBeGreaterThan(70)
  })
})
