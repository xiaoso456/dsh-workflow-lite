/**
 * dsh-workflow-lite — 排队记号里的沙漏：半透明的胖玻璃、实色的沙，不描边，像一颗软糖。
 *
 * 挂着就在流：上半的沙往腰里缩、下半的沙丘从底下堆起来，流完停一下再慢慢翻过来，翻完接着流。
 * 上半的沙就是下半沙丘转 180° 的样子，所以翻完那一刻和下一轮开头一模一样，循环没有接缝。
 *
 * 玻璃、上沙、下沙各是一个独立的 `<svg>`，叠在一层转动的外壳里：动画只改这几个元素自己的 transform，
 * 浏览器把它们提成合成层、整段交给合成器跑，主线程每帧不算样式、不重画（动画写在 SVG 里面的 `<path>` 上就做不到）。
 * 藏起来（`display: none`）时动画不跑、也不占合成层；减少动效时停在「上面满、下面空」那一帧。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/trigger/QueueGlass
 */

import css from './queueGlass.module.css'

/** 胖肚子玻璃（24 格）：上下两个圆鼓的泡，腰收到 4 宽，上下沿是圆角。 */
const GLASS =
  'M7.2 2.8h9.6a1.6 1.6 0 0 1 1.6 1.7c-.3 3.6-2.4 5.6-4.2 7.5 1.8 1.9 3.9 3.9 4.2 7.5a1.6 1.6 0 0 1-1.6 1.7H7.2a1.6 1.6 0 0 1-1.6-1.7c.3-3.6 2.4-5.6 4.2-7.5C8 10.1 5.9 8.1 5.6 4.5a1.6 1.6 0 0 1 1.6-1.7z'
/** 下半的沙丘。 */
const DUNE = 'M8 19.6c.7-2.6 2.2-4 4-4s3.3 1.4 4 4c.1.5-.2.9-.7.9H8.7c-.5 0-.8-.4-.7-.9z'
/** 上半的沙：沙丘绕 (12, 12) 转 180°（写成路径，缩放的基准点才对得准腰）。 */
const TOP = 'M16 4.4c-.7 2.6-2.2 4-4 4s-3.3-1.4-4-4c-.1-.5.2-.9.7-.9h6.6c.5 0 .8.4.7.9z'

export function QueueGlass(props: { size: number }): React.JSX.Element {
  const box = { width: props.size, height: props.size }
  return (
    <span className={css.glass} style={box} aria-hidden="true">
      <span className={css.turn}>
        <svg className={css.layer} viewBox="0 0 24 24" aria-hidden="true">
          <path className={css.pane} d={GLASS} />
        </svg>
        <svg className={`${css.layer} ${css.top}`} viewBox="0 0 24 24" aria-hidden="true">
          <path className={css.sand} d={TOP} />
        </svg>
        <svg className={`${css.layer} ${css.bottom}`} viewBox="0 0 24 24" aria-hidden="true">
          <path className={css.sand} d={DUNE} />
        </svg>
      </span>
    </span>
  )
}
