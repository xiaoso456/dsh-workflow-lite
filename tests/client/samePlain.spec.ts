/**
 * `src/client/model/samePlain.ts`：逐项比内容（口径同 JSON）、读回来的数据结构共享。
 */

import { describe, expect, it } from 'vitest'
import { samePlain, shareSame } from '../../src/client/model/samePlain.ts'

describe('samePlain', () => {
  it('按 JSON 口径深比内容（键序无关、undefined 等同缺键、NaN 相等），并区分结构差异', () => {
    expect(samePlain({ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 })).toBe(true)
    expect(samePlain({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(samePlain({ a: undefined }, { a: null })).toBe(false)
    expect(samePlain(Number.NaN, Number.NaN)).toBe(true)

    for (const [a, b] of [
      [{ a: 1 }, { a: 2 }],
      [
        [1, 2],
        [1, 2, 3],
      ],
      [[], {}],
      ['1', 1],
      [{ a: 1 }, { a: 1, b: 2 }],
    ] as const) {
      expect(samePlain(a, b)).toBe(false)
    }

    const sample = { id: 'e', data: { lane: { x: 1, y: [2, 3] }, points: null } }
    expect(samePlain(sample, JSON.parse(JSON.stringify(sample)))).toBe(true)
  })

  it('跳过的键在任何层忽略，未跳过的函数仅按引用相等', () => {
    const skip = new Set(['onPick'])
    expect(
      samePlain({ data: { onPick: () => 1, x: 1 } }, { data: { onPick: () => 2, x: 1 } }, skip),
    ).toBe(true)
    expect(samePlain({ data: { onPick: () => 1, x: 1 } }, { data: { x: 1 } }, skip)).toBe(true)
    const f = (): number => 1
    expect(samePlain({ f }, { f })).toBe(true)
    expect(samePlain({ f }, { f: (): number => 1 })).toBe(false)
  })
})

describe('shareSame', () => {
  it('整份相同返回原引用，局部变更时未改分支沿用旧对象', () => {
    const prev = {
      mtime: 1,
      state: { nodes: { a: { status: 'done' }, b: { status: 'running' } } },
      document: { nodes: [{ id: 'a' }, { id: 'b' }] },
    }
    expect(shareSame(prev, JSON.parse(JSON.stringify(prev)))).toBe(prev)

    const next = {
      mtime: 2,
      state: { nodes: { a: { status: 'done' }, b: { status: 'done' } } },
      document: { nodes: [{ id: 'a' }, { id: 'b' }] },
    }
    const merged = shareSame(prev, next)
    expect(merged).toEqual(next)
    expect(merged).not.toBe(prev)
    expect(merged.document).toBe(prev.document)
    expect(merged.state.nodes.a).toBe(prev.state.nodes.a)
    expect(merged.state.nodes.b).not.toBe(prev.state.nodes.b)
  })

  it('增删键/数组长度变化返回新对象，无旧值或类型不匹配原样返回新值', () => {
    const prev = { a: [1, 2], b: 1 }
    expect(shareSame(prev, { a: [1, 2] })).toEqual({ a: [1, 2] })
    expect(shareSame(prev, { a: [1, 2], b: 1, c: 1 })).not.toBe(prev)
    expect(shareSame(prev, { a: [1], b: 1 }).a).toEqual([1])
    const fresh = { a: 1 }
    expect(shareSame(null, fresh)).toBe(fresh)
    expect(shareSame([1], fresh)).toBe(fresh)
  })
})
