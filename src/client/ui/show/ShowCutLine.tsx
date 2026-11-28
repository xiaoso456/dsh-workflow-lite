/**
 * dsh-workflow-lite — 展示画布上断开画的线（换排时要从右往左横穿的大回环）：平时只画两头，
 * 端点是空心点；悬停一头、它的条件签或两头的步骤时，中段从两个端点往中间长出来，端点收起。
 * 箭头、活起来时的光晕和其他线一样（光晕的中段也一起长出来）。
 *
 * 线和光晕各是整条（悬停时看到的就是它），露哪些由遮罩管：两头一直露着，中段靠遮罩里描边偏移藏起来、
 * 悬停时长出来。悬停只改属性，不插拔元素（宿主页面插拔元素要整页重算样式）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowCutLine
 */

import { memo } from 'react'
import type { Box, ShowCut, ShowLine } from '../../model/showLayout.ts'
import lineFace from '../faces/line.module.css'
import { cx } from '../kit/cx.ts'
import type { LinePaint } from './linePaint.ts'
import css from './show.module.css'
import { NO_HOVER, type ShowHover } from './showHover.ts'

export interface ShowCutLineProps {
  line: ShowLine
  cut: ShowCut
  /** 遮罩的 id（同一页里唯一）。 */
  maskId: string
  /** 遮罩管的范围（整张图）。 */
  area: Box
  /** 线色和箭头。 */
  paint: LinePaint
  walked: boolean
  lit: boolean
  /** 活起来：垫光晕。 */
  active: boolean
  /** 补上中段。 */
  open: boolean
  onHover(hover: ShowHover): void
  onLine(id: string): void
}

/** 遮罩里的半段：描边偏移从整段长退到 0，就是从端点往中间画出来。 */
function Grow(props: { d: string; len: number }): React.JSX.Element {
  return (
    <path
      className={css.cutGrow}
      d={props.d}
      style={{ '--wl-cut-len': props.len } as React.CSSProperties}
    />
  )
}

export const ShowCutLine = memo(function ShowCutLine(props: ShowCutLineProps): React.JSX.Element {
  const { line, cut, area } = props
  const look = cx(
    lineFace.flow,
    line.back && lineFace.back,
    line.orderOnly && lineFace.orderOnly,
    css.line,
  )
  const { color, arrow } = props.paint
  const hover = {
    onPointerEnter: () => props.onHover({ ...NO_HOVER, line: line.id }),
    onPointerLeave: () => props.onHover(NO_HOVER),
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation()
      props.onLine(line.id)
    },
  }
  return (
    <g className={css.cut} data-opened={props.open} data-walked={props.walked}>
      {/* 露哪些：两头一直露着，中段的两半悬停时从端点长出来。 */}
      <mask
        id={props.maskId}
        maskUnits="userSpaceOnUse"
        x={area.x}
        y={area.y}
        width={area.w}
        height={area.h}
      >
        <path className={css.cutShow} d={cut.head} />
        <path className={css.cutShow} d={cut.tail} />
        <Grow d={cut.grow[0]} len={cut.growLen[0]} />
        <Grow d={cut.grow[1]} len={cut.growLen[1]} />
      </mask>
      {/* 光晕和线都是整条（和不断开时一样），没有接头。 */}
      <g mask={`url(#${props.maskId})`}>
        <path
          className={lineFace.halo}
          d={line.drawn}
          data-active={props.active}
          style={{ stroke: color }}
        />
        <path
          className={look}
          d={line.drawn}
          data-lit={props.lit}
          style={{ stroke: color }}
          markerEnd={arrow}
        />
      </g>
      {[cut.from, cut.to].map(([x, y]) => (
        <circle
          key={`${x},${y}`}
          className={css.cutEnd}
          cx={x}
          cy={y}
          r={3.5}
          style={{ stroke: color }}
        />
      ))}
      <path className={css.cutHit} d={cut.head} {...hover} />
      <path className={css.cutHit} d={cut.tail} {...hover} />
    </g>
  )
})
