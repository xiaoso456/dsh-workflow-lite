import { describe, expect, it } from 'vitest'
import { matchesQuery, workspaceKey, workspacesOf } from '../../src/client/model/hubRuns.ts'
import { arrangeList } from '../../src/client/model/listView.ts'
import {
  isActive,
  RUN_VIEW,
  type RunListView,
  runBucket,
  runListSpec,
  updatedOf,
} from '../../src/client/model/runList.ts'
import type { InstanceSummary } from '../../src/shared/runState.ts'

let seq = 0
function run(over: Partial<InstanceSummary>): InstanceSummary {
  seq += 1
  return {
    id: `20261004-0000${String(seq).padStart(2, '0')}-abcd`,
    workflow: 'wf',
    planId: 'p',
    mode: 'auto',
    createdAt: seq,
    current: false,
    ...over,
  }
}

describe('hubRuns', () => {
  it('workspacesOf：当前工作区置顶、大小写/斜杠去重计数并保留最新路径写法', () => {
    const items = [
      run({ cwd: 'D:\\a', createdAt: 10 }),
      run({ cwd: 'd:/A/', createdAt: 30 }),
      run({ cwd: 'D:\\b', createdAt: 20 }),
      run({ cwd: 'D:\\here', createdAt: 1 }),
      run({ createdAt: 5 }),
    ]
    const list = workspacesOf(items, 'D:\\here\\')
    expect(list.map((i) => [i.name, i.count, i.here])).toEqual([
      ['here', 1, true],
      ['A', 2, false],
      ['b', 1, false],
      ['', 1, false],
    ])
    expect(list[1]?.path).toBe('d:/A/')
    expect(list[3]?.path).toBeUndefined()
  })

  it('matchesQuery：多词 AND、大小写不敏感匹配工作流/标题/目标/路径', () => {
    const item = run({ workflow: 'qw-loop', goal: '把登录页修好', cwd: 'D:\\tmp\\space-bunny' })
    expect(matchesQuery(item, undefined, 'QW')).toBe(true)
    expect(matchesQuery(item, '重构鉴权', 'loop 鉴权')).toBe(true)
    expect(matchesQuery(item, undefined, '登录 bunny')).toBe(true)
    expect(matchesQuery(item, '重构鉴权', 'loop 缓存')).toBe(false)
    expect(matchesQuery(item, undefined, '   ')).toBe(true)
  })

  const mine = run({
    workflow: 'a',
    session: 's1',
    cwd: 'D:\\x',
    statePath: 'x/state.yaml',
    status: 'done',
    createdAt: 30,
  })
  const other = run({
    workflow: 'b',
    session: 's2',
    cwd: 'D:\\y',
    statePath: 'y/state.yaml',
    status: 'waiting',
    createdAt: 50,
  })
  const otherSameDir = run({
    workflow: 'c',
    session: 's2',
    cwd: 'd:/X/',
    statePath: 'x/state2.yaml',
    status: 'running',
    createdAt: 40,
    updatedAt: '2026-11-15T10:00:00Z',
  })
  const broken = run({
    workflow: 'a',
    session: 's1',
    cwd: 'D:\\x',
    statePath: 'x/gone.yaml',
    stateProblem: 'missing',
    createdAt: 20,
  })
  const loose = run({ workflow: 'd', createdAt: 10 })
  const items = [mine, other, otherSameDir, broken, loose]
  const spec = runListSpec(items, { cwd: 'D:\\x', session: 's1' })
  const view = (over: Partial<RunListView>): RunListView => ({ ...RUN_VIEW.defaults, ...over })
  const shape = (over: Partial<RunListView>) =>
    arrangeList(items, view(over), spec).groups.map((g) => [
      g.key,
      g.entries.map((i) => i.workflow),
    ])

  it('runListSpec 分组与状态分桶（workspace/status/session）', () => {
    expect(shape({})).toEqual([
      [workspaceKey('D:\\x'), ['c', 'a', 'a']],
      [workspaceKey('D:\\y'), ['b']],
      ['', ['d']],
    ])
    expect(shape({ group: 'status' })).toEqual([
      ['running', ['c']],
      ['waiting', ['b']],
      ['failed', ['a']],
      ['done', ['a']],
      ['untracked', ['d']],
    ])
    expect(shape({ group: 'session' }).map(([k]) => k)).toEqual(['s1', 's2', ''])
    expect(runBucket(broken)).toBe('failed')
    expect(runBucket(loose)).toBe('untracked')
    expect(runBucket(run({ statePath: 's', status: 'pending' }))).toBe('running')
    // 派生实例：记状态但没有状态文件 → 不能落「不记进度」（P0-1）。
    expect(runBucket(run({ tracked: true, status: 'running' }))).toBe('running')
    expect(runBucket(run({ tracked: true, status: 'done' }))).toBe('done')
    // 老 summary 没带 tracked：按有没有状态文件兼容。
    expect(runBucket(run({ statePath: 's', status: 'done' }))).toBe('done')
  })

  it('runListSpec 排序（updatedAt 优先于 createdAt、按名字）与筛选计数', () => {
    expect(updatedOf(otherSameDir)).toBe(Date.parse('2026-11-15T10:00:00Z'))
    expect(updatedOf(mine)).toBe(30)
    expect(shape({ group: 'none', sort: 'name' })).toEqual([['', ['a', 'a', 'b', 'c', 'd']]])

    const active = arrangeList(items, view({ show: 'active', group: 'none' }), spec)
    expect(active.groups[0]?.entries.map((i) => i.workflow)).toEqual(['b', 'c'])
    expect(active.counts).toEqual({ all: 5, active: 2, failed: 1 })
    expect(isActive(mine)).toBe(false)
  })
})
