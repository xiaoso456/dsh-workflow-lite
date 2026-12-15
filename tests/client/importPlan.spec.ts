import { describe, expect, it } from 'vitest'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import {
  currentIsNewest,
  foldTrack,
  importPlan,
  mergeSentence,
  versionRows,
} from '../../src/client/model/importPlan.ts'
import type { PackImportPreview } from '../../src/shared/pack.ts'

const t = (key: LocaleKey): string => zh[key]

/** 包里 n 版（第 k 版说明是「第 k 版」），当前是最新那版；本机同名那张已有 `existing` 版。 */
function preview(
  n: number,
  existing: number,
  extra: Partial<PackImportPreview> = {},
): PackImportPreview {
  const versions = Array.from({ length: n }, (_, i) => ({
    n: i + 1,
    createdAt: 0,
    note: `第 ${i + 1} 版`,
    nodeCount: 1,
  }))
  return {
    token: 't',
    format: 1,
    plugin: '1.0.0',
    exportedAt: '',
    name: 'w',
    current: n,
    versions,
    exists: existing > 0,
    unsaved: false,
    suggested: 'w-2',
    assetsRoot: '/d/assets',
    assets: [],
    clashes: [],
    skillsRoot: '/h/.agents/skills',
    skills: [],
    memories: [],
    external: [],
    triggers: null,
    ...(existing > 0
      ? {
          merge: {
            existing: Array.from({ length: existing }, (_, i) => ({
              n: i + 1,
              note: `本机 ${i + 1}`,
            })),
            plans: {
              all: {
                placed: versions.map((v) => ({ from: v.n, to: existing + v.n })),
                duplicates: [],
              },
              latest: { placed: [{ from: n, to: existing + 1 }], duplicates: [] },
            },
          },
        }
      : {}),
    ...extra,
  }
}

describe('importPlan', () => {
  it('另存：只要最新只带当前一版；名字撞了时原来那张不动', () => {
    const p = preview(3, 2)
    const latest = importPlan(p, { mode: 'new', versions: 'latest' }, null)
    expect(latest).toMatchObject({ picked: [3], left: 2, writes: 1, duplicates: [] })
    expect(latest.track).toEqual({
      old: [],
      added: [{ n: 3, note: '第 3 版' }],
      content: { side: 'added', index: 0 },
    })
    expect(latest.kept?.old.map((v) => v.n)).toEqual([1, 2])
    expect(latest.kept?.content).toBeNull()

    const all = importPlan(p, { mode: 'new', versions: 'all' }, null)
    expect(all).toMatchObject({ picked: [1, 2, 3], left: 0, writes: 3 })
    expect(all.track.content).toEqual({ side: 'added', index: 2 })

    expect(importPlan(preview(2, 0), { mode: 'new', versions: 'all' }, null).kept).toBeNull()
  })

  it('并入：跳过和已有一样的；当前那版跳过时内容落在已有的那一点上；当场存的一版接在已有后面', () => {
    const p = preview(3, 2, {
      merge: {
        existing: [
          { n: 1, note: '本机 1' },
          { n: 2, note: '本机 2' },
        ],
        plans: {
          all: {
            placed: [
              { from: 1, to: 3 },
              { from: 2, to: 4 },
              { from: 3, to: 2 },
            ],
            duplicates: [3],
          },
          latest: { placed: [{ from: 3, to: 2 }], duplicates: [3] },
        },
      },
    })
    const all = importPlan(p, { mode: 'merge', versions: 'all' }, null)
    expect(all).toMatchObject({ picked: [1, 2, 3], duplicates: [3], writes: 2, kept: null })
    expect(all.track.added.map((v) => v.n)).toEqual([1, 2])
    expect(all.track.content).toEqual({ side: 'old', index: 1 })
    expect(all.content).toEqual({ n: 3, note: '第 3 版', same: true })

    const saved = importPlan(p, { mode: 'merge', versions: 'latest' }, { n: 3, note: '存的' })
    expect(saved.track.old.map((v) => v.n)).toEqual([1, 2, 3])
    expect(saved).toMatchObject({ writes: 0, left: 2 })

    const fresh = importPlan(preview(2, 4), { mode: 'merge', versions: 'all' }, null)
    expect(fresh.track.content).toEqual({ side: 'added', index: 1 })
    expect(fresh.content.same).toBe(false)
  })
})

