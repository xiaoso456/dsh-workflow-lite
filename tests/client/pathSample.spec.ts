/**
 * `src/client/model/pathSample.ts`：不碰 DOM 地沿路径等距取点（光带每次线变了都要重新取）。
 */

import { describe, expect, it } from 'vitest'
import { flattenPath, measurePath, sampleOrientedPath } from '../../src/client/model/pathSample.ts'
import { flowPath } from '../../src/client/model/route.ts'

describe('pathSample', () => {
  it('flattenPath 展开直线、贝塞尔与闭合路径，忽略非法或相对命令', () => {
    expect(flattenPath('M 0 0 L 10 0 L 10 0 V 5 H -2')).toEqual([
      [0, 0],
      [10, 0],
      [10, 5],
      [-2, 5],
    ])
    const curve = flattenPath('M0,0 C50,0 50,100 100,100') ?? []
    expect(curve[0]).toEqual([0, 0])
    expect(curve.at(-1)).toEqual([100, 100])
    expect(curve.length).toBeGreaterThan(10)

    expect(flattenPath('M 0 0 L 4 0 L 4 3 Z')?.at(-1)).toEqual([0, 0])
    expect(flattenPath('M 0 0 l 10 0')).toBeNull()
    expect(flattenPath('M 0 0 A 5 5 0 0 1 10 0')).toBeNull()
    expect(flattenPath('M 0 0 L 10')).toBeNull()
  })

  it('measurePath 按弧长等距采样（折线、圆角与流程贝塞尔），空或零长度返回 null', () => {
    const poly = measurePath('M 0 0 L 30 0 L 30 40')
    expect(poly?.length).toBe(70)
    const polyPts = poly?.sample(8) ?? []
    expect(polyPts[0]).toEqual({ x: 0, y: 0, at: 0 })
    expect(polyPts[4]?.x).toBeCloseTo(30)
    expect(polyPts[4]?.y).toBeCloseTo(10)
    expect(polyPts.at(-1)).toEqual({ x: 30, y: 40, at: 70 })

    const rounded = measurePath('M 0 0 L 88 0 Q 100 0 100 12 L 100 100')
    expect(rounded?.length).toBeCloseTo(176 + 19.479, 0)

    const [d] = flowPath(0, 0, 300, 120)
    const bezierPts = measurePath(d)?.sample(20) ?? []
    const gaps = bezierPts.slice(1).map((p, i) => {
      const prev = bezierPts[i] as { x: number; y: number }
      return Math.hypot(p.x - prev.x, p.y - prev.y)
    })
    const mean = gaps.reduce((sum, g) => sum + g, 0) / gaps.length
    for (const gap of gaps) expect(Math.abs(gap - mean)).toBeLessThan(mean * 0.05)

    expect(measurePath('')).toBeNull()
    expect(measurePath('M 5 5 L 5 5')).toBeNull()
    expect(measurePath('M 0 0 a 1 1 0 0 1 2 0')).toBeNull()
  })

  it('sampleOrientedPath 对齐行进方向并在绕行 180° 时角度连续变化', () => {
    const corner = measurePath('M 0 0 H 88 Q 100 0 100 12 V 100')
    if (corner === null) throw new Error('圆角折线路径应有效')
    const samples = sampleOrientedPath(corner, 24)
    expect(samples[0]).toMatchObject({ x: 0, y: 0, angle: 0 })
    expect(samples.at(-1)).toMatchObject({ x: 100, y: 100, angle: Math.PI / 2 })
    expect(samples.some(({ angle }) => angle > 0 && angle < Math.PI / 2)).toBe(true)

    const loop = measurePath('M 100 10 C 70 20 30 20 0 10')
    if (loop === null) throw new Error('向左曲线路径应有效')
    const angles = sampleOrientedPath(loop, 20).map(({ angle }) => angle)
    expect(angles[0]).toBeLessThan(Math.PI)
    expect(angles.at(-1)).toBeGreaterThan(Math.PI)
    for (const [i, angle] of angles.entries()) {
      expect(Math.abs(angle - (angles[i - 1] ?? angle))).toBeLessThan(Math.PI / 4)
    }
  })
})
