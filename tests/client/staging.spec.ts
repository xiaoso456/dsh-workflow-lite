/**
 * 一栏里暂存包的去留（createStaging）：读新的、停下时删掉手里那份，晚到的结果连同它的暂存一起不要，用掉了就不删。
 */

import { describe, expect, it } from 'vitest'
import { createStaging } from '../../src/client/app/staging.ts'

function staging() {
  const discarded: string[] = []
  return { value: createStaging((token) => discarded.push(token)), discarded }
}

describe('暂存包的去留', () => {
  it('收下的那份在开始新的一轮、停下时删掉', () => {
    const s = staging()
    const first = s.value.begin()
    expect(first.keep('a')).toBe(true)
    const second = s.value.begin()
    expect(s.discarded).toEqual(['a'])
    expect(first.live()).toBe(false)
    expect(second.keep('b')).toBe(true)
    s.value.stop()
    expect(s.discarded).toEqual(['a', 'b'])
    expect(second.live()).toBe(false)
  })

  it('作废的一轮晚到的暂存直接删掉，不顶掉手里那份', () => {
    const s = staging()
    const stale = s.value.begin()
    const fresh = s.value.begin()
    expect(fresh.keep('new')).toBe(true)
    expect(stale.keep('late')).toBe(false)
    expect(s.discarded).toEqual(['late'])
    s.value.stop()
    expect(s.discarded).toEqual(['late', 'new'])
  })

  it('同一轮又收一份：旧的删掉；收同一份不重复删', () => {
    const s = staging()
    const ticket = s.value.begin()
    ticket.keep('a')
    ticket.keep('a')
    expect(s.discarded).toEqual([])
    ticket.keep('b')
    expect(s.discarded).toEqual(['a'])
  })

  it('用掉了的不再删；停下几次也只删一次', () => {
    const s = staging()
    s.value.begin().keep('a')
    s.value.consumed()
    s.value.stop()
    expect(s.discarded).toEqual([])
    s.value.begin().keep('b')
    s.value.stop()
    s.value.stop()
    expect(s.discarded).toEqual(['b'])
  })
})
