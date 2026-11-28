/**
 * dsh-workflow-lite — 流程线的箭头（展示画布用）：和编辑画布的一模一样。
 *
 * 编辑画布的箭头是 React Flow 按 `MarkerType.ArrowClosed`（16 × 16）画的实心三角；它只给 React Flow 的线用，
 * 展示画布自己画线，就照它的几何画一份：同样的视窗、尖端在线的末端、随线粗缩放（描粗时箭头一起变大）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/FlowArrows
 */

import { STEP_COLORS, type StepColor } from '../../../shared/appearance.ts'
import type { WhenKind } from '../../model/whenKind.ts'
import { WHEN_COLOR } from '../kit/lineColors.ts'

const KINDS: readonly WhenKind[] = ['always', 'pass', 'fail', 'custom']

/** 某种条件的线的箭头，放进 `marker-end`。 */
export const flowArrow = (kind: WhenKind): string => `url(#wl-flow-arrow-${kind})`

/** 染成步骤色的线的箭头（展示画布里无条件的线跟着出发那一步的颜色）。 */
export const stepArrow = (color: StepColor): string => `url(#wl-flow-arrow-step-${color})`

const ARROWS: readonly { id: string; color: string }[] = [
  ...KINDS.map((kind) => ({ id: `wl-flow-arrow-${kind}`, color: WHEN_COLOR[kind] })),
  ...STEP_COLORS.map((color) => ({
    id: `wl-flow-arrow-step-${color}`,
    color: `var(--wl-c-${color})`,
  })),
]

/** 四种条件、九种步骤色各一个箭头（放在画线的那个 `<svg>` 里）。 */
export function FlowArrowDefs(): React.JSX.Element {
  return (
    <defs>
      {ARROWS.map(({ id, color }) => (
        <marker
          key={id}
          id={id}
          viewBox="-10 -10 20 20"
          refX="0"
          refY="0"
          markerWidth="16"
          markerHeight="16"
          orient="auto-start-reverse"
        >
          <polyline
            points="-5,-4 0,0 -5,4 -5,-4"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ stroke: color, fill: color, strokeWidth: 1 }}
          />
        </marker>
      ))}
    </defs>
  )
}
