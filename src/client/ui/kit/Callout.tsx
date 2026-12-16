/**
 * dsh-workflow-lite — 一条提醒：图标和一段话，按语气（提醒 / 出错 / 成功）换颜色；
 * 可在文字后面放一个按钮、右边放一个 ✕ 收掉它。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/Callout
 */

import css from './callout.module.css'
import { Icon, type IconName } from './Icon.tsx'

export function Callout(props: {
  tone?: 'warn' | 'error' | 'ok'
  icon?: IconName
  children: React.ReactNode
  testId?: string
  /** 文字后面一个按钮（如「在「工作流」里查看」），由调用方给好；在 ✕ 前面。 */
  action?: React.ReactNode
  /** 给了就在右边放一个 ✕，点一下收掉这条（`closeLabel` 是它的名字与悬浮提示）。 */
  onClose?: () => void
  closeLabel?: string
}): React.JSX.Element {
  return (
    <div className={css.callout} data-tone={props.tone} role="status" data-testid={props.testId}>
      <Icon
        name={props.icon ?? (props.tone === 'ok' ? 'check' : props.tone ? 'alert' : 'info')}
        size={14}
      />
      <span className={css.calloutText}>{props.children}</span>
      {props.action !== undefined && <span className={css.calloutAction}>{props.action}</span>}
      {props.onClose !== undefined && (
        <button
          type="button"
          className={css.calloutClose}
          data-testid={props.testId === undefined ? undefined : `${props.testId}-close`}
          aria-label={props.closeLabel}
          data-wl-tip={props.closeLabel}
          onClick={props.onClose}
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  )
}
