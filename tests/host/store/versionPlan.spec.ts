import { describe, expect, it } from 'vitest'

import { type ImportVersion, planVersions } from '../../../src/host/store/versionPlan.ts'
import type { StoredVersion } from '../../../src/host/store/versions.ts'
import { NODE_TYPE, type WorkflowDocument } from '../../../src/shared/types.ts'

function doc(prompt: string, zoom = 1): WorkflowDocument {
  return {
    nodes: [{ id: 'a', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom },
  }
}

function stored(n: number, prompt: string, upstream?: number): StoredVersion {
  return {
    n,
    createdAt: n,
    note: '',
    document: doc(prompt),
    ...(upstream === undefined ? {} : { upstream }),
  }
}

function incoming(n: number, prompt: string, upstream?: number): ImportVersion {
  return {
    n,
    createdAt: n,
    note: '',
    document: doc(prompt),
    ...(upstream === undefined ? {} : { upstream }),
  }
}

describe('planVersions', () => {
  it('新建时保留包里的编号', () => {
    const plan = planVersions([], [incoming(2, 'x'), incoming(5, 'y')], 'new')
    expect(plan.planned.map((entry) => entry.n)).toEqual([2, 5])
    expect(plan.placed).toEqual([
      { from: 2, to: 2 },
      { from: 5, to: 5 },
    ])
    expect(plan.duplicates).toEqual([])
  })

  it('并入时接着最大编号往上数，内容一样的落到已有那一版（视口不算内容）', () => {
    const existing = [stored(1, 'a'), stored(3, 'b')]
    const plan = planVersions(
      existing,
      [incoming(1, 'b'), { ...incoming(2, 'c'), document: doc('c', 2) }, incoming(3, 'c')],
      'merge',
    )
    expect(plan.planned.map((entry) => [entry.version.n, entry.n])).toEqual([[2, 4]])
    expect(plan.duplicates).toEqual([1, 3])
    expect(plan.placed).toEqual([
      { from: 1, to: 3 },
      { from: 2, to: 4 },
      { from: 3, to: 4 },
    ])
  })

  it('带来源编号的落到还没标来源的旧版本时给它标上，已经标过的不动', () => {
    const existing = [stored(1, 'a'), stored(2, 'b', 7)]
    const plan = planVersions(existing, [incoming(4, 'a', 4), incoming(5, 'b', 5)], 'merge')
    expect(plan.tagged.map((entry) => [entry.n, entry.upstream])).toEqual([[1, 4]])
    expect(plan.planned).toEqual([])
  })

  it('同一版只标一次', () => {
    const plan = planVersions([stored(1, 'a')], [incoming(4, 'a', 4), incoming(6, 'a', 6)], 'merge')
    expect(plan.tagged.map((entry) => [entry.n, entry.upstream])).toEqual([[1, 4]])
  })
})
