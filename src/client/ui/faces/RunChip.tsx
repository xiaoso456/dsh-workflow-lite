/**
 * dsh-workflow-lite — 一步的运行状态小标：图标 + 状态，走过不止一轮时后面跟「第 N 轮」，改了没保存带个小圆点。
 * 点它打开状态菜单。编辑画布的步骤卡挂在上沿（`edge`），展示画布的步骤卡上方停着资料，放在标题行末（`inline`）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/RunChip
 */

import type { NodeStatus } from '../../../shared/runState.ts'
import { cx } from '../kit/cx.ts'
import { SwapIcon, SwapText } from '../motion/swapText.tsx'
import css from './runChip.module.css'
import { RUN_ICON } from './runFace.ts'

export function RunChip(props: {
  status: NodeStatus
  /** 状态的文字。 */
  label: string
  /** 「第 N 轮」：只在走过不止一轮时给。 */
  round?: string | undefined
  /** 改了还没保存。 */
  edited?: boolean
  place: 'edge' | 'inline'
  testId: string
  className?: string
  onOpen(anchor: HTMLElement): void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={cx(css.chip, props.place === 'edge' && css.edge, props.className)}
      data-status={props.status}
      data-edited={props.edited === true || undefined}
      data-testid={props.testId}
      aria-haspopup="menu"
      onClick={(event) => {
        event.stopPropagation()
        props.onOpen(event.currentTarget)
      }}
    >
      <SwapIcon name={RUN_ICON[props.status]} size={11} />
      <SwapText text={props.label} />
      {props.round !== undefined && <span className={css.round}>{props.round}</span>}
    </button>
  )
}
