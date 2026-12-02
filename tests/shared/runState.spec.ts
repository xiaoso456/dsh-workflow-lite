/**
 * `src/shared/runState.ts`：状态文件的校验、初始状态与派生量。
 */

import { describe, expect, it } from 'vitest'
import {
  graphFacts,
  initialRunState,
  isoNow,
  progressOf,
  type RunState,
  takenEdges,
  validateRunState,
} from '../../src/shared/runState.ts'
import {
  NODE_TYPE,
  RESOURCE_TYPE,
  type WorkflowDocument,
  type WorkflowEdge,
} from '../../src/shared/types.ts'

function edge(source: string, target: string, when?: string): WorkflowEdge {
  return {
    id: when === undefined ? `${source}->${target}` : `${source}->${target}#${when}`,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(when === undefined ? {} : { data: { when } }),
  }
}

const DOC: WorkflowDocument = {
  nodes: [
    { id: 'scan', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'a' } },
    { id: 'review', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'b' } },
    { id: 'fix', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'c' } },
    { id: 'report', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'd' } },
    {
      id: 'file-review.md',
      type: RESOURCE_TYPE,
      position: { x: 0, y: 0 },
      data: { items: [{ kind: 'file', value: 'review.md' }] },
    },
  ],
  edges: [
    edge('scan', 'review'),
    edge('review', 'report', 'pass'),
    edge('review', 'fix', 'fail'),
    edge('fix', 'review'),
    edge('review', 'file-review.md'),
  ],
  viewport: { x: 0, y: 0, zoom: 1 },
}

const FACTS = graphFacts(DOC)
const T = '2026-10-02T14:30:00+08:00'

function initial(): RunState {
  return initialRunState({
    instance: '20261002-143000-a3f9',
    workflow: 'code-review',
    plan: '3f9a1c2e',
    graph: '/data/runs/20261002-143000-a3f9/graph.json',
    mode: 'subagent',
    goal: '审一遍',
    now: T,
    steps: FACTS.steps,
  })
}

function paths(value: unknown): string[] {
  return validateRunState(value, FACTS, { instance: '20261002-143000-a3f9' }).issues.map(
    (issue) => issue.path,
  )
}

describe('graphFacts / initialRunState / isoNow', () => {
  it('graphFacts 提取步骤与分支判定取值，initialRunState 自校验通过', () => {
    expect(FACTS.steps).toEqual(['scan', 'review', 'fix', 'report'])
    expect(FACTS.verdicts).toEqual({ review: ['pass', 'fail'] })
    const check = validateRunState(initial(), FACTS, { instance: '20261002-143000-a3f9' })
    expect(check.issues).toEqual([])
    expect(check.state?.status).toBe('pending')
    expect(Object.values(check.state?.nodes ?? {}).every((n) => n.status === 'pending')).toBe(true)
  })

  it('isoNow 带时区、精确到毫秒并区分相邻毫秒', () => {
    const now = isoNow(new Date(2026, 9, 2, 9, 5, 7, 12))
    expect(now).toMatch(/^2026-10-02T09:05:07\.012[+-]\d{2}:\d{2}$/u)
    expect(paths({ ...initial(), updatedAt: now })).toEqual([])
    expect(now).not.toBe(isoNow(new Date(2026, 9, 2, 9, 5, 7, 13)))
  })
})

