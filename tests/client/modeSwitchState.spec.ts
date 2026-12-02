/**
 * `src/client/ui/show/modeSwitchState.ts`：编辑 / 展示模式双画布交接状态机与槽位派生。
 */

import { describe, expect, it } from 'vitest'
import {
  beginHandoff,
  canvasSlots,
  finishHandoff,
  revealHandoff,
  steadyPhase,
  syncToMode,
} from '../../src/client/ui/show/modeSwitchState.ts'

describe('modeSwitchState', () => {
  it('稳态单挂、正常交接（未露面 -> 已露面隐藏旧层 -> 收尾）槽位正确', () => {
    expect(canvasSlots(steadyPhase('edit'))).toEqual({
      edit: { mounted: true, exiting: false, hidden: false },
      show: { mounted: false, exiting: false, hidden: false },
    })

    const start = beginHandoff(steadyPhase('edit'), 'show')
    expect(canvasSlots(start)).toEqual({
      edit: { mounted: true, exiting: true, hidden: false },
      show: { mounted: true, exiting: false, hidden: false },
    })

    const revealed = revealHandoff(start)
    expect(canvasSlots(revealed)).toEqual({
      edit: { mounted: true, exiting: true, hidden: true },
      show: { mounted: true, exiting: false, hidden: false },
    })
    expect(finishHandoff(revealed)).toEqual({ kind: 'steady', active: 'show' })
  })

  it('未露面反转直接 0ms 取消，已露面反转调转方向复用旧画布', () => {
    const start = beginHandoff(steadyPhase('edit'), 'show')
    const canceled = beginHandoff(start, 'edit')
    expect(canceled).toEqual({ kind: 'steady', active: 'edit' })
    expect(canvasSlots(canceled).show.mounted).toBe(false)

    const reversed = beginHandoff(revealHandoff(start), 'edit')
    expect(reversed).toEqual({ kind: 'handoff', from: 'show', to: 'edit', revealed: false })
    expect(canvasSlots(reversed)).toEqual({
      edit: { mounted: true, exiting: false, hidden: false },
      show: { mounted: true, exiting: true, hidden: false },
    })
  })

  it('外部同步与同目标幂等操作', () => {
    const steady = steadyPhase('edit')
    expect(beginHandoff(steady, 'edit')).toBe(steady)
    expect(syncToMode(steady, 'edit')).toBe(steady)
    expect(syncToMode(beginHandoff(steady, 'show'), 'show')).toEqual({
      kind: 'steady',
      active: 'show',
    })
  })
})