describe('foldTrack', () => {
  it('不超过上限全画；多了留头尾、中间折成一项', () => {
    expect(foldTrack(['a', 'b'], 3, 1, 1)).toEqual([
      { item: 'a', index: 0 },
      { item: 'b', index: 1 },
    ])
    expect(foldTrack([1, 2, 3, 4, 5, 6, 7], 6, 1, 3)).toEqual([
      { item: 1, index: 0 },
      { gap: 3, from: 1 },
      { item: 5, index: 4 },
      { item: 6, index: 5 },
      { item: 7, index: 6 },
    ])
  })

  it('非露不可的那一点落在折起来的段里：让出结尾一个位置，两边各折一段', () => {
    const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    expect(foldTrack(nine, 6, 1, 3, 5)).toEqual([
      { item: 1, index: 0 },
      { gap: 4, from: 1 },
      { item: 6, index: 5 },
      { gap: 1, from: 6 },
      { item: 8, index: 7 },
      { item: 9, index: 8 },
    ])
    // 本来就露着（开头、结尾）的不改折法。
    expect(foldTrack(nine, 6, 1, 3, 8)).toEqual(foldTrack(nine, 6, 1, 3))
    expect(foldTrack(nine, 6, 1, 3, 0)).toEqual(foldTrack(nine, 6, 1, 3))
    // 紧挨着结尾那段：中间不出空的折段。
    expect(foldTrack(nine, 5, 1, 2, 6)).toEqual([
      { item: 1, index: 0 },
      { gap: 5, from: 1 },
      { item: 7, index: 6 },
      { gap: 1, from: 7 },
      { item: 9, index: 8 },
    ])
  })
})

describe('versionRows', () => {
  it('每一版都在（新的在上）；全部且多于 5 版时只列 4 版，其余折起来并数出跳过的', () => {
    const p = preview(7, 2, {
      merge: {
        existing: [],
        plans: {
          all: { placed: [], duplicates: [1, 2, 6] },
          latest: { placed: [], duplicates: [] },
        },
      },
    })
    const plan = importPlan(p, { mode: 'merge', versions: 'all' }, null)
    const listed = (rows: { n: number; shown: boolean }[]): number[] =>
      rows.filter((r) => r.shown).map((r) => r.n)
    const folded = versionRows(p, plan, false)
    expect(folded.rows.map((r) => r.n)).toEqual([7, 6, 5, 4, 3, 2, 1])
    expect(listed(folded.rows)).toEqual([7, 6, 5, 4])
    expect(folded.rows.slice(0, 4).map((r) => r.skipped)).toEqual([false, true, false, false])
    expect(folded.rows[0]?.current).toBe(true)
    expect(folded.rest).toEqual({ count: 3, skipped: 2 })
    const open = versionRows(p, plan, true)
    expect(listed(open.rows)).toEqual([7, 6, 5, 4, 3, 2, 1])
    expect(open.rest).toBeNull()

    const latest = versionRows(p, importPlan(p, { mode: 'merge', versions: 'latest' }, null), false)
    expect(latest.rows).toHaveLength(7)
    expect(listed(latest.rows)).toEqual([7])
    expect(latest.rest).toBeNull()
  })
})

describe('mergeSentence / currentIsNewest', () => {
  it('一句话说新加、跳过、不导入和内容落在哪', () => {
    const p = preview(3, 2, {
      merge: {
        existing: [],
        plans: {
          all: { placed: [], duplicates: [1] },
          latest: { placed: [{ from: 3, to: 2 }], duplicates: [3] },
        },
      },
    })
    expect(mergeSentence(t, importPlan(p, { mode: 'merge', versions: 'all' }, null))).toBe(
      '新加 2 版，1 版和已有的一样，跳过；内容换成包里的「第 3 版」。',
    )
    expect(mergeSentence(t, importPlan(p, { mode: 'merge', versions: 'latest' }, null))).toBe(
      '不新加版本，1 版和已有的一样，跳过，2 版不导入；内容换成和包里「第 3 版」一样的那版。',
    )
  })

  it('当前那版不是包里最新的', () => {
    expect(currentIsNewest(preview(3, 0))).toBe(true)
    expect(currentIsNewest(preview(3, 0, { current: 2 }))).toBe(false)
  })
})
