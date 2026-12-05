/**
 * `src/client/ui/show/modeSwitchState.ts`、`flyBack.ts`、`useLineStages.ts`：
 * 编辑 / 展示双画布对称交接状态机、飞行偏移/时长计算与连线重新生长时机。
 */

import { describe, expect, it } from 'vitest'
import { flightDuration, flightOffset, flightScale } from '../../src/client/ui/show/flyBack.ts'
import {
  beginHandoff,
  canvasSlots,
  finishHandoff,
  focusedCanvas,
  planSwitch,
  revealHandoff,
  steadyPhase,
  syncToMode,
} from '../../src/client/ui/show/modeSwitchState.ts'
import { regrowDelay } from '../../src/client/ui/show/useLineStages.ts'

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

  it('未露面反转直接 0ms 取消，已露面反转在两个方向上完全对称并复用旧画布', () => {
    const start = beginHandoff(steadyPhase('edit'), 'show')
    const canceled = beginHandoff(start, 'edit')
    expect(canceled).toEqual({ kind: 'steady', active: 'edit' })
    expect(canvasSlots(canceled).show.mounted).toBe(false)

    // 进展示已露面 → 中途切回编辑
    const toEdit = beginHandoff(revealHandoff(start), 'edit')
    expect(toEdit).toEqual({ kind: 'handoff', from: 'show', to: 'edit', revealed: false })
    expect(canvasSlots(toEdit)).toEqual({
      edit: { mounted: true, exiting: false, hidden: false },
      show: { mounted: true, exiting: true, hidden: false },
    })

    // 回编辑已露面 → 中途切回展示（与另一侧对称：编辑盖在上面直至展示就位起飞）
    const backToShow = beginHandoff(revealHandoff(toEdit), 'show')
    expect(backToShow).toEqual({ kind: 'handoff', from: 'edit', to: 'show', revealed: false })
    expect(canvasSlots(backToShow)).toEqual({
      edit: { mounted: true, exiting: true, hidden: false },
      show: { mounted: true, exiting: false, hidden: false },
    })
  })

  it('点了之后做什么：已在去或已是目标不动，未露面反转取消，已露面反转统一走对称交接', () => {
    const showToEdit = beginHandoff(steadyPhase('show'), 'edit')
    const landing = revealHandoff(showToEdit)
    const entering = revealHandoff(beginHandoff(steadyPhase('edit'), 'show'))

    expect(planSwitch(steadyPhase('edit'), 'edit')).toBe('keep')
    expect(planSwitch(steadyPhase('edit'), 'show')).toBe('handoff')

    expect(planSwitch(showToEdit, 'show')).toBe('cancel')
    expect(planSwitch(showToEdit, 'edit')).toBe('keep')

    expect(planSwitch(landing, 'edit')).toBe('keep')
    expect(planSwitch(landing, 'show')).toBe('handoff')

    expect(planSwitch(entering, 'show')).toBe('keep')
    expect(planSwitch(entering, 'edit')).toBe('handoff')
  })

  it('焦点归属：露面前留在旧画布，露面后归新画布，反转交接后随之切回', () => {
    expect(focusedCanvas(steadyPhase('show'))).toBe('show')
    const going = beginHandoff(steadyPhase('show'), 'edit')
    expect(focusedCanvas(going)).toBe('show')
    const shown = revealHandoff(going)
    expect(focusedCanvas(shown)).toBe('edit')
    const reversing = beginHandoff(shown, 'show')
    expect(focusedCanvas(reversing)).toBe('edit')
    expect(focusedCanvas(revealHandoff(reversing))).toBe('show')
    expect(focusedCanvas(finishHandoff(shown))).toBe('edit')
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

describe('flyBack math & regrowDelay', () => {
  it('按中心对齐换算画布位移：卡片高宽不同、中心重合时位移为零', () => {
    // 220x110 的编辑卡与 180x40 的展示卡中心都在 (300, 200)
    const edit = { left: 190, top: 145, width: 220, height: 110 }
    const show = { left: 210, top: 180, width: 180, height: 40 }
    expect(flightOffset(edit, show, 0.8)).toEqual({ dx: 0, dy: 0, screenDist: 0 })

    // 中心偏移 (80, -60) 屏幕像素，画布缩放 0.8 → 画布坐标偏移 (100, -75)，屏幕距离 100
    const moved = { left: 270, top: 85, width: 220, height: 110 }
    expect(flightOffset(moved, show, 0.8)).toEqual({ dx: 100, dy: -75, screenDist: 100 })
  })

  it('缩放比例夹在合理范围，目标宽为 0 时不缩放', () => {
    expect(flightScale(100, 200)).toBe(0.5)
    expect(flightScale(50, 200)).toBe(0.5)
    expect(flightScale(500, 200)).toBe(2)
    expect(flightScale(180, 0)).toBe(1)
  })

  it('飞行时长：几乎没动时为 0，中途折返按进度缩放且不短于下限，满程为 420ms', () => {
    expect(flightDuration(1.5, 0.5)).toBe(0)
    expect(flightDuration(120, 0.1)).toBe(200)
    expect(flightDuration(120, 0.5)).toBe(210)
    expect(flightDuration(120, 1)).toBe(420)
    expect(flightDuration(120, 1.5)).toBe(420)
  })

  it('展示连线重新生长时机随飞行时长按比例缩放', () => {
    expect(regrowDelay(0)).toBe(40)
    expect(regrowDelay(420)).toBe(360)
    expect(regrowDelay(210)).toBe(180)
    expect(regrowDelay(20)).toBe(40)
  })
})
