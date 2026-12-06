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

describe('线短卡定位', () => {
  it('lineAnchor 优先取小字中心并区分横竖方向，无小字时取线中点', () => {
    expect(lineAnchor(line('M 0 100 L 200 100', null))).toMatchObject({
      x: 100,
      y: 100,
      horizontal: true,
      half: 0,
    })
    expect(lineAnchor(line('M 50 0 L 50 200', { x: 50, y: 90 }))).toMatchObject({
      x: 50,
      y: 90,
      horizontal: false,
      half: 0,
    })
  })

  it('按线走向放在线旁（下/上、右/左）并避让步骤卡片', () => {
    const below = placeLineCard({ x: 600, y: 300, horizontal: true, half: 20 }, WRAP, INSETS)
    expect(below.side).toBe('below')
    expect(below.top).toBeGreaterThan(311)

    expect(placeLineCard({ x: 600, y: 700, horizontal: true, half: 0 }, WRAP, INSETS).side).toBe(
      'above',
    )
    const right = placeLineCard({ x: 300, y: 300, horizontal: false, half: 50 }, WRAP, INSETS)
    expect(right.side).toBe('right')
    expect(right.left).toBeGreaterThanOrEqual(350)
    expect(placeLineCard({ x: 1150, y: 300, horizontal: false, half: 50 }, WRAP, INSETS).side).toBe(
      'left',
    )

    const avoided = placeLineCard({ x: 600, y: 400, horizontal: true, half: 20 }, WRAP, INSETS, {
      boxes: [{ x: 400, y: 430, w: 400, h: 200 }],
    })
    expect(avoided.side).toBe('above')
  })

  it('水平钳制在两侧浮层留白之内', () => {
    const place = placeLineCard({ x: 10, y: 300, horizontal: true, half: 0 }, WRAP, {
      left: 200,
      right: 300,
    })
    expect(place.left).toBeGreaterThanOrEqual(212)
    expect(place.left + 280).toBeLessThanOrEqual(WRAP.w - 300 - 12 + 1)
  })
})
