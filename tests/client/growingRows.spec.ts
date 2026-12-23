import { describe, expect, it } from 'vitest'
import { growRows, NO_ROWS, rowsFor } from '../../src/client/model/growingRows.ts'

describe('growingRows', () => {
  it('一屏放得下的当场就全；很长的先挂一屏，滚到末尾再接一屏', () => {
    expect(rowsFor(NO_ROWS, 'a', 9).shown).toBe(9)
    expect(rowsFor(NO_ROWS, '', 90).shown).toBe(32)
    const now = rowsFor(NO_ROWS, 'b', 90)
    expect(now.shown).toBe(32)
    expect(growRows(now, 3).shown).toBe(64)
    expect(growRows(growRows(now, 3), 3).shown).toBe(90)
  })

  it('拖着滚动条跳得远：一次接够看得见的地方', () => {
    expect(growRows({ owner: 'a', count: 100, shown: 32 }, 50).shown).toBe(82)
    expect(growRows({ owner: 'a', count: 100, shown: 32 }, 500).shown).toBe(100)
  })

  it('换了列的是谁：已经挂着的行接着用', () => {
    const long = { owner: 'a', count: 80, shown: 80 }
    expect(rowsFor(long, 'b', 100).shown).toBe(80)
    expect(rowsFor(long, 'c', 2).shown).toBe(2)
  })

  it('同一份里增删当场就全；还没挂全的不提前挂', () => {
    const whole = { owner: 'a', count: 40, shown: 40 }
    expect(rowsFor(whole, 'a', 41).shown).toBe(41)
    expect(rowsFor(whole, 'a', 39).shown).toBe(39)
    expect(rowsFor({ owner: 'a', count: 90, shown: 32 }, 'a', 91).shown).toBe(32)
  })
})