describe('validateRunState', () => {
  it('合法状态、YAML 数字 planId 强转、无图事实时只查格式', () => {
    const state = initial()
    state.status = 'running'
    state.nodes.scan = { status: 'done', round: 1, startedAt: T, finishedAt: T, summary: '好' }
    state.nodes.review = { status: 'done', round: 1, startedAt: T, finishedAt: T, verdict: 'fail' }
    state.nodes.fix = { status: 'running', round: 1, startedAt: T, by: 'subagent' }
    state.log = [
      { at: T, node: 'scan', event: 'start' },
      { at: T, node: 'review', event: 'done', verdict: 'fail' },
    ]
    expect(paths(state)).toEqual([])

    const numPlan = validateRunState({ ...initial(), plan: 12345678 }, FACTS, { plan: '12345678' })
    expect(numPlan.issues).toEqual([])
    expect(numPlan.state?.plan).toBe('12345678')

    const noGraph = initial()
    noGraph.nodes = { anything: { status: 'pending' } }
    expect(validateRunState(noGraph).issues).toEqual([])
  })

  it('枚举、时间、轮次、身份、未知字段、失败缺原因、整体完成还有在跑、摘要超长、流水与顶层非映射', () => {
    const badBasic = initial() as unknown as Record<string, unknown>
    badBasic.status = 'complete'
    badBasic.updatedAt = '2026-10-02 14:30'
    ;(badBasic.nodes as Record<string, unknown>).scan = { status: 'running' }
    ;(badBasic.nodes as Record<string, unknown>).fix = { status: 'done', round: 0, finishedAt: T }
    expect(paths(badBasic)).toEqual([
      'status',
      'updatedAt',
      'nodes.scan.round',
      'nodes.scan.startedAt',
      'nodes.fix.round',
    ])

    const badMeta = initial() as unknown as Record<string, unknown>
    badMeta.instance = 'other'
    badMeta.stauts = 'running'
    badMeta.status = 'done'
    ;(badMeta.nodes as Record<string, unknown>).scan = { status: 'failed', round: 1, finishedAt: T }
    ;(badMeta.nodes as Record<string, unknown>).fix = { status: 'running', round: 2, startedAt: T }
    expect(paths(badMeta)).toEqual(['stauts', 'instance', 'nodes.scan.error', 'nodes.fix.status'])

    const longSummary = initial()
    longSummary.nodes.scan = { status: 'done', round: 1, finishedAt: T, summary: '长'.repeat(600) }
    expect(paths(longSummary)).toEqual(['nodes.scan.summary'])

    const badLog = initial() as unknown as Record<string, unknown>
    badLog.log = [
      { at: T, event: 'begin' },
      { at: T, node: 'nope', event: 'start' },
      { at: T, node: 'scan', event: 'start', by: 'agent' },
      { at: T, node: 'scan', event: 'edit', by: 'user' },
    ]
    expect(paths(badLog)).toEqual(['log[0].event', 'log[1].node', 'log[2].by'])

    const topIssues = validateRunState('hello').issues
    expect(topIssues).toHaveLength(1)
    expect(topIssues[0]?.path).toBe('')
  })

  it('判定校验（有图核对出边取值，无图只查字符串类型）', () => {
    const state = initial()
    state.nodes.review = { status: 'done', round: 1, finishedAt: T }
    state.nodes.scan = { status: 'done', round: 1, finishedAt: T, verdict: 'pass' }
    const issues = validateRunState(state, FACTS).issues
    expect(issues.map((i) => i.path)).toEqual(['nodes.scan.verdict', 'nodes.review.verdict'])
    expect(issues[1]?.message).toContain('pass / fail')

    state.nodes.review = { status: 'done', round: 1, finishedAt: T, verdict: 'maybe' }
    state.nodes.scan = { status: 'done', round: 1, finishedAt: T }
    expect(paths(state)).toEqual(['nodes.review.verdict'])

    const noGraphOk = initial()
    noGraphOk.nodes.review = { status: 'done', round: 1, finishedAt: T, verdict: 'fail' }
    expect(validateRunState(noGraphOk).issues).toEqual([])
    expect(validateRunState(noGraphOk).state?.nodes.review?.verdict).toBe('fail')

    const noGraphBad = initial() as unknown as { nodes: Record<string, unknown> }
    noGraphBad.nodes.review = { status: 'done', round: 1, finishedAt: T, verdict: ['x'] }
    expect(validateRunState(noGraphBad).issues.map((i) => i.path)).toEqual(['nodes.review.verdict'])
  })

  it('步骤缺失、多余与仅大小写不一致', () => {
    const state = initial()
    const { review, ...rest } = state.nodes
    state.nodes = { ...rest, Review: review ?? { status: 'pending' }, extra: { status: 'pending' } }
    const issues = validateRunState(state, FACTS).issues
    expect(issues.map((i) => i.path)).toEqual(['nodes.review', 'nodes.extra'])
    expect(issues[0]?.message).toContain('Review')
  })
})

describe('派生量', () => {
  it('progressOf：done 与 skipped 均计入完成', () => {
    const state = initial()
    state.nodes.scan = { status: 'done', round: 1, finishedAt: T }
    state.nodes.fix = { status: 'skipped' }
    state.nodes.review = { status: 'running', round: 1, startedAt: T }
    expect(progressOf(state)).toEqual({
      done: 2,
      total: 4,
      running: ['review'],
      failed: [],
      waiting: [],
    })
  })

  it('takenEdges：循环内先后经 fail 与 pass 的两条条件边均记录', () => {
    const state = initial()
    state.nodes.scan = { status: 'done', round: 1, finishedAt: T }
    state.nodes.review = { status: 'running', round: 2, startedAt: T }
    state.nodes.fix = { status: 'done', round: 1, finishedAt: T }
    state.log = [{ at: T, node: 'review', event: 'done', round: 1, verdict: 'fail' }]
    expect([...takenEdges(DOC, state)].sort()).toEqual(
      ['fix->review', 'review->file-review.md', 'review->fix#fail', 'scan->review'].sort(),
    )
    state.nodes.review = { status: 'done', round: 2, finishedAt: T, verdict: 'pass' }
    state.nodes.report = { status: 'running', round: 1, startedAt: T }
    expect(takenEdges(DOC, state).has('review->report#pass')).toBe(true)
    expect(takenEdges(DOC, state).has('review->fix#fail')).toBe(true)
  })
})
