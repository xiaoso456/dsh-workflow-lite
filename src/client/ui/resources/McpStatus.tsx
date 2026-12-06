/**
 * dsh-workflow-lite — 一项 MCP 服务的状态：实心圆点按色调换色 + 状态 + 细节（放不下省略，悬停看全）。
 * 说什么由 `model/mcpStatus.ts` 定；「选择 MCP 服务」和运行实例右栏都用它。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/resources/McpStatus
 */

import type { McpStatusView } from '../../model/mcpStatus.ts'
import { cx } from '../kit/cx.ts'
import css from './mcpStatus.module.css'

export function McpStatus(props: {
  view: McpStatusView
  className?: string
  testId?: string
}): React.JSX.Element {
  const { view } = props
  return (
    <span
      className={cx(css.status, props.className)}
      data-tone={view.tone}
      data-testid={props.testId}
    >
      <span className={css.dot} />
      <span className={css.text}>{view.text}</span>
      {view.detail !== undefined && (
        <span className={css.detail} data-wl-tip={view.detail}>
          {view.detail}
        </span>
      )}
    </span>
  )
}
