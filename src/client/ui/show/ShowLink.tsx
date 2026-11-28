/**
 * dsh-workflow-lite — 展示画布上悬停才亮出的一条虚线：顺着东西流动的方向长出来（读：资料 → 步骤；产出：步骤 → 资料），
 * 移开时从流入的一头沿着线收回去。每条线自己一块遮罩（共用一块的话，长到一条时旁边挤在一起的几条也会露出一截）；
 * 只改属性，不插拔元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowLink
 */

import { memo } from 'react'
import type { ShowLayout } from '../../model/showLayout.ts'
import { linkColor } from './linePaint.ts'
import css from './show.module.css'

export const ShowLink = memo(function ShowLink(props: {
  link: ShowLayout['links'][number]
  /** 遮罩的 id（同一页里唯一）。 */
  maskId: string
  /** 遮罩管的范围（整张图）。 */
  area: { x: number; y: number; w: number; h: number }
  on: boolean
}): React.JSX.Element {
  const { link, area, on } = props
  return (
    <g style={{ '--wl-reach': link.reach } as React.CSSProperties}>
      <mask
        id={props.maskId}
        maskUnits="userSpaceOnUse"
        x={area.x}
        y={area.y}
        width={area.w}
        height={area.h}
      >
        <path className={css.linkReveal} d={link.path} pathLength={1} data-on={on} />
      </mask>
      <path
        className={css.link}
        d={link.path}
        data-on={on}
        mask={`url(#${props.maskId})`}
        style={{ stroke: linkColor(link.access) }}
      />
    </g>
  )
})
