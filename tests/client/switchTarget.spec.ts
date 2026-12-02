import { describe, expect, it } from 'vitest'
import {
  RAPID_CLICK_WINDOW_MS,
  RAPID_DEFER_MS,
  sameSwitchTarget,
  shouldSettleSwitch,
  shownSwitchTargets,
  switchDeferMs,
} from '../../src/client/model/switchTarget.ts'

describe('switchTarget', () => {
  it('工作流与实例互斥展示、target 判等正确', () => {
    expect(shownSwitchTargets(null, 'wf-a', null)).toEqual({ workflow: 'wf-a', run: null })
    expect(shownSwitchTargets({ kind: 'workflow', name: 'wf-b' }, null, 'run-1')).toEqual({
      workflow: 'wf-b',
      run: null,
    })
    expect(shownSwitchTargets({ kind: 'run', id: 'run-2' }, 'wf-a', null)).toEqual({
      workflow: null,
      run: 'run-2',
    })

    expect(sameSwitchTarget({ kind: 'workflow', name: 'a' }, { kind: 'workflow', name: 'a' })).toBe(
      true,
    )
    expect(sameSwitchTarget({ kind: 'workflow', name: 'a' }, { kind: 'run', id: 'a' })).toBe(false)
    expect(sameSwitchTarget(null, { kind: 'run', id: 'r1' })).toBe(false)
  })

  it('空闲立即切换，连点窗口内或正忙时合并延迟', () => {
    expect(switchDeferMs({ now: 1000, lastPickAt: 0, busy: false })).toBe(0)
    expect(
      switchDeferMs({ now: 1000 + RAPID_CLICK_WINDOW_MS, lastPickAt: 1000, busy: false }),
    ).toBe(0)
    expect(switchDeferMs({ now: 1120, lastPickAt: 1000, busy: false })).toBe(RAPID_DEFER_MS)
    expect(switchDeferMs({ now: 5000, lastPickAt: 1000, busy: true })).toBe(RAPID_DEFER_MS)
  })

  it('队列未空或 broken/idle 尚未进入 loading 时不提前落定', () => {
    expect(
      shouldSettleSwitch({
        pending: { kind: 'workflow', name: 'a' },
        hasQueued: true,
        inRun: false,
        activeRun: null,
        workflowName: 'a',
        workflowPhase: 'ready',
        sawLoading: true,
      }),
    ).toBe(false)
    expect(
      shouldSettleSwitch({
        pending: { kind: 'workflow', name: 'next' },
        hasQueued: false,
        inRun: false,
        activeRun: null,
        workflowName: 'old-broken',
        workflowPhase: 'broken',
        sawLoading: false,
      }),
    ).toBe(false)
    expect(
      shouldSettleSwitch({
        pending: { kind: 'workflow', name: 'next' },
        hasQueued: false,
        inRun: false,
        activeRun: null,
        workflowName: null,
        workflowPhase: 'idle',
        sawLoading: true,
      }),
    ).toBe(true)
  })

  it('目标到货且视图退出旧 runId 时落定', () => {
    expect(
      shouldSettleSwitch({
        pending: { kind: 'workflow', name: 'b' },
        hasQueued: false,
        inRun: false,
        activeRun: null,
        workflowName: 'b',
        workflowPhase: 'ready',
        sawLoading: true,
      }),
    ).toBe(true)
    expect(
      shouldSettleSwitch({
        pending: { kind: 'workflow', name: 'b' },
        hasQueued: false,
        inRun: true,
        activeRun: 'r1',
        workflowName: 'b',
        workflowPhase: 'ready',
        sawLoading: false,
      }),
    ).toBe(false)
    expect(
      shouldSettleSwitch({
        pending: { kind: 'run', id: 'r2' },
        hasQueued: false,
        inRun: true,
        activeRun: 'r2',
        workflowName: 'b',
        workflowPhase: 'ready',
        sawLoading: false,
      }),
    ).toBe(true)
  })
})
