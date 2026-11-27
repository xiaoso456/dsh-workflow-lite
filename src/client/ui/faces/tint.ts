/**
 * dsh-workflow-lite — 卡片染色：色板里的颜色交给 CSS 变量 `--wl-tint`（色值在主题里）。编辑画布、展示画布共用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/tint
 */

import type { StepColor } from '../../../shared/appearance.ts'

/** 染了色就给 `--wl-tint`，没染是 `undefined`。 */
export function tintStyle(color: StepColor | null): React.CSSProperties | undefined {
  return color === null
    ? undefined
    : ({ '--wl-tint': `var(--wl-c-${color})` } as React.CSSProperties)
}
