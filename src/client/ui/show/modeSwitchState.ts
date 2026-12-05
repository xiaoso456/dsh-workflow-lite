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
 * - 已露面、旧画布还在退场窗口时切回原侧 → 对称反转方向，复用仍在 DOM 里的旧画布。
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

/**
 * 点了切到 `next` 之后做什么：
 * - `keep`：已经是 `next`，或已经在往 `next` 去，什么都不动；
 * - `cancel`：新画布还没露面就切回原侧，当场取消交接；
 * - `handoff`：下一帧开始一次交接（含已露面时对称反转，由目标画布接管并从当前位置飞回）。
 */
export type SwitchPlan = 'keep' | 'cancel' | 'handoff'

export function planSwitch(phase: ModePhase, next: CanvasMode): SwitchPlan {
  if (phase.kind === 'steady') return phase.active === next ? 'keep' : 'handoff'
  if (!phase.revealed) return phase.from === next ? 'cancel' : 'keep'
  return phase.to === next ? 'keep' : 'handoff'
}

/**
 * 键盘焦点该在哪块画布上：露面之前还在看旧画布，焦点留在旧的；露面之后归新的。
 * 中途掉头（飞回、反转）也照这条走，不另算。
 */
export function focusedCanvas(phase: ModePhase): CanvasMode {
  if (phase.kind === 'steady') return phase.active
  return phase.revealed ? phase.to : phase.from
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
