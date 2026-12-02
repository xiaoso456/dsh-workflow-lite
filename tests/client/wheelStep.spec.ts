import { describe, expect, it } from 'vitest'
import { WHEEL_NOTCH, wheelPixels, wheelStep } from '../../src/client/ui/kit/wheelStep.ts'

describe('wheelStep', () => {
  it('wheelPixels 换算行/页/像素；鼠标滚轮整格立即步进并清空累积', () => {
    expect(wheelPixels(3, 1)).toBe(120)
    expect(wheelPixels(1, 2)).toBe(400)
    expect(wheelPixels(-100, 0)).toBe(-100)
    expect(wheelStep(0, -100)).toEqual({ dir: 1, acc: 0 })
    expect(wheelStep(20, 120)).toEqual({ dir: -1, acc: 0 })
  })

  it('触控板细小位移攒满一格才步进，反向先抵消累积', () => {
    let acc = 0
    const dirs: number[] = []
    for (let i = 0; i < 12; i++) {
      const step = wheelStep(acc, 10)
      acc = step.acc
      dirs.push(step.dir)
    }
    expect(dirs.filter((dir) => dir !== 0)).toEqual([-1, -1])
    expect(Math.abs(acc)).toBeLessThan(WHEEL_NOTCH)

    const half = wheelStep(0, 30)
    expect(half.dir).toBe(0)
    expect(wheelStep(half.acc, -30)).toEqual({ dir: 0, acc: 0 })
  })
})
