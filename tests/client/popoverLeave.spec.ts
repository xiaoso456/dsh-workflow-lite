import { describe, expect, it } from 'vitest'
import { pointerMoved, shouldCloseOnLeave } from '../../src/client/model/popoverLeave.ts'

describe('popoverLeave', () => {
  it('区分指针真移动与框原地缩小触发的 pointerleave', () => {
    expect(pointerMoved(null, { x: 100, y: 200 })).toBe(true)
    expect(pointerMoved({ x: 100, y: 200 }, { x: 100, y: 200 })).toBe(false)
    expect(pointerMoved({ x: 100, y: 200 }, { x: 99, y: 200 })).toBe(true)
    expect(pointerMoved({ x: 100, y: 200 }, { x: 100, y: 201 })).toBe(true)
  })

  it('进入过下拉列表或点选过项目且未处于保持态时，移出即收起', () => {
    expect(shouldCloseOnLeave({ picked: false, entered: false, held: false })).toBe(false)
    expect(shouldCloseOnLeave({ picked: false, entered: true, held: false })).toBe(true)
    expect(shouldCloseOnLeave({ picked: true, entered: false, held: false })).toBe(true)
    expect(shouldCloseOnLeave({ picked: true, entered: true, held: false })).toBe(true)
    expect(shouldCloseOnLeave({ picked: false, entered: true, held: true })).toBe(false)
    expect(shouldCloseOnLeave({ picked: true, entered: true, held: true })).toBe(false)
  })
})
