/**
 * dsh-workflow-lite — 展示画布上一条不断开的流程线：光晕 + 本体 + 一条宽判定区。
 * 亮起、活起来只改属性，没变的线不跟着重渲染。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowFlowLine
 */

import { memo } from 'react'
import type { ShowLine } from '../../model/showLayout.ts'
import lineFace from '../faces/line.module.css'
import { cx } from '../kit/cx.ts'
import { growable } from './linePaint.ts'
import css from './show.module.css'
import { NO_HOVER, type ShowHover } from './showHover.ts'

export const ShowFlowLine = memo(function ShowFlowLine(props: {
  line: ShowLine
  /** 线色和箭头。 */
  color: string
  arrow: string
  /** 起点那一步在第几列：线按几列错开着长。 */
  column: number
  /** 换布局之前这条线画在哪；没有的是这次才有的线。 */
  old: string | undefined
  /** 旧路径只有断开画的两头：收回去时末尾不是线的终点，不能带箭头。 */
  stub: boolean
  /** 新布局里已经没有、只为演完收回去才留着的。 */
  leaving: boolean
  /** 实例里走没走过（模板里都算走过）。 */
  walked: boolean
  lit: boolean
  /** 活起来：垫光晕。 */
  active: boolean
  onHover(hover: ShowHover): void
  onLine(id: string): void
}): React.JSX.Element {
  const { line, old, leaving } = props
  return (
    <g
      className={css.line}
      data-walked={props.walked}
      style={{ '--wl-i': Math.min(props.column, 6) } as React.CSSProperties}
    >
      <path
        className={cx(lineFace.halo, css.lineHalo)}
        d={line.drawn}
        data-active={props.active}
        style={{ stroke: props.color }}
      />
      <path
        className={cx(
          lineFace.flow,
          line.back && lineFace.back,
          line.orderOnly && lineFace.orderOnly,
          css.line,
        )}
        d={line.drawn}
        pathLength={growable(line) ? 1 : undefined}
        data-grow={growable(line) || undefined}
        data-back={line.back || undefined}
        data-lit={props.lit}
        data-fresh={old === undefined || undefined}
        data-leaving={leaving || undefined}
        data-stub={props.stub || undefined}
        style={
          {
            stroke: props.color,
            '--wl-d-old': old === undefined ? undefined : `path("${old}")`,
          } as React.CSSProperties
        }
        markerEnd={props.arrow}
      />
      {!leaving && (
        // biome-ignore lint/a11y/noStaticElementInteractions: 线身上的宽判定区，键盘走线上的牌子和步骤
        <path
          className={css.lineHit}
          d={line.drawn}
          onPointerEnter={() => props.onHover({ ...NO_HOVER, line: line.id })}
          onPointerLeave={() => props.onHover(NO_HOVER)}
          onClick={(event) => {
            event.stopPropagation()
            props.onLine(line.id)
          }}
        />
      )}
    </g>
  )
})
