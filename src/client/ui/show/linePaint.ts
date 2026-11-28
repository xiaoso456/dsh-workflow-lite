/**
 * dsh-workflow-lite — 展示画布上一条流程线画成什么颜色：无条件的线跟着出发那一步的颜色（从它右上角的序号角片接出来），
 * 带条件的（成功、失败、自定义）还是条件色，一眼分得出走哪条。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/linePaint
 */

import type { StepColor } from '../../../shared/appearance.ts'
import type { ShowLine, ShowLink } from '../../model/showLayout.ts'
import { flowArrow, stepArrow } from '../faces/FlowArrows.tsx'
import { ACCESS_COLOR, WHEN_COLOR } from '../kit/lineColors.ts'

export interface LinePaint {
  /** 线、光晕、光带、端点的颜色。 */
  color: string
  /** `marker-end`。 */
  arrow: string
}

/** 跟着出发那一步的颜色吗：无条件的线，出发的是步骤。 */
export function tintedBy(
  line: Pick<ShowLine, 'when'>,
  source: StepColor | undefined,
): source is StepColor {
  return line.when === 'always' && source !== undefined
}

export function linePaint(line: Pick<ShowLine, 'when'>, source: StepColor | undefined): LinePaint {
  return tintedBy(line, source)
    ? { color: `var(--wl-c-${source})`, arrow: stepArrow(source) }
    : { color: WHEN_COLOR[line.when], arrow: flowArrow(line.when) }
}

/** 这条线能不能用描边偏移画出来 / 收回去：实线可以，虚线（回头的线、只管先后的线）不行。 */
export const growable = (line: Pick<ShowLine, 'back' | 'orderOnly'>): boolean =>
  !line.back && !line.orderOnly

/**
 * 悬停时亮出的那条虚线的颜色：读取、产出、更新照编辑画布；提问跟停靠条（提问）一个色，
 * 看板连着的是强调色。
 */
export function linkColor(access: ShowLink['access']): string {
  if (access === 'board') return 'var(--wl-accent)'
  if (access === 'ask') return 'var(--wl-kind-ask)'
  return ACCESS_COLOR[access]
}
