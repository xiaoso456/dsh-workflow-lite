/**
 * dsh-workflow-lite — 线上的牌子：条件或名字，回头线前面带循环图标，实例里回头线后面跟「第 N 轮」。
 * 编辑画布的流程线和展示画布的线共用这一块，长得一样；摆在哪、点了做什么由用它的地方定。
 *
 * 颜色跟线走：调用方在它或它的外层给 `--wl-chip`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/LineChip
 */

import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { FadeMark, FadeText } from '../motion/marks.tsx'
import css from './lineChip.module.css'

export interface LineChipProps {
  text: string
  /** 回头的线：前面带循环图标。 */
  back: boolean
  /** 「第 N 轮」（只在实例里、走过不止一轮时给）。 */
  round?: string | undefined
  selected?: boolean
  /** 悬停提示（长条件的全文）。 */
  tip?: string | undefined
  className?: string | undefined
  style?: React.CSSProperties | undefined
  /** 给了就是按钮（编辑画布点它选中线）；不给是不接点击的一块。 */
  onClick?: ((event: React.MouseEvent<HTMLButtonElement>) => void) | undefined
  /** 其余属性（data-*、testid）原样放到根元素上。 */
  attrs?: Record<`data-${string}`, string | boolean | undefined>
  /** 鼠标移进、移出（展示画布上断开画的线：悬停牌子补上整条线）。 */
  onHover?: ((on: boolean) => void) | undefined
}

export function LineChip(props: LineChipProps): React.JSX.Element {
  const selected = props.selected === true
  const body = (
    <>
      {props.back && (
        <FadeMark on={selected}>
          <Icon name="loop" size={11} />
        </FadeMark>
      )}
      {props.text !== '' && <FadeText className={css.text} text={props.text} on={selected} />}
      {props.round !== undefined && (
        <span className={css.round}>
          <FadeText text={props.round} on={selected} />
        </span>
      )}
    </>
  )
  const shared = {
    className: cx(css.chip, props.className),
    style: props.style,
    'data-selected': selected || undefined,
    'data-wl-tip': props.tip,
    ...props.attrs,
    onPointerEnter: props.onHover === undefined ? undefined : () => props.onHover?.(true),
    onPointerLeave: props.onHover === undefined ? undefined : () => props.onHover?.(false),
  }
  if (props.onClick === undefined) return <span {...shared}>{body}</span>
  const onClick = props.onClick
  return (
    <button type="button" {...shared} onClick={onClick}>
      {body}
    </button>
  )
}
