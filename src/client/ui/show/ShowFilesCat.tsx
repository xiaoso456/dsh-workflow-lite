/**
 * dsh-workflow-lite — 展示画布步骤卡下沿的文件小猫：这一步写的文件没显示出来（资源、看板都关着）时骑在卡片下沿。
 *
 * 一块实心的猫形纸片（耳朵、身子同一个颜色，只有一张脸），身子左下拖一条小尾巴：
 * - 多个文件时后面躲着一只小一圈的小猫，平时藏在身后、只在左上角外面露一点歪着的小耳朵；右下角写 ×N。
 * - 指上去：脸放大一点、眨一下眼、左耳抖一下；一个文件时尾巴往上甩一下就停。
 *   多个文件时后面那只往左探出、歪着头露出小半张脸，尾巴跟着同一条弹簧落到它脚下托着它，停稳后不再动。
 * - 这一步的短卡开着（`peek`）时保持探头，主体眨一只眼：右眼上眼皮落下来合成一道弧，脑袋往右回正一点、
 *   右耳往外撇，左眼不动只微微眯起。
 *
 * 层次从远到近：外轮廓的隔开圈 → 尾巴 → 后面那只（先切一道缝）→ 主体。主体和后面那只之间的缝用遮罩挖在后面那只上，
 * 不在主体外面整圈描，尾巴根才连着身子。只动 transform 和 opacity。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowFilesCat
 */

import { memo, useId } from 'react'
import { cx } from '../kit/cx.ts'
import css from './showFilesCat.module.css'

/** 24 见方里的形状：圆角方身子、外歪的左耳、竖着的右耳、左下的小尾巴。 */
const BODY =
  'M8.6 8h7.2a4.4 4.4 0 0 1 4.4 4.4v4.9a4.4 4.4 0 0 1-4.4 4.4H8.6a4.4 4.4 0 0 1-4.4-4.4v-4.9A4.4 4.4 0 0 1 8.6 8z'
const EAR_L = 'M10.8 8.9C9.3 6.6 7.3 4.9 4.8 3.9C4.1 3.6 3.5 4.1 3.6 4.8C3.9 7.1 4 9.4 4.2 12Z'
const EAR_R =
  'M19.9 12.5C20.1 8.6 19.5 5.2 18.2 2.9C17.8 2.2 17 2.1 16.5 2.7C15.1 4.4 13.8 6.3 12.9 8.7Z'
const TAIL = 'M4.6 18.8c-1.4 1.4-3.4 1.6-4.8.8c-.8-.5-1-1.4-.6-2.2'
/** 整只往左歪一点。 */
const TILT = 'rotate(-4 12 15)'
/** 后面那只：绕脚下缩到 0.64，往左歪得厉害、躲在主体左上方（越远越小、越高）。探头的位移、角度在样式里。 */
const BACK = 'translate(-2.2 -4) rotate(-26 12 21) translate(12 21) scale(0.64) translate(-12 -21)'
/** 两只竖胶囊眼（比身子正中偏右上），后面那只的眼睛再往右挪 1：只露左半边脸时，看得见的左眼也朝右看。 */
const EYES = [9.1, 14.9]
const BACK_EYES = [10.1, 15.9]
const EYE_Y = 11.6
/** 眨眼后闭上的右眼：一段圆弧，落在原来右眼中间偏下、往里收一点。 */
const LID = 'M14.25 15a2.1 2.1 0 0 0 3.3 0'

const capsules = (xs: readonly number[]): React.JSX.Element[] =>
  xs.map((x) => <rect key={x} x={x} y={EYE_Y} width={2.8} height={6} rx={1.4} />)

/** 后面那只的一层（隔开圈、缝或实心），探头时三层一起动；它的耳朵不跟着主体抖。 */
function Sheet(props: { part: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <g className={css.sheet}>
      <g transform={BACK}>
        <path className={props.part} d={EAR_L} />
        <path className={props.part} d={EAR_R} />
        <path className={props.part} d={BODY} />
        {props.children}
      </g>
    </g>
  )
}

function Tail(props: { part: string }): React.JSX.Element {
  return (
    <g className={css.swing}>
      <g className={css.wag}>
        <path className={props.part} d={TAIL} />
      </g>
    </g>
  )
}

export const ShowFilesCat = memo(function ShowFilesCat(props: {
  /** 几个文件。 */
  count: number
  /** 这一步的短卡开着。 */
  peek: boolean
  /** 读屏的名字，也是悬停提示（短卡开着时不挂提示，免得和短卡叠在一起）。 */
  label: string
}): React.JSX.Element {
  const many = props.count > 1
  const mask = `wl-cat-${useId().replace(/[^\w-]/gu, '')}`
  return (
    <span
      className={css.cat}
      role="img"
      aria-label={props.label}
      data-peek={props.peek || undefined}
      data-wl-tip={props.peek ? undefined : props.label}
      data-testid="wl-show-files-cat"
    >
      <svg
        className={css.face}
        viewBox="0 0 24 24"
        aria-hidden="true"
        data-many={many || undefined}
      >
        <g className={css.fig} transform={TILT}>
          {/* 外轮廓的隔开圈：后面那只、尾巴、主体合起来一圈。 */}
          {many && <Sheet part={css.gap} />}
          <Tail part={css.gapTail} />
          <path className={css.gap} d={EAR_L} />
          <path className={css.gap} d={EAR_R} />
          <path className={css.gap} d={BODY} />
          <Tail part={css.tail} />
          {many && (
            <>
              {/* 主体外扩一圈的地方从后面那只上挖掉；耳朵用同样的类名，抖、撇的时候挖掉的形状跟着动。 */}
              <mask id={mask} maskUnits="userSpaceOnUse" x={-30} y={-30} width={90} height={90}>
                <rect x={-30} y={-30} width={90} height={90} fill="white" />
                <path className={cx(css.cut, css.earL)} d={EAR_L} />
                <path className={cx(css.cut, css.earR)} d={EAR_R} />
                <path className={css.cut} d={BODY} />
              </mask>
              <g mask={`url(#${mask})`}>
                <Sheet part={css.seam} />
                <Sheet part={css.back}>
                  <g className={css.backEyes}>{capsules(BACK_EYES)}</g>
                </Sheet>
              </g>
            </>
          )}
          <path className={cx(css.solid, css.earL)} d={EAR_L} />
          <path className={cx(css.solid, css.earR)} d={EAR_R} />
          <path className={css.solid} d={BODY} />
          <g className={css.eyes}>
            <rect className={css.eyeL} x={EYES[0]} y={EYE_Y} width={2.8} height={6} rx={1.4} />
            <rect className={css.eyeR} x={EYES[1]} y={EYE_Y} width={2.8} height={6} rx={1.4} />
          </g>
          <path className={css.lid} d={LID} />
        </g>
      </svg>
      {many && <span className={css.count}>×{props.count}</span>}
    </span>
  )
})
