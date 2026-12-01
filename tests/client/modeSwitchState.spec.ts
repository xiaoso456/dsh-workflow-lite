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
  it('稳态下只挂载当前模式画布', () => {
    expect(canvasSlots(steadyPhase('edit'))).toEqual({
      edit: { mounted: true, exiting: false, hidden: false },
      show: { mounted: false, exiting: false, hidden: false },
    })
    expect(canvasSlots(steadyPhase('show'))).toEqual({
      edit: { mounted: false, exiting: false, hidden: false },
      show: { mounted: true, exiting: false, hidden: false },
    })
  })

  it('正常交接：edit -> show 依次经过未露面交接、已露面隐藏旧层、收尾稳态', () => {
    const start = beginHandoff(steadyPhase('edit'), 'show')
    expect(start).toEqual({ kind: 'handoff', from: 'edit', to: 'show', revealed: false })
    expect(canvasSlots(start)).toEqual({
      edit: { mounted: true, exiting: true, hidden: false },
      show: { mounted: true, exiting: false, hidden: false },
    })

    const revealed = revealHandoff(start)
    expect(revealed).toEqual({ kind: 'handoff', from: 'edit', to: 'show', revealed: true })
    expect(canvasSlots(revealed)).toEqual({
      edit: { mounted: true, exiting: true, hidden: true },
      show: { mounted: true, exiting: false, hidden: false },
    })

    const done = finishHandoff(revealed)
    expect(done).toEqual({ kind: 'steady', active: 'show' })
  })

  it('未露面时反转直接取消交接回到原稳态（0ms 取消）', () => {
    const start = beginHandoff(steadyPhase('edit'), 'show')
    const canceled = beginHandoff(start, 'edit')
    expect(canceled).toEqual({ kind: 'steady', active: 'edit' })
    expect(canvasSlots(canceled).show.mounted).toBe(false)
  })

  it('已露面退场窗口内快速反转时，直接调转方向复用仍在挂载的旧画布', () => {
    const revealed = revealHandoff(beginHandoff(steadyPhase('edit'), 'show'))
    const reversed = beginHandoff(revealed, 'edit')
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
