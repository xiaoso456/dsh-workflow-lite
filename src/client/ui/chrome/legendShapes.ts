/**
 * dsh-workflow-lite — 缩放条图例里流程线样本的「头」：编辑画布是箭头，展示画布是线上的小脸（通过、未通过是圆球，
 * 自定义是软方块）。切换时箭头形变成小脸（路径的 `d` 过渡），所以几种形状写成同样的结构：
 * 一个起点、8 段三次曲线、闭合，第 i 段在各个形状里是同一圈上的同一段（右边上 → 右下角 → 底边 → 左下角 → 左边 →
 * 左上角 → 顶边 → 右上角）。箭头三角形用不上的段长度为 0。
 *
 * 坐标在 20 × 16 的样本框里：箭头在横线 y = 8 的右端，小脸以 (12, 8) 为中心、和 LineFace 在 16 像素时一样大。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/legendShapes
 */

type Pt = readonly [number, number]

const r = (n: number): number => Math.round(n * 100) / 100
const at = (p: Pt): string => `${r(p[0])} ${r(p[1])}`
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** 8 段闭合曲线：`points[i]` 是第 i 段的起点，`controls[i]` 是它的两个控制点。 */
function closed(points: readonly Pt[], controls: readonly (readonly [Pt, Pt])[]): string {
  const segs = points.map((_, i) => {
    const [c1, c2] = controls[i] as readonly [Pt, Pt]
    return `C${at(c1)} ${at(c2)} ${at(points[(i + 1) % points.length] as Pt)}`
  })
  return `M${at(points[0] as Pt)}${segs.join('')}Z`
}

/** 每段都是直线（控制点在三分之一、三分之二处）。 */
function straight(points: readonly Pt[]): string {
  return closed(
    points,
    points.map((p, i) => {
      const q = points[(i + 1) % points.length] as Pt
      return [lerp(p, q, 1 / 3), lerp(p, q, 2 / 3)] as const
    }),
  )
}

/** 四分之一圆弧的控制点离端点多远（半径的倍数）。 */
const QUARTER = 0.5523

/** 软方块：中心 (cx, cy)、边长 `side`、圆角 `rad`。 */
function softSquare(cx: number, cy: number, side: number, rad: number): string {
  const x0 = cx - side / 2
  const y0 = cy - side / 2
  const x1 = cx + side / 2
  const y1 = cy + side / 2
  const k = QUARTER * rad
  const points: Pt[] = [
    [x1, y0 + rad],
    [x1, y1 - rad],
    [x1 - rad, y1],
    [x0 + rad, y1],
    [x0, y1 - rad],
    [x0, y0 + rad],
    [x0 + rad, y0],
    [x1 - rad, y0],
  ]
  const line = (a: Pt, b: Pt): readonly [Pt, Pt] => [lerp(a, b, 1 / 3), lerp(a, b, 2 / 3)]
  const p = (i: number): Pt => points[i] as Pt
  return closed(points, [
    line(p(0), p(1)),
    [
      [x1, y1 - rad + k],
      [x1 - rad + k, y1],
    ],
    line(p(2), p(3)),
    [
      [x0 + rad - k, y1],
      [x0, y1 - rad + k],
    ],
    line(p(4), p(5)),
    [
      [x0, y0 + rad - k],
      [x0 + rad - k, y0],
    ],
    line(p(6), p(7)),
    [
      [x1 - rad + k, y0],
      [x1, y0 + rad - k],
    ],
  ])
}

/** 圆：8 个分段点取在和软方块各段端点同一方向上（形变时同一段对着同一段）。 */
function circle(cx: number, cy: number, radius: number, side: number, rad: number): string {
  const lean = Math.atan((side / 2 - rad) / (side / 2))
  const q = Math.PI / 2
  const angles = [
    -lean,
    lean,
    q - lean,
    q + lean,
    2 * q - lean,
    2 * q + lean,
    3 * q - lean,
    3 * q + lean,
  ]
  const point = (a: number): Pt => [cx + radius * Math.cos(a), cy + radius * Math.sin(a)]
  const points = angles.map(point)
  const controls = angles.map((a, i) => {
    const b =
      i === angles.length - 1 ? (angles[0] as number) + 2 * Math.PI : (angles[i + 1] as number)
    const k = (4 / 3) * Math.tan((b - a) / 4) * radius
    const p = point(a)
    const end = point(b)
    return [
      [p[0] - k * Math.sin(a), p[1] + k * Math.cos(a)],
      [end[0] + k * Math.sin(b), end[1] - k * Math.cos(b)],
    ] as const
  })
  return closed(points, controls)
}

/** 小脸：和 LineFace 在 16 像素时一样大（24 见方里半径 9 的圆、边长 18 圆角 6.2 的软方块，缩到 2/3）。 */
const FACE = { cx: 12, cy: 8, radius: 6, side: 12, rad: 4.13 } as const

/** 箭头：尖在 (19, 8)，底边在 x = 13。各段按软方块的顺序：尖占右边上、两个底角各占一个角，斜边各分两段。 */
const ARROW_HEAD = straight([
  [19, 8],
  [19, 8],
  [16, 9.6],
  [13, 11.2],
  [13, 11.2],
  [13, 4.8],
  [13, 4.8],
  [16, 6.4],
])

const ROUND = circle(FACE.cx, FACE.cy, FACE.radius, FACE.side, FACE.rad)

export type FlowSampleKind = 'always' | 'pass' | 'fail' | 'custom'

/** 编辑画布（箭头）、展示画布（小脸；「总是」在展示画布上还是箭头）各自的头。 */
export const FLOW_HEAD: Record<FlowSampleKind, { edit: string; show: string }> = {
  always: { edit: ARROW_HEAD, show: ARROW_HEAD },
  pass: { edit: ARROW_HEAD, show: ROUND },
  fail: { edit: ARROW_HEAD, show: ROUND },
  custom: { edit: ARROW_HEAD, show: softSquare(FACE.cx, FACE.cy, FACE.side, FACE.rad) },
}
