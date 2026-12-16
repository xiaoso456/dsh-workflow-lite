/**
 * dsh-workflow-lite — 来源的图标块（左栏一行、右栏标题共用）：自带的罗盘、加的书架；
 * 自带的蓝，读不到的珊瑚，别的青。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceMark
 */

import type { SourceView } from '../../../../shared/wire/remote.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'

export function SourceMark(props: {
  source: SourceView
  size: number
  className: string
}): React.JSX.Element {
  const { source } = props
  const color = source.error !== undefined ? 'coral' : source.builtin === true ? 'blue' : 'teal'
  return (
    <span className={cx(ui.kind, props.className)} data-color={color}>
      <Icon name={source.builtin === true ? 'compass' : 'library'} size={props.size} />
    </span>
  )
}
