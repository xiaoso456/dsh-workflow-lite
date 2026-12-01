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
  it('工作流与实例共用互斥的展示目标，同一刻最多只有一行带选中态', () => {
    expect(shownSwitchTargets(null, 'wf-a', null)).toEqual({ workflow: 'wf-a', run: null })
    expect(shownSwitchTargets(null, null, 'run-1')).toEqual({ workflow: null, run: 'run-1' })
    // 从实例切到工作流：挂起期间实例行立刻让出选中态，不会两行同时 data-selected="true"。
    expect(shownSwitchTargets({ kind: 'workflow', name: 'wf-b' }, null, 'run-1')).toEqual({
      workflow: 'wf-b',
      run: null,
    })
    // 从工作流切到实例：挂起期间工作流行立刻让出选中态。
    expect(shownSwitchTargets({ kind: 'run', id: 'run-2' }, 'wf-a', null)).toEqual({
      workflow: null,
      run: 'run-2',
    })
  })

  it('判断目标是否相同', () => {
    expect(sameSwitchTarget({ kind: 'workflow', name: 'a' }, { kind: 'workflow', name: 'a' })).toBe(
      true,
    )
    expect(sameSwitchTarget({ kind: 'workflow', name: 'a' }, { kind: 'workflow', name: 'b' })).toBe(
      false,
    )
    expect(sameSwitchTarget({ kind: 'workflow', name: 'a' }, { kind: 'run', id: 'a' })).toBe(false)
    expect(sameSwitchTarget({ kind: 'run', id: 'r1' }, { kind: 'run', id: 'r1' })).toBe(true)
    expect(sameSwitchTarget(null, { kind: 'run', id: 'r1' })).toBe(false)
  })

  it('单点空闲不额外等待，连点或正忙时并进合并窗口', () => {
    expect(switchDeferMs({ now: 1000, lastPickAt: 0, busy: false })).toBe(0)
    expect(
      switchDeferMs({ now: 1000 + RAPID_CLICK_WINDOW_MS, lastPickAt: 1000, busy: false }),
    ).toBe(0)
    expect(switchDeferMs({ now: 1120, lastPickAt: 1000, busy: false })).toBe(RAPID_DEFER_MS)
    expect(switchDeferMs({ now: 5000, lastPickAt: 1000, busy: true })).toBe(RAPID_DEFER_MS)
  })

  it('队列里还有更新的点击时绝不提前落定（防止旧图读完把新预览拉回旧行）', () => {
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
  })

  it('从 broken / idle 切往新工作流时，在真正进入 loading 前不提前取消 pending', () => {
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
        sawLoading: false,
      }),
    ).toBe(false)
    // 经历过 loading 后因 not_found 回到 idle：允许落定并摆回真实状态。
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

  it('目标到货且不在 loading 时落定', () => {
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
    // 仍在实例视图里（runId 还没清掉）：不提前落定。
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
