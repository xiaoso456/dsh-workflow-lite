/**
 * dsh-workflow-lite — 排队的取号小票：一张两边带半圆缺口的实心小票，斜着放，里面一张脸（「取了号在等叫」）。
 *
 * 和画布上那一家小脸同一个画法：一整块强调色、不描边，两颗竖胶囊眼睛（略偏右上、间距放开，强调色上的反白色）；
 * 排着不止一个时右下角压一块「×N」小数牌，面板底、不带边框，和文件夹小猫的数一样。
 * 平时安静，约 5 秒轻轻摆一下、眨一下眼。
 *
 * 票和眼睛各是一个独立的 `<svg>`，叠在一层会摆的外壳里：动画只改这几个元素自己的 transform，整段交给合成器，
 * 主线程每帧不算样式、不重画。藏起来（`display: none`）时动画不跑；减少动效时斜着停住。
 * 数牌一直挂着、个数变了只换字（1 个时是空的、不显示），不插拔元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/trigger/QueueTicket
 */

import css from './queueTicket.module.css'

/** 24 格里的小票：圆角 3，左右两边正中各一道半圆缺口。 */
const TICKET =
  'M4.5 4.5h15a3 3 0 0 1 3 3v2.2a2.3 2.3 0 0 0 0 4.6v2.2a3 3 0 0 1-3 3h-15a3 3 0 0 1-3-3v-2.2a2.3 2.3 0 0 0 0-4.6V7.5a3 3 0 0 1 3-3z'
/** 两颗竖胶囊眼：中点在 (13, 11.6)，比票面正中偏右上。 */
const EYES = [9.1, 14.3]
const EYE_Y = 9.1

export function QueueTicket(props: { count: number }): React.JSX.Element {
  return (
    <span className={css.ticket} aria-hidden="true">
      <span className={css.sway}>
        <svg className={css.layer} viewBox="0 0 24 24" aria-hidden="true">
          <path className={css.body} d={TICKET} />
        </svg>
        <svg className={`${css.layer} ${css.eyes}`} viewBox="0 0 24 24" aria-hidden="true">
          {EYES.map((x) => (
            <rect key={x} x={x} y={EYE_Y} width={2.6} height={5} rx={1.3} />
          ))}
        </svg>
      </span>
      <span className={css.count}>{props.count > 1 ? `×${String(props.count)}` : ''}</span>
    </span>
  )
}
