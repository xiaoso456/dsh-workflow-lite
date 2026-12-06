import { describe, expect, it } from 'vitest'
import {
  applyDraft,
  downstreamOf,
  editedNodes,
  rebase,
  rerun,
  resolve,
  setField,
  setNodeStatus,
} from '../../src/client/model/runDraft.ts'
import { initialRunState, type RunState } from '../../src/shared/runState.ts'

const T = '2026-10-02T14:30:00+08:00'
const NOW = '2026-10-02T15:00:00+08:00'

function base(): RunState {
  const state = initialRunState({
    instance: '20261002-143000-a3f9',
    workflow: 'cr',
    plan: '3f9a1c2e',
    graph: '/g.json',
    mode: 'serial',
    now: T,
    steps: ['scan', 'review', 'fix'],
  })
  state.status = 'running'
  state.nodes.scan = { status: 'done', round: 1, startedAt: T, finishedAt: T }
  state.nodes.review = { status: 'running', round: 1, startedAt: T }
  return state
}

describe('runDraft', () => {
  it('setField 保留初次改前值且改回原值即撤销', () => {
    let draft = setField([], base(), ['status'], 'waiting')
    draft = setField(draft, base(), ['status'], 'cancelled')
    expect(draft).toEqual([{ path: ['status'], from: 'running', to: 'cancelled' }])
    expect(setField(draft, base(), ['status'], 'running')).toEqual([])
  })

  it('setNodeStatus 与 applyDraft 同步轮次时间戳，空草稿返回原状态、局部改动复用未改节点引用', () => {
    const state = base()
    expect(applyDraft(state, [])).toBe(state)

    const draft = setNodeStatus([], state, 'review', 'done', NOW)
    expect(editedNodes(draft)).toEqual(new Set(['review']))

    const shown = applyDraft(state, draft)
    expect(shown.nodes.review).toEqual({ status: 'done', round: 1, startedAt: T, finishedAt: NOW })
    expect(shown.nodes.scan).toBe(state.nodes.scan)
    expect(shown.nodes.fix).toBe(state.nodes.fix)
    expect(state.nodes.review).toEqual({ status: 'running', round: 1, startedAt: T })
  })

  it('rerun 清空已完成步骤结束时间、跳过未执行步骤；downstreamOf 沿步骤边含回边收集下游', () => {
    const draft = rerun([], base(), ['scan', 'review', 'fix'], NOW)
    const shown = applyDraft(base(), draft)
    expect(shown.nodes.scan).toEqual({ status: 'pending', round: 1, startedAt: T })
    expect(shown.nodes.review?.status).toBe('pending')
    expect(draft.some((edit) => edit.path[1] === 'fix')).toBe(false)

    const edges = [
      { source: 'scan', target: 'review' },
      { source: 'review', target: 'fix' },
      { source: 'fix', target: 'review' },
      { source: 'review', target: 'file-x' },
    ]
    expect(downstreamOf(edges, new Set(['scan', 'review', 'fix']), 'review').sort()).toEqual([
      'fix',
      'review',
    ])
  })

  it('rebase 合并同值改动、检测冲突并按 theirs/mine 了结', () => {
    const draft = [
      ...setField([], base(), ['status'], 'waiting'),
      ...setField([], base(), ['nodes', 'review', 'status'], 'skipped'),
    ]
    const disk = base()
    disk.status = 'waiting'
    disk.nodes.review = { status: 'done', round: 1, startedAt: T, finishedAt: T }
    const result = rebase(draft, disk)
    expect(result.draft.map((edit) => edit.path.join('.'))).toEqual(['nodes.review.status'])
    expect(result.conflicts).toEqual([
      { path: ['nodes', 'review', 'status'], from: 'running', to: 'skipped', disk: 'done' },
    ])
    const conflict = result.conflicts[0]
    if (conflict === undefined) return
    expect(resolve(result.draft, conflict, 'theirs')).toEqual([])
    expect(resolve(result.draft, conflict, 'mine')).toEqual([
      { path: ['nodes', 'review', 'status'], from: 'done', to: 'skipped' },
    ])
  })
})
