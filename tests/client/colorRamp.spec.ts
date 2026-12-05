import { describe, expect, it } from 'vitest'
import { hexToOklch, oklchRamp, oklchToHex } from '../../src/client/model/colorRamp.ts'

const ANCHORS = ['#74aaff', '#55d2dd', '#56d08e', '#f0b955', '#ff8e70', '#f58cbd']

describe('OKLCH 渐变断点', () => {
  it('Hex 与 OKLCH 互转无损，首尾及中间锚点精确落位', () => {
    for (const hex of ANCHORS) expect(oklchToHex(hexToOklch(hex))).toBe(hex)
    const ramp = oklchRamp(ANCHORS, 26)
    expect(ramp[0]).toEqual({ at: 0, color: ANCHORS[0] })
    expect(ramp.at(-1)).toEqual({ at: 1, color: ANCHORS.at(-1) })
    for (const [index, anchor] of ANCHORS.slice(1, 5).entries()) {
      expect(ramp[(index + 1) * 5]?.color).toBe(anchor)
    }
  })

  it('过渡过程彩度不塌陷且色相单调前进不折回', () => {
    const stops = oklchRamp(ANCHORS, 60).map((stop) => hexToOklch(stop.color))
    const floor = Math.min(...ANCHORS.map((hex) => hexToOklch(hex).C)) * 0.8
    for (const stop of stops) expect(stop.C).toBeGreaterThanOrEqual(floor)

    const hues = stops.map((stop) => stop.h)
    const steps = hues.slice(1).map((hue, index) => {
      let delta = hue - (hues[index] as number)
      while (delta > 180) delta -= 360
      while (delta < -180) delta += 360
      return delta
    })
    expect(steps.every((delta) => delta <= 1)).toBe(true)
  })
})
