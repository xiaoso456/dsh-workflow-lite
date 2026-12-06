/**
 * dsh-workflow-lite — 展示画布的小脸：线上交接说明的气泡、通过、未通过、自定义条件各一张，图例里也用它；
 * 步骤卡上沿那朵记忆小云（记忆没显示时）、那只小机器人（指定了执行者时）也是这一家。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/LineFace
 */

import { cx } from './cx.ts'
import css from './lineFace.module.css'

export type LineFaceKind = 'note' | 'pass' | 'fail' | 'custom' | 'memory' | 'executor'

/** 眼睛：两颗竖胶囊、笑成 ^^、× ×。 */
type Eyes = 'dots' | 'happy' | 'cross'

interface FaceShape {
  /** 身子（24 见方）。 */
  body: string
  eyes: Eyes
  /** 两只眼睛的中点与间距：比身子正中稍稍往右上偏（背对来路、看向线去的那一步），间距放开。 */
  cx: number
  cy: number
  gap: number
}

const CIRCLE = 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18z'

const FACES: Record<LineFaceKind, FaceShape> = {
  // 交接说明：三个角圆、左下角收成小直角的聊天气泡。
  note: {
    body: 'M12 2.8a9 9 0 0 1 0 18H4.8a1.8 1.8 0 0 1-1.8-1.8v-7.2a9 9 0 0 1 9-9z',
    eyes: 'dots',
    cx: 12.9,
    cy: 11.2,
    gap: 5.4,
  },
  // 通过、未通过：同一颗圆球，只换眼睛。
  pass: { body: CIRCLE, eyes: 'happy', cx: 13.1, cy: 10.9, gap: 5.6 },
  fail: { body: CIRCLE, eyes: 'cross', cx: 13.1, cy: 10.9, gap: 5.6 },
  // 自定义条件：软方块，后面跟着条件的字。
  custom: {
    body: 'M9.2 3h5.6A6.2 6.2 0 0 1 21 9.2v5.6a6.2 6.2 0 0 1-6.2 6.2H9.2A6.2 6.2 0 0 1 3 14.8V9.2A6.2 6.2 0 0 1 9.2 3z',
    eyes: 'dots',
    cx: 13.3,
    cy: 10.9,
    gap: 5.4,
  },
  // 记忆：一朵圆鼓鼓的小云，右边一个大鼓包、左边一个小鼓包，底边平。眼睛落在大鼓包下面、云肚子偏右，
  // 比别的几张低一些。
  memory: {
    body: 'M7.2 20.4h10.2a4.3 4.3 0 0 0 1.1-8.5a5.6 5.6 0 0 0-10.8-1.6a5.1 5.1 0 0 0-.5 10.1z',
    eyes: 'dots',
    cx: 13.6,
    cy: 14.2,
    gap: 5.6,
  },
  // 执行者：圆角方脑袋，两侧小耳朵，头顶一根天线顶着圆球（几块各画一段，合在一个形里）。眼睛在脑袋正中往右上偏。
  executor: {
    body:
      'M7.6 8.2h8.8a4.4 4.4 0 0 1 4.4 4.4v4a4.4 4.4 0 0 1-4.4 4.4H7.6a4.4 4.4 0 0 1-4.4-4.4v-4a4.4 4.4 0 0 1 4.4-4.4z' +
      'M2.2 12.4h1.6v4.4H2.2a1 1 0 0 1-1-1v-2.4a1 1 0 0 1 1-1z' +
      'M20.2 12.4h1.6a1 1 0 0 1 1 1v2.4a1 1 0 0 1-1 1h-1.6z' +
      'M11.1 4.6h1.8v4h-1.8z' +
      'M12 1.4a2.1 2.1 0 1 1 0 4.2a2.1 2.1 0 1 1 0-4.2z',
    eyes: 'dots',
    cx: 13,
    cy: 13.6,
    gap: 5.4,
  },
}

const r = (value: number): number => Math.round(value * 100) / 100

/** 竖胶囊眼：宽 2.6、高 5.6。 */
function dots(face: FaceShape): React.JSX.Element[] {
  return [face.cx - face.gap / 2, face.cx + face.gap / 2].map((x) => (
    <rect key={x} x={r(x - 1.3)} y={r(face.cy - 2.8)} width={2.6} height={5.6} rx={1.3} />
  ))
}

/** ^^：两道小尖。 */
function happy(face: FaceShape, s = 1.3): string {
  const one = (x: number): string =>
    `M${r(x - s)} ${r(face.cy + s * 0.6)}l${s} ${r(-s * 1.15)} ${s} ${r(s * 1.15)}`
  return one(face.cx - face.gap / 2) + one(face.cx + face.gap / 2)
}

/** × ×。 */
function cross(face: FaceShape, s = 1.1): string {
  const one = (x: number): string =>
    `M${r(x - s)} ${r(face.cy - s)}l${2 * s} ${2 * s}M${r(x + s)} ${r(face.cy - s)}l${-2 * s} ${2 * s}`
  return one(face.cx - face.gap / 2) + one(face.cx + face.gap / 2)
}

/**
 * 只有眼睛（24 见方里、和 {@link LineFace} 同一处），给自己画身子的地方用（图例里箭头变成小脸时，身子是形变出来的）。
 * 竖眼、^^、× × 的样子和颜色同 LineFace。
 */
export function FaceEyes(props: { kind: LineFaceKind }): React.JSX.Element {
  const face = FACES[props.kind]
  if (face.eyes === 'dots') return <g className={css.eyes}>{dots(face)}</g>
  return (
    <path
      className={cx(css.eyes, css.stroke)}
      d={face.eyes === 'happy' ? happy(face) : cross(face)}
    />
  )
}

/**
 * 一块和线同色的实心小形，里面只有一张脸。颜色取 `currentColor`；底下一圈 `--wl-face-gap`（缺省画布色）
 * 把穿过它的线断开、和贴着的牌子分开。悬停（指针在它或挂它的那块上，或 `hot`）时放大一点、眼睛动一下：
 * 竖眼眨眼、^^ 跳一下、× × 晃一下；选中时也放大，竖眼笑成 ^^。
 */
export function LineFace(props: {
  kind: LineFaceKind
  size?: number
  selected?: boolean | undefined
  /** 不靠指针也当作悬停（比如这条线被悬停、它的短卡开着）。 */
  hot?: boolean | undefined
  className?: string | undefined
}): React.JSX.Element {
  const face = FACES[props.kind]
  const size = props.size ?? 20
  return (
    <svg
      className={cx(css.face, props.className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-eyes={face.eyes}
      data-selected={props.selected === true || undefined}
      data-hot={props.hot === true || undefined}
    >
      <g className={css.figure}>
        <path className={css.gap} d={face.body} />
        <path className={css.body} d={face.body} />
        {face.eyes === 'dots' ? (
          <>
            <g className={css.eyes}>{dots(face)}</g>
            <path className={cx(css.stroke, css.smile)} d={happy(face)} />
          </>
        ) : (
          <path
            className={cx(css.eyes, css.stroke)}
            d={face.eyes === 'happy' ? happy(face) : cross(face)}
          />
        )}
      </g>
    </svg>
  )
}
