/**
 * dsh-workflow-lite — 展示画布上开了「微停」的步骤，右下角骑着的小耳朵团子。
 *
 * 和记忆小云、文件小猫是一家：一块实心的珊瑚粉团子，顶上两只圆耳朵，两只竖胶囊眼往右偏（看向接下来那一步），
 * 眼睛用同色相的深色。外面一圈面板色把它和卡片描边、线隔开。
 * - 指上去：放大一点、往前瞟一眼、眨一下，左耳抖一下。
 * - 这一步的短卡开着（`peek`）：放大，竖眼笑成 ^^。
 * - 停在这一步等确认（`waiting`）：抬眼看人、两只耳朵竖起来，不动、不循环。
 *
 * 只动 transform 和 opacity。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowPauseDango
 */

import { memo } from 'react'
import css from './showPauseDango.module.css'

/** 24 见方里的形状：扁圆的身子（底稍平）、两只圆耳朵。 */
const BODY =
  'M12 5.6C18 5.6 21.3 9 21.3 13.6C21.3 18.2 18.5 20.6 12 20.6C5.5 20.6 2.7 18.2 2.7 13.6C2.7 9 6 5.6 12 5.6Z'
const EAR_L = 'M6.8 3.4a2.7 2.7 0 1 1 0 5.4a2.7 2.7 0 1 1 0-5.4z'
const EAR_R = 'M17.2 3.4a2.7 2.7 0 1 1 0 5.4a2.7 2.7 0 1 1 0-5.4z'
/** 两只竖胶囊眼（宽 2.8、高 6.4）：中点比身子正中往右 2.6、往上 0.8，间距 5.2。 */
const EYE_X = [12, 17.2]
const EYE_Y = 12.8
const EYE_W = 2.8
const EYE_H = 6.4
/** 选中时换上的 ^^。 */
const SMILE = EYE_X.map((x) => `M${x - 1.4} ${EYE_Y + 0.84}l1.4 -1.61 1.4 1.61`).join('')

export const ShowPauseDango = memo(function ShowPauseDango(props: {
  /** 读屏的名字，也是悬停提示（短卡开着时不挂提示，免得和短卡叠在一起）。 */
  label: string
  /** 这一步的短卡开着。 */
  peek: boolean
  /** 正停在这一步等确认。 */
  waiting: boolean
}): React.JSX.Element {
  return (
    <span
      className={css.dango}
      role="img"
      aria-label={props.label}
      data-peek={props.peek || undefined}
      data-waiting={props.waiting || undefined}
      data-wl-tip={props.peek ? undefined : props.label}
      data-testid="wl-show-pause"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path className={css.gap} d={EAR_L} />
        <path className={css.gap} d={EAR_R} />
        <path className={css.gap} d={BODY} />
        <g className={css.fig}>
          <path className={css.earL} d={EAR_L} />
          <path className={css.earR} d={EAR_R} />
          <path className={css.body} d={BODY} />
          <g className={css.eyes}>
            {EYE_X.map((x) => (
              <rect
                key={x}
                x={x - EYE_W / 2}
                y={EYE_Y - EYE_H / 2}
                width={EYE_W}
                height={EYE_H}
                rx={EYE_W / 2}
              />
            ))}
          </g>
          <path className={css.smile} d={SMILE} />
        </g>
      </svg>
    </span>
  )
})
