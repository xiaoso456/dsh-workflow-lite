import { describe, expect, it } from 'vitest'
import { lineAnchor, placeLineCard } from '../../src/client/ui/show/ShowLineCard.tsx'

const WRAP = { w: 1200, h: 800 }
const INSETS = { left: 0, right: 0 }
const line = (path: string, chip: { x: number; y: number } | null) => ({
  path,
  chip,
  back: false,
  condition: undefined,
  label: undefined,
  orderOnly: false,
  note: undefined,
})

describe('线的短卡摆在线的锚点旁边', () => {
  it('锚点是小字的中心；没有小字取线的正中；横着走、竖着走分得清', () => {
    const flat = lineAnchor(line('M 0 100 L 200 100', null))
    expect(flat).toMatchObject({ x: 100, y: 100, horizontal: true, half: 0 })
    const tall = lineAnchor(line('M 50 0 L 50 200', { x: 50, y: 90 }))
    expect(tall).toMatchObject({ x: 50, y: 90, horizontal: false })
    expect(tall?.half).toBe(0)
  })

  it('横着走的线：卡片在下面、居中对齐锚点，不压住线', () => {
    const place = placeLineCard({ x: 600, y: 300, horizontal: true, half: 20 }, WRAP, INSETS)
    expect(place.side).toBe('below')
    expect(place.top).toBeGreaterThan(300 + 11)
    expect(place.left).toBeLessThan(600)
  })

  it('下面放不下摆上面', () => {
    const low = placeLineCard({ x: 600, y: 700, horizontal: true, half: 0 }, WRAP, INSETS)
    expect(low.side).toBe('above')
    expect(low.bottom).toBeGreaterThan(WRAP.h - 700)
  })

  it('竖着走的线：卡片在右边，让开小字；右边放不下摆左边', () => {
    const right = placeLineCard({ x: 300, y: 300, horizontal: false, half: 50 }, WRAP, INSETS)
    expect(right.side).toBe('right')
    expect(right.left).toBeGreaterThanOrEqual(300 + 50)
    const left = placeLineCard({ x: 1150, y: 300, horizontal: false, half: 50 }, WRAP, INSETS)
    expect(left.side).toBe('left')
  })

  it('四个方向里挑压住的卡片最少的：下面是步骤就摆上面', () => {
    const steps = [{ x: 400, y: 430, w: 400, h: 200 }]
    const place = placeLineCard({ x: 600, y: 400, horizontal: true, half: 20 }, WRAP, INSETS, {
      boxes: steps,
    })
    expect(place.side).toBe('above')
  })

  it('不出视图、让开两侧浮层', () => {
    const place = placeLineCard({ x: 10, y: 300, horizontal: true, half: 0 }, WRAP, {
      left: 200,
      right: 300,
    })
    expect(place.left).toBeGreaterThanOrEqual(212)
    expect(place.left + 280).toBeLessThanOrEqual(WRAP.w - 300 - 12 + 1)
  })
})
