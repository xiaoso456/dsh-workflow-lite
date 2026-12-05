/**
 * dsh-workflow-lite — 展示卡的标题行：类型签、名字、紧跟名字的状态位、看的是哪一版的版本位，后面接各自的标记和按钮。
 * 编辑画布的展示卡、展示画布的看板共用这一行（样子在 display.module.css）。
 *
 * 「交互中」标签一直挂着，卡片进了交互（`data-interactive`）才露出来：进出交互只改属性，不插拔元素。
 * 它在右边、版本位前面：名字那一段撑满剩下的地方，标签的宽度从那里扣，出现、消失时右边的版本位和按钮不挪。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/DisplayHead
 */

import type { StepColor } from '../../../shared/appearance.ts'
import type { ResourceKind } from '../../../shared/types.ts'
import { tintStyle } from '../faces/tint.ts'
import { Icon } from '../kit/Icon.tsx'
import { KIND_ICON } from '../kit/resourceUi.ts'
import css from './display.module.css'

/**
 * 状态位、版本位是空的挂点：展示区里的内容（生成中、刚更新、各轮产出）用 portal 挂进来，
 * 所以这里把两个元素交出去（`onStatus` / `onSlot`），由调用方放进 HistorySlotContext。
 */
export function DisplayHead(props: {
  kind: ResourceKind
  /** 文件的扩展名（类型签上写它）；空串就画类型图标。 */
  ext: string
  tint: StepColor | null
  title: string
  tip?: string | undefined
  /** 交互时标题行上的标签文字（「交互中」），后面跟着退出键 Esc。 */
  liveText: string
  onStatus(element: HTMLElement | null): void
  onSlot(element: HTMLElement | null): void
  /** 版本位后面的东西：告警标记、操作按钮。 */
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <span className={css.head} data-wl-tip={props.tip === '' ? undefined : props.tip}>
      <span
        className={css.tab}
        data-kind={props.kind}
        data-tinted={props.tint !== null}
        style={tintStyle(props.tint)}
        aria-hidden="true"
      >
        {props.ext !== '' ? props.ext : <Icon name={KIND_ICON[props.kind]} size={12} />}
      </span>
      <span className={css.titleLine}>
        <span className={css.title}>{props.title}</span>
        <span ref={props.onStatus} className={css.statusSlot} />
      </span>
      <span className={css.liveTag} data-testid="wl-display-live">
        <span className={css.liveDot} aria-hidden="true" />
        {props.liveText}
        <kbd className={css.liveKey}>Esc</kbd>
      </span>
      <span ref={props.onSlot} className={css.historySlot} />
      {props.children}
    </span>
  )
}
