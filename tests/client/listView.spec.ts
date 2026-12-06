import { describe, expect, it, vi } from 'vitest'
import { readView } from '../../src/client/app/listView.ts'
import { arrangeList, fixedOrder, groupId, type ListSpec } from '../../src/client/model/listView.ts'
import { MEMORY_LIST, MEMORY_VIEW, NO_WORKFLOW } from '../../src/client/model/memoryList.ts'
import {
  effectiveGroup,
  NO_TAG,
  tagCatalog,
  updatedBucket,
  WORKFLOW_SWITCHER_VIEW,
  WORKFLOW_VIEW,
  withTags,
  workflowListSpec,
} from '../../src/client/model/workflowList.ts'
import type { MemoryEntry } from '../../src/shared/memoryLib.ts'
import type { WorkflowEntry } from '../../src/shared/types.ts'

interface Item {
  name: string
  tags: string[]
  n: number
}

const SPEC: ListSpec<Item, 'tag' | 'size', 'name' | 'n', 'all' | 'big'> = {
  keep: { all: () => true, big: (item) => item.n > 1 },
  sort: { name: (a, b) => a.name.localeCompare(b.name), n: (a, b) => b.n - a.n },
  keys: {
    tag: (item) => (item.tags.length === 0 ? [''] : item.tags),
    size: (item) => [item.n > 1 ? 'big' : 'small'],
  },
  order: { size: fixedOrder(['small', 'big']) },
}

const items: Item[] = [
  { name: 'b', tags: ['x', 'y'], n: 3 },
  { name: 'a', tags: ['y'], n: 1 },
  { name: 'c', tags: [], n: 2 },
]

describe('通用列表整理与记忆页', () => {
  it('支持多组归属、固定组序、筛选计数与不分组', () => {
    const arranged = arrangeList(items, { group: 'tag', sort: 'name', show: 'all' }, SPEC)
    expect(arranged.groups.map((group) => [group.key, group.entries.map((i) => i.name)])).toEqual([
      ['', ['c']],
      ['x', ['b']],
      ['y', ['a', 'b']],
    ])
    expect(arranged.shown).toBe(3)
    expect(groupId(arranged.groups[1] ?? { by: '', key: '' })).toBe('tag:x')

    const bySize = arrangeList(items, { group: 'size', sort: 'n', show: 'all' }, SPEC)
    expect(bySize.groups.map((group) => group.key)).toEqual(['small', 'big'])
    expect(bySize.counts).toEqual({ all: 3, big: 2 })
    expect(arrangeList(items, { group: 'none', sort: 'n', show: 'big' }, SPEC).groups).toEqual([
      { by: 'none', key: '', entries: [items[0], items[2]] },
    ])
    expect(arrangeList([], { group: 'none', sort: 'n', show: 'all' }, SPEC).groups).toEqual([])
  })

  it('记忆页按工作流、类型与使用情况分组计数', () => {
    const memory = (over: Partial<MemoryEntry>): MemoryEntry =>
      ({
        id: 'm',
        type: 'step',
        name: '',
        description: '',
        createdAt: 0,
        usedBy: [],
        files: 0,
        bytes: 0,
        updatedAt: 0,
        versions: 0,
        ...over,
      }) as MemoryEntry
    const shared = memory({ id: 'shared', name: '共用', usedBy: ['甲', '乙'], updatedAt: 3 })
    const global = memory({ id: 'g', name: '全局', type: 'workflow', usedBy: ['甲'], updatedAt: 2 })
    const idle = memory({ id: 'idle', name: '闲置', updatedAt: 1 })
    const all = [idle, global, shared]
    const view = MEMORY_VIEW.defaults

    expect(
      arrangeList(all, { ...view, group: 'workflow' }, MEMORY_LIST).groups.map((g) => [
        g.key,
        g.entries.map((m) => m.id),
      ]),
    ).toEqual([
      ['甲', ['shared', 'g']],
      ['乙', ['shared']],
      [NO_WORKFLOW, ['idle']],
    ])
    expect(
      arrangeList(all, { ...view, group: 'type' }, MEMORY_LIST).groups.map((g) => g.key),
    ).toEqual(['workflow', 'step'])
    const byUse = arrangeList(all, { ...view, group: 'use', sort: 'used' }, MEMORY_LIST)
    expect(byUse.counts).toEqual({ all: 3, used: 2, unused: 1 })
  })
})

describe('工作流页与画布快搜', () => {
  const workflow = (over: Partial<WorkflowEntry>): WorkflowEntry => ({
    name: 'w',
    nodeCount: 1,
    updatedAt: 0,
    ...over,
  })
  const now = new Date(2026, 10, 15, 15, 0).getTime()
  const day = 24 * 60 * 60 * 1000
  const weekly = workflow({ name: '周报', tags: ['写作', '每周'], updatedAt: now - 60_000 })
  const patrol = workflow({ name: '巡检', tags: ['每周'], triggers: 2, updatedAt: now - 3 * day })
  const loose = workflow({ name: '草稿', updatedAt: now - 30 * day, versions: 2 })
  const all = [loose, patrol, weekly]
  const spec = workflowListSpec(now)

  it('按标签、时间分桶与触发分组，快搜视图不继承枢纽持久化筛选', () => {
    const view = {
      ...WORKFLOW_VIEW.defaults,
      group: effectiveGroup(WORKFLOW_VIEW.defaults.group, all),
    }
    expect(
      arrangeList(all, view, spec).groups.map((g) => [g.key, g.entries.map((w) => w.name)]),
    ).toEqual([
      ['每周', ['周报', '巡检']],
      ['写作', ['周报']],
      [NO_TAG, ['草稿']],
    ])
    expect(effectiveGroup('tag', [loose])).toBe('none')

    const byTime = arrangeList(all, { ...WORKFLOW_VIEW.defaults, group: 'updated' }, spec)
    expect(byTime.groups.map((group) => group.key)).toEqual(['today', 'week', 'older'])
    expect(updatedBucket(now - 6 * day, now)).toBe('week')
    const byTrigger = arrangeList(all, { ...WORKFLOW_VIEW.defaults, group: 'trigger' }, spec)
    expect(byTrigger.counts).toEqual({ all: 3, triggers: 1, versions: 1, invalid: 0 })

    const savedHubView = { group: 'tag', sort: 'name', show: 'versions' }
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => (key === WORKFLOW_VIEW.key ? JSON.stringify(savedHubView) : null),
      },
    })
    try {
      expect(readView(WORKFLOW_VIEW)).toEqual(savedHubView)
      const switcher = arrangeList(all, readView(WORKFLOW_SWITCHER_VIEW), spec)
      expect(switcher.groups).toEqual([{ by: 'none', key: '', entries: [weekly, patrol, loose] }])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('标签目录不区分大小写合并计数并筛选任意命中', () => {
    const mixed = [...all, workflow({ name: '日报', tags: ['写作', 'Daily'] })]
    expect(tagCatalog([workflow({ tags: ['Daily'] }), workflow({ tags: ['daily'] })])).toEqual([
      { tag: 'Daily', count: 2 },
    ])
    expect(withTags(mixed, ['daily', '写作']).map((w) => w.name)).toEqual(['周报', '日报'])
    expect(withTags(mixed, [])).toHaveLength(4)
  })
})
