/**
 * dsh-workflow-lite — 展示画布上断开画的线（换排时要从右往左横穿的大回环）：平时只画两头，
 * 端点是空心点；悬停一头、它的条件签或两头的步骤时，中段从两个端点往中间长出来，端点收起。
 * 箭头、活起来时的光晕和其他线一样（光晕的中段也一起长出来）。
 *
 * 中段一直挂着，靠遮罩的描边偏移藏起来；悬停只改属性，不插拔元素（宿主页面插拔元素要整页重算样式）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowCutLine
 */

import type { Box, ShowCut, ShowLine } from '../../model/showLayout.ts'
import { flowArrow } from '../faces/FlowArrows.tsx'
import lineFace from '../faces/line.module.css'
import { cx } from '../kit/cx.ts'
import { WHEN_COLOR } from '../kit/lineColors.ts'
import css from './show.module.css'

export interface ShowCutLineProps {
  line: ShowLine
  cut: ShowCut
  /** 遮罩的 id（同一页里唯一）。 */
  maskId: string
  /** 遮罩管的范围（整张图）。 */
  area: Box
  walked: boolean
  lit: boolean
  /** 活起来：垫光晕。 */
  active: boolean
  /** 补上中段。 */
  open: boolean
  onHover(on: boolean): void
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

export function ShowCutLine(props: ShowCutLineProps): React.JSX.Element {
  const { line, cut, area } = props
  const look = cx(
    lineFace.flow,
    line.back && lineFace.back,
    line.orderOnly && lineFace.orderOnly,
    css.line,
  )
  const color = WHEN_COLOR[line.when]
  const hover = {
    onPointerEnter: () => props.onHover(true),
    onPointerLeave: () => props.onHover(false),
  }
  return (
    <g className={css.cut} data-opened={props.open} data-walked={props.walked}>
      <mask
        id={props.maskId}
        maskUnits="userSpaceOnUse"
        x={area.x}
        y={area.y}
        width={area.w}
        height={area.h}
      >
        <Grow d={cut.halves[0]} len={cut.halfLen[0]} />
        <Grow d={cut.halves[1]} len={cut.halfLen[1]} />
      </mask>
      {[cut.head, cut.tail].map((d) => (
        <path
          key={d}
          className={lineFace.halo}
          d={d}
          data-active={props.active}
          style={{ stroke: color }}
        />
      ))}
      <path
        className={lineFace.halo}
        d={cut.mid}
        data-active={props.active}
        mask={`url(#${props.maskId})`}
        style={{ stroke: color }}
      />
      {/* 虚线的节奏接着前一段走，补上以后看不出接缝。 */}
      <path
        className={look}
        d={cut.mid}
        data-lit={props.lit}
        mask={`url(#${props.maskId})`}
        style={{ stroke: color, strokeDashoffset: -cut.headLen }}
      />
      <path className={look} d={cut.head} data-lit={props.lit} style={{ stroke: color }} />
      <path
        className={look}
        d={cut.tail}
        data-lit={props.lit}
        style={{ stroke: color, strokeDashoffset: -(cut.headLen + cut.midLen) }}
        markerEnd={flowArrow(line.when)}
      />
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
}
