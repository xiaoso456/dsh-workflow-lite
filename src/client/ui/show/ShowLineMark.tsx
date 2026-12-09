/**
 * dsh-workflow-lite — 展示画布线上的一块：条件的小脸、牌子（字 / 回头 / 第几轮）、交接说明的小气泡。
 *
 * 编辑画布还是完整文字的牌子（faces/LineChip）加单独的交接标记；展示画布用小脸，这一块只给展示画布用。
 * 哪几块、字折不折由 model/showLanes 的 `markParts` 定（和布局估宽同一套）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowLineMark
 */

import { memo, useLayoutEffect, useRef } from 'react'
import type { ConditionFace } from '../../model/showLanes.ts'
import type { ShowLine } from '../../model/showLayout.ts'
import { LineChip } from '../faces/LineChip.tsx'
import { cx } from '../kit/cx.ts'
import { LineFace } from '../kit/LineFace.tsx'
import place from './show.module.css'
import { NO_HOVER, type ShowHover } from './showHover.ts'
import css from './showLineMark.module.css'

/**
 * 所有折叠牌子共用一个 ResizeObserver：同一帧挂载几十上百张牌子时，在排版后、画前一次性批量读宽再批量写 `--fold-w`，
 * 避免每张牌子在各自的 `useLayoutEffect` 里交替读 `offsetWidth` / 写行内变量造成几十次整页同步重排。
 */
const foldWidths = (() => {
  const roots = new Map<Element, HTMLElement>()
  let observer: ResizeObserver | null = null
  const deliver = (entries: ResizeObserverEntry[]): void => {
    const writes: [HTMLElement, number][] = []
    for (const entry of entries) {
      const root = roots.get(entry.target)
      if (root === undefined) continue
      const width =
        entry.borderBoxSize?.[0]?.inlineSize ?? (entry.target as HTMLElement).offsetWidth
      writes.push([root, width])
    }
    for (const [root, width] of writes) {
      root.style.setProperty('--fold-w', `${Math.round(width)}px`)
    }
  }
  return {
    watch(fold: Element, root: HTMLElement): void {
      observer ??= new ResizeObserver(deliver)
      const had = roots.has(fold)
      roots.set(fold, root)
      if (!had) observer.observe(fold)
    },
    unwatch(fold: Element): void {
      if (!roots.delete(fold)) return
      observer?.unobserve(fold)
    },
  }
})()

/**
 * 从左到右：条件的小脸、牌子、交接气泡，后一块压住前一块一点边。通过、未通过的字（`fold`）平时折在脸后面，
 * 悬停这条线或短卡开着（`open`）时从脸里横着展开，整排往左让一半（仍以线上这一点为中心，布局按展开后的宽留了位置），
 * 交接气泡跟着挪到字的后面——只动缩放、平移和透明度，
 * 展开的宽度挂载时量一次。位置（线上的哪一点）、颜色（`--wl-chip`，线色）都由这一块自己按 `line` 摆。整块是一个按钮，点它、悬停它都算这条线；
 * 它是 memo 的，悬停别的东西时不跟着重渲染。
 */
export const ShowLineMark = memo(function ShowLineMark(props: {
  line: ShowLine
  /** 线色。 */
  color: string
  /** 实例里走没走过（模板里都算走过）。 */
  walked: boolean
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
  onHover: (hover: ShowHover) => void
  onLine: (id: string) => void
}): React.JSX.Element {
  const { line } = props
  // 只有交接气泡（没条件、没名字、不回头）：平时不画，悬停这条线（或它的短卡开着）才弹出来。
  const bubbleOnly = props.note && props.text === '' && !props.back
  const bubble = bubbleOnly ? (props.open ? 'shown' : 'hidden') : undefined
  const rootRef = useRef<HTMLButtonElement>(null)
  const foldRef = useRef<HTMLSpanElement>(null)
  const pill = props.back || props.text !== '' || props.round !== undefined
  // 折着的牌子缩着放（scale 不影响布局宽度），交给共用 ResizeObserver 批量量宽，不逼同步重排。
  useLayoutEffect(() => {
    const root = rootRef.current
    const fold = foldRef.current
    if (root === null) return
    if (fold === null) {
      root.style.removeProperty('--fold-w')
      return
    }
    if (typeof ResizeObserver === 'undefined') {
      root.style.setProperty('--fold-w', `${fold.offsetWidth}px`)
      return
    }
    foldWidths.watch(fold, root)
    return () => foldWidths.unwatch(fold)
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
      className={cx(css.mark, place.chip)}
      style={
        {
          translate: `calc(${line.chip?.x ?? 0}px - 50%) calc(${line.chip?.y ?? 0}px - 50%)`,
          '--wl-chip-base': props.color,
        } as React.CSSProperties
      }
      data-opened={props.open || undefined}
      data-folded={(props.fold && pill) || undefined}
      data-walked={props.walked}
      data-fold={bubble}
      data-testid="wl-show-chip"
      data-line={line.id}
      onPointerEnter={() => props.onHover({ ...NO_HOVER, line: line.id })}
      onPointerLeave={() => props.onHover(NO_HOVER)}
      onClick={(event) => {
        event.stopPropagation()
        props.onLine(line.id)
      }}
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
})
