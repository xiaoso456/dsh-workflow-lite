import { describe, expect, it } from 'vitest'
import { folds, isCut, rowAt } from '../../src/client/model/showFold.ts'
import { halves, polyLength } from '../../src/client/model/showPaths.ts'

describe('展示折行与折线对分', () => {
  it('rowAt 与 isCut：同行不断、往右下方不断，换行回左或回边向左才断', () => {
    expect([0, 2, 3, 4, 6].map((slot) => rowAt([0, 3, 6], slot))).toEqual([0, 0, 1, 1, 2])
    const starts = [0, 3]
    expect(isCut(starts, 0, 2)).toBe(false)
    expect(isCut(starts, 2, 3)).toBe(true)
    expect(isCut(starts, 1, 4)).toBe(true)
    expect(isCut(starts, 0, 4)).toBe(false)
    expect(isCut(starts, 4, 2)).toBe(false)
    expect(isCut(starts, 4, 0)).toBe(true)
  })

  it('folds：一排放得下不折，必须折行时优先断线最少且各排均匀并尊重首排下限', () => {
    const chain = (n: number) => Array.from({ length: n - 1 }, (_, i) => ({ from: i, to: i + 1 }))
    expect(folds(4, 4, 1, chain(4))).toEqual([
      { starts: [0], cuts: 0, cross: 0, skew: 0, widest: 4 },
    ])
    expect(folds(10, 4, 1, chain(10))[0]?.starts).toEqual([0, 3, 6])

    const lines = [...chain(8), { from: 1, to: 5 }]
    const [best] = folds(8, 4, 1, lines)
    expect(best?.starts).toEqual([0, 3])
    expect(best?.cuts).toBe(1)
    for (const fold of folds(8, 4, 4, lines)) expect(fold.starts[1]).toBeGreaterThanOrEqual(4)
  })

  it('halves 与 polyLength：两条半段从两端走到中点', () => {
    const [a, b] = halves([
      [0, 0],
      [0, 10],
      [30, 10],
    ])
    expect(a.at(-1)).toEqual([10, 10])
    expect(b).toEqual([
      [30, 10],
      [10, 10],
    ])
    expect(polyLength(a)).toBe(20)
  })
})
