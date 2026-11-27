/**
 * dsh-workflow-lite — 展示模式里线的画法：直角折线（拐角圆一下）、悬停虚线的曲线。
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

/** 两点之间横着出、横着进的一段三次曲线（悬停虚线用）；给了 `bulge` 就两头都往同一边鼓出去。 */
export function curve(a: Pt, b: Pt, bulge?: number): string {
  if (bulge !== undefined) {
    return `M${r1(a[0])},${r1(a[1])} C${r1(a[0] + bulge)},${r1(a[1])} ${r1(b[0] + bulge)},${r1(b[1])} ${r1(b[0])},${r1(b[1])}`
  }
  const mid = (a[0] + b[0]) / 2
  return `M${r1(a[0])},${r1(a[1])} C${r1(mid)},${r1(a[1])} ${r1(mid)},${r1(b[1])} ${r1(b[0])},${r1(b[1])}`
}
