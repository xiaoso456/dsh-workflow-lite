/**
 * dsh-workflow-lite — 编辑 / 展示双画布交接的纯状态机与槽位派生。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/modeSwitchState
 */

import type { CanvasMode } from '../../app/showPrefs.ts'

export type ModePhase =
  | { kind: 'steady'; active: CanvasMode }
  | { kind: 'handoff'; from: CanvasMode; to: CanvasMode; revealed: boolean }

export interface SlotView {
  mounted: boolean
  exiting: boolean
  hidden: boolean
}

export interface CanvasSlots {
  edit: SlotView
  show: SlotView
}

export function steadyPhase(active: CanvasMode): ModePhase {
  return { kind: 'steady', active }
}

/**
 * 发起或反转一次模式切换交接：
 * - 稳态下切到另一侧 → 进入未露面交接；
 * - 尚未露面时切回原侧 → 直接取消交接回到原稳态（0ms 取消）；
 * - 已露面、旧画布还在退场窗口时切回原侧 → 反转方向，复用仍在 DOM 里的旧画布。
 */
export function beginHandoff(phase: ModePhase, target: CanvasMode): ModePhase {
  if (phase.kind === 'steady') {
    return phase.active === target
      ? phase
      : { kind: 'handoff', from: phase.active, to: target, revealed: false }
  }
  if (target === phase.to) return phase
  if (!phase.revealed) return { kind: 'steady', active: phase.from }
  return { kind: 'handoff', from: phase.to, to: phase.from, revealed: false }
}

export function revealHandoff(phase: ModePhase): ModePhase {
  if (phase.kind !== 'handoff' || phase.revealed) return phase
  return { ...phase, revealed: true }
}

export function finishHandoff(phase: ModePhase): ModePhase {
  if (phase.kind !== 'handoff') return phase
  return { kind: 'steady', active: phase.to }
}

export function syncToMode(phase: ModePhase, mode: CanvasMode): ModePhase {
  if (phase.kind === 'steady' && phase.active === mode) return phase
  return { kind: 'steady', active: mode }
}

export function canvasSlots(phase: ModePhase): CanvasSlots {
  if (phase.kind === 'steady') {
    return {
      edit: { mounted: phase.active === 'edit', exiting: false, hidden: false },
      show: { mounted: phase.active === 'show', exiting: false, hidden: false },
    }
  }
  if (!phase.revealed) {
    return {
      edit: { mounted: true, exiting: phase.from === 'edit', hidden: false },
      show: { mounted: true, exiting: phase.from === 'show', hidden: false },
    }
  }
  return {
    edit: { mounted: true, exiting: phase.from === 'edit', hidden: phase.from === 'edit' },
    show: { mounted: true, exiting: phase.from === 'show', hidden: phase.from === 'show' },
  }
}
