/**
 * dsh-workflow-lite — 展示画布线上的一块：条件的小脸、牌子（字 / 回头 / 第几轮）、交接说明的小气泡。
 *
 * 编辑画布还是完整文字的牌子（faces/LineChip）加单独的交接标记；展示画布用小脸，这一块只给展示画布用。
 * 哪几块、字折不折由 model/showLanes 的 `markParts` 定（和布局估宽同一套）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowLineMark
 */

import { useLayoutEffect, useRef } from 'react'
import type { ConditionFace } from '../../model/showLanes.ts'
import { LineChip } from '../faces/LineChip.tsx'
import { cx } from '../kit/cx.ts'
import { LineFace } from '../kit/LineFace.tsx'
import css from './showLineMark.module.css'

/**
 * 从左到右：条件的小脸、牌子、交接气泡，后一块压住前一块一点边。通过、未通过的字（`fold`）平时折在脸后面，
 * 悬停这条线或短卡开着（`open`）时从脸里横着展开，整排往左让一半（仍以线上这一点为中心，布局按展开后的宽留了位置），
 * 交接气泡跟着挪到字的后面——只动缩放、平移和透明度，
 * 展开的宽度挂载时量一次。颜色跟线走：调用方在它或它的外层给 `--wl-chip`。整块是一个按钮，点它、悬停它都算这条线。
 */
export function ShowLineMark(props: {
  face: ConditionFace | null
  text: string
  /** 字折在脸后面（通过、未通过，没起名字、不回头）。 */
  fold: boolean
  back: boolean
  /** 线上附了交接说明。 */
  note: boolean
  /** 悬停这条线或它的短卡开着：小脸动一下，折着的字展开。 */
  open: boolean
  /** 这条线的短卡开着：牌子填满、竖眼笑成 ^^。 */
  selected: boolean
  round?: string | undefined
  /** 悬停提示（长条件的全文），挂在牌子上。 */
  tip?: string | undefined
  className?: string | undefined
  style?: React.CSSProperties | undefined
  attrs?: Record<`data-${string}`, string | boolean | undefined>
  onHover: (on: boolean) => void
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLButtonElement>(null)
  const foldRef = useRef<HTMLSpanElement>(null)
  const pill = props.back || props.text !== '' || props.round !== undefined
  // 折着的牌子缩着放（scale 不影响 offsetWidth），量出展开后的宽，交接气泡按它挪。
  useLayoutEffect(() => {
    const root = rootRef.current
    const fold = foldRef.current
    if (root === null) return
    if (fold === null) root.style.removeProperty('--fold-w')
    else root.style.setProperty('--fold-w', `${fold.offsetWidth}px`)
  }, [props.text, props.fold])
  const chip = pill && (
    <LineChip
      text={props.text}
      back={props.back}
      round={props.round}
      selected={props.selected}
      tip={props.tip}
      className={props.face === null ? undefined : css.afterFace}
    />
  )
  return (
    <button
      ref={rootRef}
      type="button"
      className={cx(css.mark, props.className)}
      style={props.style}
      data-opened={props.open || undefined}
      data-folded={(props.fold && pill) || undefined}
      {...props.attrs}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
      onClick={props.onClick}
    >
      <span className={css.row}>
        {props.face !== null && (
          <LineFace kind={props.face} selected={props.selected} hot={props.open} />
        )}
        {props.fold ? (
          <span ref={foldRef} className={css.fold}>
            {chip}
          </span>
        ) : (
          chip
        )}
        {props.note && (
          <LineFace
            kind="note"
            selected={props.selected}
            hot={props.open}
            className={props.face !== null || pill ? css.tail : undefined}
          />
        )}
      </span>
    </button>
  )
}
