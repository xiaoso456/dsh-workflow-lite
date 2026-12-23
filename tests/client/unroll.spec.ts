import { describe, expect, it } from 'vitest'
import { type RowSpan, rowPath, unrollPlan } from '../../src/client/model/unroll.ts'

/** 从上到下排好：名字、多高（缺省 32）。 */
const rows = (...list: (string | [string, number])[]): Map<string, RowSpan> => {
  let top = 0
  return new Map(
    list.map((item) => {
      const [key, height] = typeof item === 'string' ? [item, 32] : item
      const span = { top, height }
      top += height
      return [key, span]
    }),
  )
}
const FAR = 10_000

describe('unrollPlan', () => {
  it('末尾多出几行：整段从最后一行背后出来；少了几行：整段推回去', () => {
    const grow = unrollPlan(rows('a', 'b'), rows('a', 'b', 'c', 'd'), FAR)
    expect([...grow.entering]).toEqual([
      ['c', { by: -64, fade: false, tail: true, gate: 'b' }],
      ['d', { by: -64, fade: false, tail: true, gate: 'b' }],
    ])
    const shrink = unrollPlan(rows('a', 'b', 'c', 'd'), rows('a', 'b'), FAR)
    expect(shrink.entering.size).toBe(0)
    expect([...shrink.leaving.values()].map(({ by }) => by)).toEqual([-64, -64])
  })

  it('中间插一行、删一行：和下面留着的行走一样远', () => {
    expect(unrollPlan(rows('a', 'c'), rows('a', 'b', 'c'), FAR).entering.get('b')).toEqual({
      by: -32,
      fade: false,
      tail: false,
      gate: 'a',
    })
    expect(unrollPlan(rows('a', 'b', 'c'), rows('a', 'c'), FAR).leaving.get('b')?.by).toBe(-32)
  })

  it('「没存的改动」换成刚存的那一版：同一处，淡着换，跟着下面的行走', () => {
    const plan = unrollPlan(rows(['now', 40], 'a'), rows('new', 'a'), FAR)
    expect(plan.entering.get('new')).toEqual({ by: 8, fade: true, tail: false, gate: null })
    expect(plan.leaving.get('now')).toEqual({ by: -8, fade: true, tail: false, gate: null })
  })

  it('顶上去掉一行、末尾也少了：各走各的', () => {
    const plan = unrollPlan(rows(['now', 40], 'a', 'b'), rows('a'), FAR)
    expect(plan.leaving.get('now')?.by).toBe(-40)
    expect(plan.leaving.get('b')?.by).toBe(-72)
  })

  it('看不见的不算路程；上一次还没收完就从那里接着拉', () => {
    const long = rows('a', ...Array.from({ length: 50 }, (_, n) => `r${n}`))
    expect(unrollPlan(rows('a'), long, 320).entering.get('r0')?.by).toBe(32 - 320)
    expect(unrollPlan(rows('a'), rows('a', 'b', 'c'), FAR, 60).entering.get('b')?.by).toBe(-36)
  })
})

describe('rowPath', () => {
  const linear = (t: number): number => t

  it('整段一起走，没轮到的先藏在挡着的那一行正背后', () => {
    const path = rowPath({ from: -96, to: 0, hide: -32, gate: 0 }, linear)
    expect([path[0], path[12], path[18], path.at(-1)]).toEqual([-32, -32, -24, 0])
  })

  it('挡着的那一行自己也在动：跟着它', () => {
    const path = rowPath({ from: 0, to: -136, hide: -72, gate: 40 }, linear)
    expect([path[0], path.at(-1)]).toEqual([0, -72])
    expect(path[12]).toBe(-52)
  })
})
