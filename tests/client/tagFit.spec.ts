import { describe, expect, it } from 'vitest'
import { fitTags, HOVER_GROW } from '../../src/client/ui/hub/workflows/tagFit.ts'

const chips = [50, 50, 50]
const tail = [56]
const all = 50 * 3 + 56 + 6 * 3

describe('fitTags', () => {
  it('按可用宽度（预留悬停增量）截断多余标签并算对数量，空列表与极窄均返回 0', () => {
    expect(fitTags(chips, tail, 26, 6, all + HOVER_GROW)).toBe(3)
    const two = 50 + 50 + 26 + 56 + 6 * 3
    expect(fitTags(chips, tail, 26, 6, all + HOVER_GROW - 1)).toBe(2)
    expect(fitTags(chips, tail, 26, 6, two + HOVER_GROW)).toBe(2)
    expect(fitTags(chips, tail, 26, 6, two + HOVER_GROW - 1)).toBe(1)
    expect(fitTags(chips, tail, 26, 6, 100)).toBe(0)
    expect(fitTags([], tail, 26, 6, 10)).toBe(0)
  })
})
