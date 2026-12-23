/**
 * dsh-workflow-lite — 来源的图标块（左栏一行、右栏标题共用）：自带的罗盘，清单文件在本机的文件夹，从网址读的地球；
 * 自带的蓝，读不到的珊瑚，别的青。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceMark
 */

import type { SourceView } from '../../../../shared/wire/remote.ts'
import { cx } from '../../kit/cx.ts'
import ui from '../../kit/ui.module.css'
import { SwapIcon } from '../../motion/swapText.tsx'

export function SourceMark(props: {
  source: SourceView
  size: number
  className: string
}): React.JSX.Element {
  const { source } = props
  const color = source.error !== undefined ? 'coral' : source.builtin === true ? 'blue' : 'teal'
  const icon = source.builtin === true ? 'compass' : source.file !== undefined ? 'folder' : 'globe'
  return (
    <span className={cx(ui.kind, props.className)} data-color={color}>
      <SwapIcon name={icon} size={props.size} />
    </span>
  )
}
