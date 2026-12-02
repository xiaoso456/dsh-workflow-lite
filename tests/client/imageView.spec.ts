import { describe, expect, it } from 'vitest'
import {
  boxOf,
  clampScale,
  clampView,
  FIT_MAX,
  FIT_PAD,
  fitScale,
  fitView,
  isPannable,
  panView,
  relayout,
  wheelFactor,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomView,
} from '../../src/client/model/imageView.ts'

const frame = { w: 1000, h: 800 }
const wide = { w: 2000, h: 1000 }
const origin = { x: 0, y: 0 }

describe('imageView 几何', () => {
  it('fitView / fitScale：适配留白、90° 旋转对调、FIT_MAX 封顶与零尺寸兜底', () => {
    const flat = fitView(frame, wide, 0)
    expect(flat.scale).toBeCloseTo((frame.w - FIT_PAD * 2) / 2000)
    expect(boxOf(wide, flat).w).toBeCloseTo(frame.w - FIT_PAD * 2)

    const tall = fitView(frame, wide, 90)
    expect(tall.scale).toBeCloseTo((frame.h - FIT_PAD * 2) / 2000)
    expect(boxOf(wide, tall).h).toBeCloseTo(frame.h - FIT_PAD * 2)
    expect(tall).toMatchObject({ x: 0, y: 0, rot: 90 })

    expect(fitScale(frame, { w: 300, h: 200 }, 0)).toBe(FIT_MAX)
    expect(fitScale({ w: 0, h: 0 }, wide, 0)).toBe(ZOOM_MIN)
    expect(fitScale(frame, { w: 0, h: 0 }, 0)).toBe(1)
  })

  it('clampView / panView / isPannable：边缘夹限、小图居中与 90° 外框边界', () => {
    const square = { w: 1000, h: 1000 }
    const stage = { w: 800, h: 600 }
    expect(clampView({ x: 500, y: -500, scale: 1, rot: 0 }, stage, square)).toEqual({
      x: 100,
      y: -200,
      scale: 1,
      rot: 0,
    })
    expect(clampView({ x: 500, y: -500, scale: 0.5, rot: 0 }, stage, square)).toEqual({
      x: 0,
      y: 0,
      scale: 0.5,
      rot: 0,
    })
    expect(
      clampView({ x: 300, y: 300, scale: 1, rot: 90 }, stage, { w: 1000, h: 400 }),
    ).toMatchObject({
      x: 0,
      y: 200,
    })

    const v = { x: 0, y: 0, scale: 1, rot: 0 }
    expect(isPannable(v, stage, { w: 1000, h: 400 })).toBe(true)
    expect(isPannable(v, stage, { w: 100, h: 100 })).toBe(false)
    expect(panView(v, 30, -10, stage, square)).toMatchObject({ x: 30, y: -10 })
    expect(panView(v, 5000, 0, stage, square)).toMatchObject({ x: 100 })
  })

  it('zoomView：锚点不动与缩放极值夹限', () => {
    const natural = { w: 5000, h: 5000 }
    const stage = { w: 800, h: 600 }
    const view = { x: 10, y: -20, scale: 1, rot: 0 }
    const anchor = { x: 100, y: 50 }
    const next = zoomView(view, 2, anchor, stage, natural)
    const point = { x: (anchor.x - view.x) / view.scale, y: (anchor.y - view.y) / view.scale }
    expect(next.scale).toBe(2)
    expect(next.x + next.scale * point.x).toBeCloseTo(anchor.x)
    expect(next.y + next.scale * point.y).toBeCloseTo(anchor.y)

    expect(zoomView(view, 1000, origin, frame, natural).scale).toBe(ZOOM_MAX)
    expect(zoomView(view, 0, origin, frame, natural).scale).toBe(ZOOM_MIN)
    expect(clampScale(3)).toBe(3)
  })

  it('wheelFactor 对称与封顶，relayout 区分适配与保留缩放', () => {
    expect(wheelFactor(0)).toBe(1)
    expect(wheelFactor(-100)).toBeGreaterThan(1)
    expect(wheelFactor(100)).toBeLessThan(1)
    expect(wheelFactor(-100) * wheelFactor(100)).toBeCloseTo(1)
    expect(wheelFactor(-100000)).toBe(wheelFactor(-240))

    const natural = { w: 1000, h: 1000 }
    expect(
      relayout({ x: 0, y: 0, scale: 0.5, rot: 0 }, { w: 400, h: 400 }, natural, true).scale,
    ).toBeCloseTo(fitScale({ w: 400, h: 400 }, natural, 0))
    expect(
      relayout({ x: 900, y: 0, scale: 1.5, rot: 0 }, { w: 800, h: 600 }, natural, false),
    ).toMatchObject({
      x: 350,
      scale: 1.5,
    })
  })
})
