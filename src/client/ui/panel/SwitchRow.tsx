/**
 * dsh-workflow-lite — 面板里的一行开关：左边开关，右边标题加一句说明，整行可点。
 *
 * 面板里成组的布尔选项都用它（输入卡片的「必填」、触发器「保护」里的「补发错过的触发」、
 * 步骤「执行设置」里的「微停」），样子只有这一份；长说明不写在行里，放进所在小标题的「?」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/panel/SwitchRow
 */

import { SwitchTrack } from '../motion/marks.tsx'
import css from './panel.module.css'

export function SwitchRow(props: {
  on: boolean
  title: string
  /** 标题下面的一句说明。 */
  desc: string
  testId: string
  onToggle(on: boolean): void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.on}
      className={css.required}
      data-testid={props.testId}
      onClick={() => props.onToggle(!props.on)}
    >
      <SwitchTrack on={props.on} />
      <span className={css.requiredText}>
        <span className={css.requiredTitle}>{props.title}</span>
        <span className={css.requiredDesc}>{props.desc}</span>
      </span>
    </button>
  )
}
