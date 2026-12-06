/**
 * 时刻框的算术：走一步、滚轮落整 5 分、打字认几位。
 */

import { describe, expect, it } from 'vitest'
import { stepClock, typeClock } from '../../src/client/ui/kit/clockMath.ts'

const at = (h: number, m: number): number => h * 60 + m

describe('clockMath', () => {
  it('stepClock：时绕回、分按步进与 Shift 进位、滚轮按 5 分钟整格走', () => {
    expect(stepClock(at(9, 30), 'hour', 1)).toBe(at(10, 30))
    expect(stepClock(at(23, 30), 'hour', 1)).toBe(at(0, 30))
    expect(stepClock(at(0, 5), 'hour', -1)).toBe(at(23, 5))
    expect(stepClock(at(9, 59), 'minute', 1)).toBe(at(10, 0))
    expect(stepClock(at(9, 0), 'minute', -1, { big: true })).toBe(at(8, 50))
    expect(stepClock(at(9, 3), 'minute', 1, { wheel: true })).toBe(at(9, 5))
    expect(stepClock(at(9, 3), 'minute', -1, { wheel: true })).toBe(at(9, 0))
    expect(stepClock(at(23, 55), 'minute', 1, { wheel: true })).toBe(at(0, 0))
  })

  it('typeClock：自动判断何时输完两位并钳制超界分钟/小时', () => {
    expect(typeClock(at(9, 15), 'hour', '1')).toEqual({ minutes: at(1, 15), done: false })
    expect(typeClock(at(9, 15), 'hour', '17')).toEqual({ minutes: at(17, 15), done: true })
    expect(typeClock(at(9, 15), 'hour', '7')).toEqual({ minutes: at(7, 15), done: true })
    expect(typeClock(at(9, 15), 'hour', '29').minutes).toBe(at(23, 15))
    expect(typeClock(at(9, 15), 'minute', '4')).toEqual({ minutes: at(9, 4), done: false })
    expect(typeClock(at(9, 15), 'minute', '7')).toEqual({ minutes: at(9, 7), done: true })
    expect(typeClock(at(9, 15), 'minute', '45')).toEqual({ minutes: at(9, 45), done: true })
  })
})
