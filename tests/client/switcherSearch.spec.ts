import { describe, expect, it } from 'vitest'
import {
  currentFirst,
  filterRuns,
  filterWorkflows,
  holdTimes,
  matchRange,
  matchRanges,
  normalizeNeedle,
  visibleRuns,
} from '../../src/client/model/switcherSearch.ts'

const runs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }))

describe('switcherSearch', () => {
  it('按关键词大小写无关高亮、过滤工作流与实例并保持原顺序', () => {
    expect(normalizeNeedle('  QW-Loop ')).toBe('qw-loop')
    expect(matchRange('Changelog-HTML', 'html')).toEqual([10, 14])
    expect(matchRange('abc', '')).toBeNull()
    expect(matchRanges('第 17 轮 · 独立评估后', ['17', '独立'])).toEqual([
      [2, 4],
      [9, 11],
    ])
    expect(matchRanges('第 17 轮', ['17', '7 轮'])).toEqual([[2, 6]])
    expect(matchRanges('abc', ['', 'zzz'])).toEqual([])

    const wf = [{ name: 'new-1' }, { name: 'qw-loop' }, { name: 'New-2' }]
    expect(filterWorkflows(wf, 'new').map((entry) => entry.name)).toEqual(['new-1', 'New-2'])
    expect(filterWorkflows(wf, '')).toHaveLength(3)

    const list = [
      { id: 'r1', texts: ['flow-a', '完成', '10-10 14:31'] },
      { id: 'r2', texts: ['flow-b', '运行中', '10-11 09:00'] },
    ]
    const hay = (item: (typeof list)[number]): readonly string[] => item.texts
    expect(filterRuns(list, '运行', hay).map((item) => item.id)).toEqual(['r2'])
    expect(filterRuns(list, 'flow', hay)).toHaveLength(2)
    expect(filterRuns(list, 'zzz', hay)).toHaveLength(0)
  })

  it('当前实例置顶，折叠至前三加当前查看项（只多一个时不折叠）', () => {
    expect(currentFirst(runs, 'c').map((item) => item.id)).toEqual(['c', 'a', 'b', 'd', 'e', 'f'])

    expect(visibleRuns(runs, { expanded: false, active: null })).toMatchObject({
      hidden: 3,
    })
    const viewing = visibleRuns(runs, { expanded: false, active: 'e' })
    expect(viewing.shown.map((item) => item.id)).toEqual(['a', 'b', 'c', 'e'])
    expect(viewing.hidden).toBe(2)

    expect(visibleRuns(runs, { expanded: true, active: null }).hidden).toBe(0)
    const four = runs.slice(0, 4)
    expect(visibleRuns(four, { expanded: false, active: null })).toEqual({ shown: four, hidden: 0 })
  })

  it('holdTimes 在菜单打开期间锁定既有更新时间并复用未变项引用', () => {
    const list = [
      { name: 'a', updatedAt: 30 },
      { name: 'b', updatedAt: 20 },
      { name: 'new', updatedAt: 40 },
    ]
    expect(holdTimes(list, null)).toBe(list)
    const held = holdTimes(
      list,
      new Map([
        ['a', 10],
        ['b', 20],
      ]),
    )
    expect(held.map((entry) => entry.updatedAt)).toEqual([10, 20, 40])
    expect(held[1]).toBe(list[1])
  })
})
