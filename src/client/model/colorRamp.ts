/**
 * dsh-workflow-lite — 颜色渐变的断点：在 OKLCH 里沿色相环走弧线，而不是在 RGB 里走直线（纯计算）。
 *
 * RGB 里两个颜色之间走直线，中间会掉进发灰、发暗的一段（青 → 绿、琥珀 → 珊瑚）；
 * 色相沿色相环转、明度和彩度各自平滑过渡，中间就一直是饱和的颜色。
 * SVG 的渐变只会在 sRGB 里插值，所以这里预先算出一排密的断点交给它。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/colorRamp
 */

interface Oklch {
  /** 明度 0–1。 */
  L: number
  /** 彩度。 */
  C: number
  /** 色相（度）。 */
  h: number
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

/** `#rrggbb` → OKLCH。 */
export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = [1, 3, 5].map((at) =>
    toLinear(Number.parseInt(hex.slice(at, at + 2), 16) / 255),
  ) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    C: Math.hypot(a, c),
    h: (Math.atan2(c, a) * 180) / Math.PI,
  }
}

/** OKLCH → `#rrggbb`（超出 sRGB 的夹回去）。 */
export function oklchToHex(color: Oklch): string {
  const a = color.C * Math.cos((color.h * Math.PI) / 180)
  const b = color.C * Math.sin((color.h * Math.PI) / 180)
  const l = (color.L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (color.L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (color.L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, toGamma(c))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/**
 * 依次经过 `anchors`（`#rrggbb`）的渐变，取 `count` 个断点。相邻两个颜色之间的色相走较短的那一边，
 * 并接成连续的一条（不会在一圈的接缝处折回去）；每一段首尾缓入缓出，经过锚点时颜色不拐弯。
 */
export function oklchRamp(anchors: readonly string[], count = 28): { at: number; color: string }[] {
  const points = anchors.map(hexToOklch)
  for (let index = 1; index < points.length; index += 1) {
    const before = points[index - 1] as Oklch
    const point = points[index] as Oklch
    while (point.h - before.h > 180) point.h -= 360
    while (point.h - before.h < -180) point.h += 360
  }
  const spans = points.length - 1
  return Array.from({ length: count }, (_, step) => {
    const at = step / (count - 1)
    const position = at * spans
    const index = Math.min(spans - 1, Math.floor(position))
    const raw = position - index
    const t = raw * raw * (3 - 2 * raw)
    const from = points[index] as Oklch
    const to = points[index + 1] as Oklch
    const mix = (key: keyof Oklch): number => from[key] + (to[key] - from[key]) * t
    return { at, color: oklchToHex({ L: mix('L'), C: mix('C'), h: mix('h') }) }
  })
}
