/**
 * `src/shared/runCursor.ts`：最后执行的步骤与接下来该做的步骤（循环里不漂）。
 */

import { describe, expect, it } from 'vitest'
import {
  applyDraft,
  setField,
  setNodeStatus,
  withDraftLog,
} from '../../src/client/model/runDraft.ts'
import { runCursor } from '../../src/shared/runCursor.ts'
import {
  graphFacts,
  initialRunState,
  type LogEvent,
  type NodeStatus,
  type RunState,
  statusFields,
} from '../../src/shared/runState.ts'
import { NODE_TYPE, type WorkflowDocument, type WorkflowEdge } from '../../src/shared/types.ts'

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

function doc(ids: string[], edges: WorkflowEdge[]): WorkflowDocument {
  return {
    nodes: ids.map((id) => ({
      id,
      type: NODE_TYPE,
      position: { x: 0, y: 0 },
      data: { prompt: id },
    })),
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

const LOOP = doc(
  ['scan', 'review', 'fix', 'report'],
  [
    edge('scan', 'review'),
    edge('review', 'report', 'pass'),
    edge('review', 'fix', 'fail'),
    edge('fix', 'review'),
  ],
)
const DIAMOND = doc(
  ['a', 'b', 'c', 'd'],
  [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')],
)

const EVENT: Record<NodeStatus, LogEvent> = {
  pending: 'note',
  running: 'start',
  waiting: 'waiting',
  done: 'done',
  failed: 'failed',
  skipped: 'skipped',
}

type Move = [id: string, status: NodeStatus, verdict?: string]

function play(document: WorkflowDocument, calls: Move[][]): RunState {
  const state = initialRunState({
    instance: '20261002-143000-a3f9',
    workflow: 'w',
    plan: 'p',
    graph: '/g.json',
    mode: 'auto',
    now: '2026-10-02T14:00:00+08:00',
    steps: graphFacts(document).steps,
  })
  calls.forEach((call, minute) => {
    move(state, `2026-10-02T14:${String(minute + 1).padStart(2, '0')}:00+08:00`, call)
  })
  return state
}

function move(state: RunState, at: string, call: Move[]): void {
  for (const [id, status, verdict] of call) {
    const node = state.nodes[id] ?? { status: 'pending' }
    const next: Record<string, unknown> = { ...node }
    for (const [key, value] of Object.entries(statusFields(node, status, at))) {
      if (value === null) delete next[key]
      else next[key] = value
    }
    if (verdict !== undefined) next.verdict = verdict
    state.nodes[id] = next as unknown as RunState['nodes'][string]
    const round = state.nodes[id]?.round
    state.log.push({
      at,
      node: id,
      event: EVENT[status],
      ...(round === undefined ? {} : { round }),
      ...(status === 'done' && verdict !== undefined ? { verdict } : {}),
    })
  }
}

const nexts = (state: RunState, document = LOOP) =>
  runCursor(document, state).next.map((step) => [step.node, step.round, step.reason, step.from])
const lasts = (state: RunState, document = LOOP) =>
  runCursor(document, state).last.map((step) => [step.node, step.round, step.status])

describe('runCursor：同一次调用写下的多步', () => {
  it('恢复实例时一次性把全部步骤标 done（时刻相同）→ last 只算链尾，不是每一步', () => {
    // 派生图恢复：`followPatch` 一次调用把所有步骤写 done，流水里 at 全相同。
    const line = doc(['a', 'b', 'c', 'd'], [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')])
    const state = play(line, [
      [
        ['a', 'done'],
        ['b', 'done'],
        ['c', 'done'],
        ['d', 'done'],
      ],
    ])
    // 修复前会把 4 步全算「最后执行」（每张卡都挂标）；现在只算链尾 d。
    expect(lasts(state, line)).toEqual([['d', 1, 'done']])
  })

  it('同一次调用写下连续两步（scan→review）→ 只算下游 review', () => {
    const state = play(LOOP, [
      [
        ['scan', 'done'],
        ['review', 'done'],
      ],
    ])
    expect(lasts(state)).toEqual([['review', 1, 'done']])
  })
})

describe('runCursor', () => {
  it('未开始与单步完成流转', () => {
    const fresh = play(LOOP, [])
    expect(nexts(fresh)).toEqual([['scan', 1, 'start', undefined]])
    expect(lasts(fresh)).toEqual([])

    const afterScan = play(LOOP, [[['scan', 'running']], [['scan', 'done']]])
    expect(lasts(afterScan)).toEqual([['scan', 1, 'done']])
    expect(nexts(afterScan)).toEqual([['review', 1, 'flow', 'scan']])
  })

  it('同一次调用完成上一步并启动下一步：running 占住下一步，last 为刚完成的步骤', () => {
    const state = play(LOOP, [
      [['scan', 'running']],
      [
        ['scan', 'done'],
        ['review', 'running'],
      ],
      [
        ['review', 'done', 'fail'],
        ['fix', 'running'],
      ],
    ])
    const cursor = runCursor(LOOP, state)
    expect(cursor.running).toEqual(['fix'])
    expect(cursor.next).toEqual([])
    expect(lasts(state)).toEqual([['review', 1, 'done']])
  })

  it('循环第一轮 fail→fix→第 2 轮 review，不提前跳到 report', () => {
    const state = play(LOOP, [
      [['scan', 'running']],
      [
        ['scan', 'done'],
        ['review', 'running'],
      ],
      [['review', 'done', 'fail']],
      [['fix', 'running']],
      [['fix', 'done']],
    ])
    expect(lasts(state)).toEqual([['fix', 1, 'done']])
    expect(runCursor(LOOP, state).next).toEqual([
      { node: 'review', round: 2, reason: 'flow', from: 'fix', loop: true },
    ])
  })

  it('第 2 轮 pass 后进 report，全部完成后清空 next', () => {
    const passed = play(LOOP, [
      [['scan', 'done']],
      [['review', 'done', 'fail']],
      [['fix', 'done']],
      [['review', 'running']],
      [['review', 'done', 'pass']],
    ])
    expect(lasts(passed)).toEqual([['review', 2, 'done']])
    expect(nexts(passed)).toEqual([['report', 1, 'flow', 'review']])

    const finished = play(LOOP, [
      [['scan', 'done']],
      [['review', 'done', 'pass']],
      [['report', 'done']],
    ])
    expect(lasts(finished)).toEqual([['report', 1, 'done']])
    expect(nexts(finished)).toEqual([])
  })

  it('失败步骤停止推进', () => {
    const state = play(LOOP, [[['scan', 'done']], [['review', 'running']], [['review', 'failed']]])
    expect(lasts(state)).toEqual([['review', 1, 'failed']])
    expect(nexts(state)).toEqual([])
  })

  it('重置回 pending：从最早就绪的节点重做', () => {
    const state = play(LOOP, [
      [['scan', 'done']],
      [['review', 'done', 'pass']],
      [['report', 'done']],
      [
        ['scan', 'pending'],
        ['review', 'pending'],
        ['report', 'pending'],
      ],
    ])
    expect(nexts(state)).toEqual([['scan', 2, 'reset', undefined]])
  })

  it('扇入汇合：另一路未完不排汇合点，全完成再排', () => {
    const halfway = play(DIAMOND, [
      [['a', 'done']],
      [
        ['b', 'running'],
        ['c', 'running'],
      ],
      [['b', 'done']],
    ])
    expect(lasts(halfway, DIAMOND)).toEqual([['b', 1, 'done']])
    expect(nexts(halfway, DIAMOND)).toEqual([])

    const both = play(DIAMOND, [
      [['a', 'done']],
      [
        ['b', 'running'],
        ['c', 'running'],
      ],
      [['b', 'done']],
      [['c', 'done']],
    ])
    expect(lasts(both, DIAMOND)).toEqual([
      ['b', 1, 'done'],
      ['c', 1, 'done'],
    ])
    expect(nexts(both, DIAMOND)).toEqual([['d', 1, 'flow', 'b']])
  })

  it('兼容无流水的旧状态文件（按 finishedAt 推）', () => {
    const state = play(LOOP, [])
    state.nodes.scan = { status: 'done', round: 1, finishedAt: '2026-10-02T14:01:00+08:00' }
    expect(lasts(state)).toEqual([['scan', 1, 'done']])
    expect(nexts(state)).toEqual([['review', 1, 'flow', 'scan']])
  })

  it('草稿预览（withDraftLog）：未落盘修改判定或重置立即反映在游标', () => {
    const base = play(LOOP, [[['scan', 'done']], [['review', 'done', 'fail']], [['fix', 'done']]])
    expect(nexts(base)).toEqual([['review', 2, 'flow', 'fix']])
    const draft = setField([], base, ['nodes', 'review', 'verdict'], 'pass')
    const shown = withDraftLog(applyDraft(base, draft), draft)
    expect(lasts(shown)).toEqual([['review', 1, 'done']])
    expect(nexts(shown)).toEqual([['report', 1, 'flow', 'review']])
    expect(nexts(applyDraft(base, draft))).toHaveLength(2)

    const reset = setNodeStatus([], base, 'review', 'pending', '2026-10-02T14:10:00+08:00')
    expect(nexts(withDraftLog(applyDraft(base, reset), reset))).toEqual([
      ['review', 2, 'reset', undefined],
    ])
    expect(withDraftLog(base, [])).toBe(base)
  })

  it('用户指定下一步（next）：覆盖流转、跑完不绕回旧交接、取消后恢复、正在跑的不列出', () => {
    const looped = () =>
      play(LOOP, [[['scan', 'done']], [['review', 'done', 'fail']], [['fix', 'done']]])
    const pin = (state: RunState, ids: string[]): RunState => {
      const draft = setField([], state, ['next'], ids)
      return withDraftLog(applyDraft(state, draft), draft)
    }

    const pinned = pin(looped(), ['report'])
    expect(nexts(pinned)).toEqual([['report', 1, 'pinned', undefined]])
    expect(lasts(pinned)).toEqual([['fix', 1, 'done']])

    delete pinned.next
    move(pinned, '2026-10-02T14:20:00+08:00', [['report', 'running']])
    expect(nexts(pinned)).toEqual([])
    move(pinned, '2026-10-02T14:21:00+08:00', [['report', 'done']])
    expect(lasts(pinned)).toEqual([['report', 1, 'done']])
    expect(nexts(pinned)).toEqual([])

    const unpinned = pin(looped(), ['report'])
    delete unpinned.next
    unpinned.log.push({ at: '2026-10-02T14:20:00+08:00', event: 'edit', by: 'user' })
    expect(nexts(unpinned)).toEqual([['review', 2, 'flow', 'fix']])

    const two = pin(looped(), ['report', 'review'])
    move(two, '2026-10-02T14:20:00+08:00', [['review', 'running']])
    expect(nexts(two)).toEqual([['report', 1, 'pinned', undefined]])
  })
})
