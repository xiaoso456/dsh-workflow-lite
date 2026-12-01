/**
 * dsh-workflow-lite — 工作流切换下拉的目标仲裁：统一工作流 / 实例的待切目标、
 * 连点合并窗口与落定条件。
 *
 * 下拉里「本会话的实例」与「工作流」共用同一块选中底块（`ListThumb`），同一刻最多只能有一行
 * 带选中态；按下时底块立刻滑过去，真正触发换图往后挪两帧（连点或正忙时略多等一小段把中间点击并掉），
 * 防止在途请求、旧的定时回调把底块拉回旧行，或连续加载大图把主线程堵死、吞掉高亮条过渡。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/switchTarget
 */

import type { EditorState } from './editor.ts'

/** 下拉里一次点击瞄准的目标：工作流模板，或本会话的一个运行实例。 */
export type SwitchTarget = { kind: 'workflow'; name: string } | { kind: 'run'; id: string }

/** 两次点击落在这么短的窗口内视作「连点」：底块立刻跟手滑，真正换图多等一小段把中间点击并掉。 */
export const RAPID_CLICK_WINDOW_MS = 260

/** 连点或正忙时合并换图的等待时长：短于高亮条 400ms 滑动，停手即刻加载最后一项。 */
export const RAPID_DEFER_MS = 140

/** 两个目标是否指向同一项。 */
export function sameSwitchTarget(a: SwitchTarget | null, b: SwitchTarget | null): boolean {
  if (a === null || b === null || a.kind !== b.kind) return false
  return a.kind === 'workflow'
    ? a.name === (b as { kind: 'workflow'; name: string }).name
    : a.id === (b as { kind: 'run'; id: string }).id
}

/**
 * 下拉里此刻应该高亮哪一行：有待切目标时只认它（工作流和实例互斥，不会同时两行带 `data-selected`），
 * 否则认已经落定的真实状态。
 */
export function shownSwitchTargets(
  pending: SwitchTarget | null,
  currentWorkflow: string | null,
  activeRun: string | null,
): { workflow: string | null; run: string | null } {
  if (pending !== null) {
    return pending.kind === 'workflow'
      ? { workflow: pending.name, run: null }
      : { workflow: null, run: pending.id }
  }
  return { workflow: currentWorkflow, run: activeRun }
}

/**
 * 本次点击在「等两帧让底块先上合成器」之前还要不要额外并一拍：
 * - 平常单点（空闲且距离上次点击超过窗口）：0ms，和直接切一样快；
 * - 正在加载 / 换图，或刚点过又立刻连点：等 `RAPID_DEFER_MS`，把路过的大图直接跳过。
 */
export function switchDeferMs(params: { now: number; lastPickAt: number; busy: boolean }): number {
  if (params.busy) return RAPID_DEFER_MS
  if (params.lastPickAt > 0 && params.now - params.lastPickAt < RAPID_CLICK_WINDOW_MS) {
    return RAPID_DEFER_MS
  }
  return 0
}

/**
 * 待切目标是不是已经落定（可以清掉 `pending` 并让底块对齐真实选中）：
 *
 * - 还有更新的一次点击排在队里（`hasQueued`）：绝不落定，避免旧图刚好读完把刚预览的新底块拉回去；
 * - 工作流目标：已经不在实例视图、名字对上且不在 loading 时落定；若经历过 loading 后落到 `idle`
 *   （例如文件被删返回 `not_found`），同样落定（不能在刚点下去、还没进 loading 时因上一张是 broken/idle 就提前取消）；
 * - 实例目标：当前查看的实例 id 对上时落定。
 */
export function shouldSettleSwitch(params: {
  pending: SwitchTarget | null
  hasQueued: boolean
  inRun: boolean
  activeRun: string | null
  workflowName: string | null
  workflowPhase: EditorState['phase']
  sawLoading: boolean
}): boolean {
  const { pending, hasQueued, inRun, activeRun, workflowName, workflowPhase, sawLoading } = params
  if (pending === null || hasQueued) return false
  if (pending.kind === 'run') return activeRun === pending.id
  if (!inRun && workflowName === pending.name && workflowPhase !== 'loading') return true
  if (sawLoading && workflowPhase === 'idle') return true
  return false
}
