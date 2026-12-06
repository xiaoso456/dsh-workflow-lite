/**
 * `src/client/model/nudge.ts`：不同颜色的直角线不叠在同一条道上；走廊上的牌子错开摆。
 */

import { describe, expect, it } from 'vitest'
import { nudge, placeChips, type Track } from '../../src/client/model/nudge.ts'
import type { Rect } from '../../src/client/model/route.ts'

/** 一条走廊线：从 (sx, sy) 出去，经过 y = lane 的走廊，回到 (tx, ty)。 */
function corridor(id: string, group: string, lane: number): Track {
  return {
    id,
    group,
    points: [
      [600, 50],
      [640, 50],
      [640, lane],
      [40, lane],
      [40, 50],
      [80, 50],
    ],
  }
}

describe('nudge', () => {
  it('不同颜色分到相邻道并保持头尾与直角；同色照旧合并', () => {
    expect(nudge([corridor('a', 'red', 200), corridor('b', 'red', 200)], []).size).toBe(0)

    const moved = nudge([corridor('fail', 'red', 200), corridor('pass', 'green', 200)], [])
    const fail = moved.get('fail') ?? corridor('fail', 'red', 200).points
    const pass = moved.get('pass') ?? corridor('pass', 'green', 200).points
    expect(Math.abs((fail[2] as number[])[1] - (pass[2] as number[])[1])).toBeGreaterThanOrEqual(6)
    expect((fail[3] as number[])[0]).not.toBe((pass[3] as number[])[0])
    for (const line of [fail, pass]) {
      expect(line[0]).toEqual([600, 50])
      expect(line.at(-1)).toEqual([80, 50])
      for (let i = 1; i < line.length; i += 1) {
        const [ax, ay] = line[i - 1] as [number, number]
        const [bx, by] = line[i] as [number, number]
        expect(ax === bx || ay === by).toBe(true)
      }
    }
  })

  it('挨得不到一个道距的异色也分开，窄空当中道距压缩不穿卡', () => {
    const nearMoved = nudge(
      [corridor('a', 'pink', 200), corridor('b', 'cyan', 203), corridor('c', 'cyan', 200)],
      [],
    )
    const lane = (id: string, fallback: number): number =>
      ((nearMoved.get(id)?.[2] as number[] | undefined) ?? [0, fallback])[1] as number
    expect(lane('b', 203)).toBe(lane('c', 200))
    expect(Math.abs(lane('a', 200) - lane('b', 203))).toBeGreaterThanOrEqual(6)

    const boxes: Rect[] = [
      { x: 100, y: 180, w: 300, h: 12 },
      { x: 100, y: 208, w: 300, h: 40 },
    ]
    const tight = [
      corridor('a', 'pink', 200),
      corridor('b', 'cyan', 200),
      corridor('c', 'blue', 200),
    ]
    const tightMoved = nudge(tight, boxes)
    const lanes = tight.map(
      (track) => ((tightMoved.get(track.id) ?? track.points)[2] as [number, number])[1],
    )
    expect(new Set(lanes).size).toBe(3)
    for (const y of lanes) {
      expect(y).toBeGreaterThan(192)
      expect(y).toBeLessThan(208)
    }
  })

  it('接在连接点上的不可移动段留原处，另一组让开', () => {
    const trunk: Track = {
      id: 'write',
      group: 'yellow',
      points: [
        [100, 0],
        [100, 80],
        [140, 80],
      ],
    }
    const read: Track = {
      id: 'read',
      group: 'cyan',
      points: [
        [300, 10],
        [320, 10],
        [320, -20],
        [100, -20],
        [100, 60],
        [60, 60],
      ],
    }
    const moved = nudge([trunk, read], [])
    expect(moved.has('write')).toBe(false)
    const line = moved.get('read') ?? []
    expect((line[3] as number[])[0]).not.toBe(100)
    expect((line[4] as number[])[0]).toBe((line[3] as number[])[0])
  })
})

describe('nudge：总线干线与牌子', () => {
  const bus = (id: string, card: string, access: string, cx: number, sx: number): Track => ({
    id,
    group: `bus:${card}:${access}`,
    family: `bus:${card}`,
    points: [
      [cx, 100],
      [cx, 200],
      [sx, 200],
      [sx, 300],
    ],
  })
  const laneOf = (moved: Map<string, [number, number][]>, track: Track): number =>
    ((moved.get(track.id) ?? track.points)[1] as [number, number])[1]

  it('同卡成束挨近、卡间留宽，次序按最少交叉排', () => {
    const tracks = [
      bus('a-read', 'a', 'read', 40, 900),
      bus('a-update', 'a', 'update', 60, 880),
      bus('b-read', 'b', 'read', 300, 860),
      bus('b-update', 'b', 'update', 320, 840),
    ]
    const moved = nudge(tracks, [])
    const lanes = tracks.map((track) => laneOf(moved, track))
    const gap = (x: number, y: number): number =>
      Math.abs((lanes[x] as number) - (lanes[y] as number))
    const within = Math.max(gap(0, 1), gap(2, 3))
    const between = Math.min(gap(0, 2), gap(0, 3), gap(1, 2), gap(1, 3))
    expect(within).toBeGreaterThan(0)
    expect(between).toBeGreaterThan(within)

    const a = bus('a', 'a', 'read', 40, 900)
    const b = bus('b', 'b', 'read', 500, 1000)
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const m = nudge(order, [])
      expect(laneOf(m, b)).toBeLessThan(laneOf(m, a))
    }
  })

  it('同走廊牌子沿走廊错开，不同走廊各自留原地', () => {
    const crowded = placeChips([
      { id: 'a', y: 200, from: 40, to: 640, prefer: 220, width: 70 },
      { id: 'b', y: 207, from: 40, to: 640, prefer: 220, width: 70 },
    ])
    expect(crowded.get('a')).toBe(220)
    expect(Math.abs((crowded.get('b') ?? 0) - 220)).toBeGreaterThanOrEqual(70)

    const separate = placeChips([
      { id: 'a', y: 200, from: 40, to: 640, prefer: 220, width: 70 },
      { id: 'b', y: 400, from: 40, to: 640, prefer: 220, width: 70 },
    ])
    expect(separate.get('b')).toBe(220)
  })
})
