import { describe, expect, it } from 'vitest'
import { hexToOklch, oklchRamp, oklchToHex } from '../../src/client/model/colorRamp.ts'

const ANCHORS = ['#74aaff', '#55d2dd', '#56d08e', '#f0b955', '#ff8e70', '#f58cbd']

describe('OKLCH 渐变断点', () => {
  it('颜色和 OKLCH 来回换算不走样', () => {
    for (const hex of ANCHORS) expect(oklchToHex(hexToOklch(hex))).toBe(hex)
  })

  it('首尾就是第一个、最后一个颜色，锚点处颜色不变', () => {
    const ramp = oklchRamp(ANCHORS, 26)
    expect(ramp[0]?.color).toBe(ANCHORS[0])
    expect(ramp.at(-1)?.color).toBe(ANCHORS.at(-1))
    expect(ramp.map((stop) => stop.at)[0]).toBe(0)
    expect(ramp.at(-1)?.at).toBe(1)
    // 26 个断点 5 段：第 5、10、15、20 个正好落在中间四个锚点上
    for (const [index, anchor] of ANCHORS.slice(1, 5).entries()) {
      expect(ramp[(index + 1) * 5]?.color).toBe(anchor)
    }
  })

  it('过渡中间一直是饱和的：彩度不低于两头锚点里较低的那个的八成（RGB 直线会掉进灰里）', () => {
    const ramp = oklchRamp(ANCHORS, 60).map((stop) => hexToOklch(stop.color))
    const floor = Math.min(...ANCHORS.map((hex) => hexToOklch(hex).C)) * 0.8
    for (const stop of ramp) expect(stop.C).toBeGreaterThanOrEqual(floor)
  })

  it('色相沿一个方向走，不折回', () => {
    const hues = oklchRamp(ANCHORS, 60).map((stop) => hexToOklch(stop.color).h)
    // 蓝 → 粉：色相从 ~260 一路减到 ~350 − 360，跨过 ±180 的接缝时可能整体平移 360
    const steps = hues.slice(1).map((hue, index) => {
      let delta = hue - (hues[index] as number)
      while (delta > 180) delta -= 360
      while (delta < -180) delta += 360
      return delta
    })
    expect(steps.every((delta) => delta <= 1)).toBe(true)
  })
})
