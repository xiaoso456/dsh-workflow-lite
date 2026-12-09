import { describe, expect, it } from 'vitest'
import { cardRect, type Size } from '../../src/client/model/canvasGeometry.ts'
import { buildRoutes, type RouteBase } from '../../src/client/ui/canvas/flow/buildRoutes.ts'
import { bigGraph } from '../perf/bigGraph.ts'

describe('buildRoutes — 增量尺寸更新与全量重算完全一致', () => {
  it('部分卡片量出更大或更小尺寸后，沿用 RouteBase 增量算出的走线与从零全算一致', () => {
    const doc = bigGraph(4) // 100 张卡、167 条线
    const sizes = new Map<string, Size>()
    const routeBase: { current: RouteBase | null } = { current: null }

    // 初始按标称尺寸全算一次。
    buildRoutes({ doc, dragging: {}, sized: 0, sizes, routeBase })
    expect(routeBase.current).not.toBeNull()

    // 模拟一批卡片真实尺寸量出来（有的变高、有的变矮、有的变宽）。
    for (let i = 0; i < doc.nodes.length; i += 7) {
      const node = doc.nodes[i]
      if (node === undefined) continue
      const nom = cardRect(node, new Map())
      sizes.set(node.id, {
        width: nom.w + (i % 2 === 0 ? 18 : -10),
        height: nom.h + (i % 3 === 0 ? 44 : -14),
      })
    }

    const incremental = buildRoutes({ doc, dragging: {}, sized: 1, sizes, routeBase })
    const freshBase: { current: RouteBase | null } = { current: null }
    const fresh = buildRoutes({
      doc,
      dragging: {},
      sized: 1,
      sizes: new Map(sizes),
      routeBase: freshBase,
    })

    expect(incremental.handles).toEqual(fresh.handles)
    expect(incremental.used).toEqual(fresh.used)
    expect(incremental.lanes).toEqual(fresh.lanes)
    expect(incremental.bends).toEqual(fresh.bends)
    expect(incremental.shifts).toEqual(fresh.shifts)
    expect(incremental.labels).toEqual(fresh.labels)
    expect(incremental.chipShifts).toEqual(fresh.chipShifts)
  })
})
