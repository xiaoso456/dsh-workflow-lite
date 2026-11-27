import { describe, expect, it } from 'vitest'
import { folds, isCut, rowAt } from '../../src/client/model/showFold.ts'
import { halves, polyLength } from '../../src/client/model/showPaths.ts'

describe('展示折行：断不断', () => {
  it('位置在第几排', () => {
    expect([0, 2, 3, 4, 6].map((slot) => rowAt([0, 3, 6], slot))).toEqual([0, 0, 1, 1, 2])
  })

  it('同一排不断；换排时目标在它那一排里不比出发靠右才断', () => {
    const starts = [0, 3]
    expect(isCut(starts, 0, 2)).toBe(false)
    expect(isCut(starts, 2, 3)).toBe(true) // 上一排末尾 → 下一排开头
    expect(isCut(starts, 1, 4)).toBe(true) // 正下方也算往回走
    expect(isCut(starts, 0, 4)).toBe(false) // 往右下
    expect(isCut(starts, 4, 2)).toBe(false) // 回边往右上
    expect(isCut(starts, 4, 0)).toBe(true) // 回边往左上
  })
})

describe('展示折行：挑折法', () => {
  const chain = (n: number) => Array.from({ length: n - 1 }, (_, i) => ({ from: i, to: i + 1 }))

  it('一排放得下就不折', () => {
    expect(folds(4, 4, 1, chain(4))).toEqual([
      { starts: [0], cuts: 0, cross: 0, skew: 0, widest: 4 },
    ])
  })

  it('一条直线怎么折都断一样多：挑最匀的', () => {
    expect(folds(10, 4, 1, chain(10))[0]?.starts).toEqual([0, 3, 6])
  })

  it('断得少的优先；每排在均分 ±1 里，第一排不少于给的下限', () => {
    const lines = [...chain(8), { from: 1, to: 5 }]
    const [best] = folds(8, 4, 1, lines)
    expect(best?.starts).toEqual([0, 3])
    expect(best?.cuts).toBe(1)
    for (const fold of folds(8, 4, 4, lines)) expect(fold.starts[1]).toBeGreaterThanOrEqual(4)
  })
})

describe('折线对半分', () => {
  it('两半各从一头走到正中', () => {
    const pts: [number, number][] = [
      [0, 0],
      [0, 10],
      [30, 10],
    ]
    const [a, b] = halves(pts)
    expect(a.at(-1)).toEqual([10, 10])
    expect(b).toEqual([
      [30, 10],
      [10, 10],
    ])
    expect(polyLength(a)).toBe(20)
  })
})
