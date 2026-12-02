import { describe, expect, it } from 'vitest'
import { recordSaved } from '../../src/client/model/catalog.ts'
import type { GraphListResponse } from '../../src/shared/wire/graph.ts'

const list = (): GraphListResponse => ({
  workflows: [
    { name: 'a', nodeCount: 3, updatedAt: 300 },
    { name: 'b', nodeCount: 5, updatedAt: 200, versions: 2 },
    { name: 'c', nodeCount: 0, updatedAt: 100, invalid: true, reason: '坏了' },
  ],
  templates: { nodes: [] },
  warnings: [],
  tagColors: {},
  limits: { maxNodes: 400, saveDebounceMs: 800 },
})

describe('recordSaved', () => {
  it('不可变更新命中行的步骤数与时间戳（不倒退且清除损坏标记），未命中或空列表原样返回', () => {
    const before = list()
    const after = recordSaved(before, { name: 'b', nodeCount: 6, savedAt: 1000 })
    expect(after?.workflows[1]).toEqual({ name: 'b', nodeCount: 6, updatedAt: 1000, versions: 2 })
    expect(after?.workflows[0]).toBe(before.workflows[0])
    expect(after?.limits).toBe(before.limits)
    expect(before.workflows[1]?.updatedAt).toBe(200)

    expect(recordSaved(before, { name: 'c', nodeCount: 4, savedAt: 1000 })?.workflows[2]).toEqual({
      name: 'c',
      nodeCount: 4,
      updatedAt: 1000,
    })
    expect(
      recordSaved(before, { name: 'a', nodeCount: 3, savedAt: 250 })?.workflows[0]?.updatedAt,
    ).toBe(300)
    expect(recordSaved(before, { name: 'zz', nodeCount: 1, savedAt: 1000 })).toBe(before)
    expect(recordSaved(null, { name: 'a', nodeCount: 1, savedAt: 1000 })).toBeNull()
  })
})
