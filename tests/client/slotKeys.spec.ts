import { describe, expect, it } from 'vitest'
import { NO_SLOTS, slotKeys } from '../../src/client/model/slotKeys.ts'

const list = (slots: ReturnType<typeof slotKeys>): string[] => [...slots.keys.values()]

describe('slotKeys', () => {
  it('换了列的是谁：按位置沿用，多出来的给新键，少了的不要', () => {
    const first = slotKeys(NO_SLOTS, 'a', ['x', 'y'])
    const longer = slotKeys(first, 'b', ['p', 'q', 'r'])
    expect(list(longer).slice(0, 2)).toEqual(list(first))
    expect(new Set(list(longer)).size).toBe(3)
    const shorter = slotKeys(longer, 'c', ['m'])
    expect(list(shorter)).toEqual(list(first).slice(0, 1))
  })

  it('同一份里按 id 认：删掉中间一行，其余的键不变；新加的是新键', () => {
    const before = slotKeys(NO_SLOTS, 'a', ['x', 'y', 'z'])
    const after = slotKeys(before, 'a', ['new', 'x', 'z'])
    expect(after.keys.get('x')).toBe(before.keys.get('x'))
    expect(after.keys.get('z')).toBe(before.keys.get('z'))
    expect(list(before)).not.toContain(after.keys.get('new'))
  })

  it('换位置不换键；同样的输入再算一遍结果一样', () => {
    const before = slotKeys(NO_SLOTS, 'a', ['x', 'y'])
    const moved = slotKeys(before, 'a', ['y', 'x'])
    expect(moved.keys.get('x')).toBe(before.keys.get('x'))
    expect(list(slotKeys(moved, 'a', ['y', 'x']))).toEqual(list(moved))
  })
})
