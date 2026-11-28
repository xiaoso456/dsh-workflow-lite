/**
 * dsh-workflow-lite — 展示模式里线的画法：直角折线（拐角圆一下）、量长度、对半分和两头加长（断开的线悬停时从两头长出来）、
 * 悬停虚线的曲线。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showPaths
 */

import { SHOW_GEO } from './showGeo.ts'

export type Pt = [number, number]

const r1 = (n: number): string => String(Math.round(n * 10) / 10)

/** 直角折线，拐角处画成圆角（半径不超过两边各一半）。 */
export function orthPath(points: readonly Pt[], radius: number = SHOW_GEO.radius): string {
  const pts = points.filter(
    (p, i) => i === 0 || p[0] !== (points[i - 1] as Pt)[0] || p[1] !== (points[i - 1] as Pt)[1],
  )
  if (pts.length === 0) return ''
  let d = `M${r1((pts[0] as Pt)[0])},${r1((pts[0] as Pt)[1])}`
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [px, py] = pts[i - 1] as Pt
    const [x, y] = pts[i] as Pt
    const [nx, ny] = pts[i + 1] as Pt
    const inLen = Math.hypot(x - px, y - py)
    const outLen = Math.hypot(nx - x, ny - y)
    const r = Math.min(radius, inLen / 2, outLen / 2)
    const ax = x - (Math.sign(x - px) * r || 0)
    const ay = y - (Math.sign(y - py) * r || 0)
    const bx = x + (Math.sign(nx - x) * r || 0)
    const by = y + (Math.sign(ny - y) * r || 0)
    d += ` L${r1(ax)},${r1(ay)} Q${r1(x)},${r1(y)} ${r1(bx)},${r1(by)}`
  }
  const last = pts[pts.length - 1] as Pt
  d += ` L${r1(last[0])},${r1(last[1])}`
  return d
}

/**
 * 同 {@link orthPath}，起头顺着第一段往回多画 `lead`（藏在出发的卡片底下），拐角照原折线算。
 * 用 GPU 画的时候，描边起头那一小截（约 7 个设备像素）上下沿不做抗锯齿，比后面的线实、粗；起头藏进卡片里就看不到了。
 */
export function leadPath(points: readonly Pt[], lead: number): string {
  const d = orthPath(points)
  if (lead === 0 || points.length < 2) return d
  const [x, y] = stretch(points, lead, 0)[0] as Pt
  return `M${r1(x)},${r1(y)} L${d.slice(1)}`
}

/** 折线多长（不算圆角）。 */
export function polyLength(points: readonly Pt[]): number {
  let sum = 0
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1] as Pt
    const [bx, by] = points[i] as Pt
    sum += Math.hypot(bx - ax, by - ay)
  }
  return sum
}

/** 从正中把折线分成两半：前一半从起点走到正中，后一半从终点倒着走到正中。 */
export function halves(points: readonly Pt[]): [Pt[], Pt[]] {
  const half = polyLength(points) / 2
  let walked = 0
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1] as Pt
    const [bx, by] = points[i] as Pt
    const len = Math.hypot(bx - ax, by - ay)
    if (len > 0 && walked + len >= half) {
      const f = (half - walked) / len
      const mid: Pt = [ax + (bx - ax) * f, ay + (by - ay) * f]
      return [
        [...points.slice(0, i), mid],
        [...points.slice(i).reverse(), mid],
      ]
    }
    walked += len
  }
  return [[...points], [points[points.length - 1] as Pt]]
}

/** 折线两头顺着头尾那一段各往外加长 `before`、`after`。 */
export function stretch(points: readonly Pt[], before: number, after: number): Pt[] {
  const out = [...points]
  const push = (at: Pt, toward: Pt, by: number): Pt => {
    const len = Math.hypot(at[0] - toward[0], at[1] - toward[1])
    if (len === 0 || by === 0) return at
    return [at[0] + ((at[0] - toward[0]) / len) * by, at[1] + ((at[1] - toward[1]) / len) * by]
  }
  if (out.length >= 2) {
    out[0] = push(out[0] as Pt, out[1] as Pt, before)
    out[out.length - 1] = push(out.at(-1) as Pt, out.at(-2) as Pt, after)
  }
  return out
}

/** 两点之间横着出、横着进的一段三次曲线（悬停虚线用）；给了 `bulge` 就两头都往同一边鼓出去。 */
export function curve(a: Pt, b: Pt, bulge?: number): string {
  if (bulge !== undefined) {
    return `M${r1(a[0])},${r1(a[1])} C${r1(a[0] + bulge)},${r1(a[1])} ${r1(b[0] + bulge)},${r1(b[1])} ${r1(b[0])},${r1(b[1])}`
  }
  const mid = (a[0] + b[0]) / 2
  return `M${r1(a[0])},${r1(a[1])} C${r1(mid)},${r1(a[1])} ${r1(mid)},${r1(b[1])} ${r1(b[0])},${r1(b[1])}`
}
