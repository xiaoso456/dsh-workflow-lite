import { describe, expect, it } from 'vitest'
import type { T } from '../../src/client/i18n.ts'
import { diffCounts, diffLines, foldDiff, splitLines } from '../../src/client/model/lineDiff.ts'
import {
  dotIndex,
  filterHistoryIndices,
  historyLine,
  roundMarks,
} from '../../src/client/model/outputHistory.ts'
import { searchWords } from '../../src/client/model/search.ts'
import type { RunVersion } from '../../src/shared/wire/run.ts'

const t = ((key: string): string => key) as T

const version = (v: number, extra: Partial<RunVersion> = {}): RunVersion => ({
  v,
  step: 'fix',
  round: v,
  phase: 'done',
  at: 0,
  size: v * 10,
  mtime: v * 1000,
  ...extra,
})

describe('outputHistory（点位与轮次标记）', () => {
  it('historyLine 与 dotIndex：无版本、末版即最新、改过/缺失补点与 verdict 色调', () => {
    expect(historyLine(null, { exists: true, size: 1, mtime: 1 }).dots).toEqual([])
    expect(historyLine({ versions: [], dropped: 0 }, undefined).dots).toEqual([])

    const liveSame = historyLine(
      { versions: [version(1), version(2)], dropped: 0 },
      { exists: true, size: 20, mtime: 2000 },
    )
    expect(liveSame.dots.map((d) => [d.key, d.v])).toEqual([
      ['v1', 1],
      ['v2', null],
    ])
    expect(dotIndex(liveSame, 1)).toBe(0)
    expect(dotIndex(liveSame, null)).toBe(1)
    expect(dotIndex(liveSame, 2)).toBe(1)
    expect(dotIndex(liveSame, 7)).toBe(1)

    const changed = historyLine(
      { versions: [version(1)], dropped: 2 },
      { exists: true, size: 99, mtime: 5000 },
    )
    expect(changed.dots.map((d) => [d.v, d.version?.v ?? null])).toEqual([
      [1, 1],
      [null, null],
    ])
    expect(changed.dropped).toBe(2)

    const missingLive = historyLine(
      {
        versions: [
          version(1, { verdicts: [{ step: 'review', value: 'fail', again: true }] }),
          version(2, { verdicts: [{ step: 'review', value: 'pass', again: false }] }),
          version(3),
        ],
        dropped: 0,
      },
      { exists: false, size: 0, mtime: 0 },
    )
    expect(missingLive.dots.map((d) => [d.v, d.tone])).toEqual([
      [1, 'again'],
      [2, 'pass'],
      [3, null],
    ])
    expect(dotIndex(missingLive, null)).toBe(2)
    expect(
      historyLine({ versions: [version(1)], dropped: 0 }, undefined).dots.map((d) => d.v),
    ).toEqual([1])

    const tones = historyLine(
      {
        versions: [
          version(1, { verdicts: [{ step: 'review', value: 'fail', again: true }] }),
          version(2, { verdicts: [{ step: 'review', value: 'pass', again: false }] }),
          version(3),
        ],
        dropped: 0,
      },
      { exists: true, size: 99, mtime: 9000 },
    )
    expect(tones.dots.map((d) => d.tone)).toEqual(['again', 'pass', null, null])
  })

  it('roundMarks：每轮首版写轮次、before 写初始、末版即现行文件时不重复标轮次，缺现行文件标末轮', () => {
    const multi = historyLine(
      {
        versions: [
          version(1, { round: 1, phase: 'before' }),
          version(2, { round: 1 }),
          version(3, { round: 1, step: 'review' }),
          version(4, { round: 2 }),
          version(5, { round: 2, step: 'review' }),
        ],
        dropped: 0,
      },
      { exists: true, size: 0, mtime: 0 },
    )
    expect(roundMarks(t, multi)).toEqual([
      'history.markStart',
      'history.markRound',
      null,
      'history.markRound',
      null,
      'history.live',
    ])

    const sameLive = historyLine(
      { versions: [version(1, { round: 1 }), version(2, { round: 2 })], dropped: 0 },
      { exists: true, size: 20, mtime: 2000 },
    )
    expect(roundMarks(t, sameLive)).toEqual(['history.markRound', 'history.live'])

    const noLive = historyLine(
      { versions: [version(1, { round: 1 }), version(2, { round: 2 })], dropped: 0 },
      { exists: false, size: 0, mtime: 0 },
    )
    expect(roundMarks(t, noLive)).toEqual(['history.markRound', 'history.markRound'])
  })
})

describe('lineDiff & foldDiff', () => {
  it('splitLines、最小编辑 diffLines、空/相等边界', () => {
    expect(splitLines('a\r\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('')).toEqual([])

    expect(
      diffLines('a\nb\nc\n', 'a\nB\nc\n').map((l) => [l.kind, l.text, l.a ?? null, l.b ?? null]),
    ).toEqual([
      ['same', 'a', 1, 1],
      ['del', 'b', 2, null],
      ['add', 'B', null, 2],
      ['same', 'c', 3, 3],
    ])

    const mid = diffLines('x\na\nb\nc\ny', 'x\na\nnew\nc\ny\nz')
    expect(diffCounts(mid)).toEqual({ add: 2, del: 1 })
    expect(mid.filter((l) => l.kind === 'same').map((l) => l.text)).toEqual(['x', 'a', 'c', 'y'])
    expect(diffLines('', 'a\nb').map((l) => l.kind)).toEqual(['add', 'add'])
    expect(diffLines('a\nb', '').map((l) => l.kind)).toEqual(['del', 'del'])
    expect(diffCounts(diffLines('a\nb', 'a\nb'))).toEqual({ add: 0, del: 0 })
  })

  it('3000 行大差异走快速全删全加不卡住', () => {
    const before = Array.from({ length: 3000 }, (_, n) => `a${n}`).join('\n')
    const after = Array.from({ length: 3000 }, (_, n) => `b${n}`).join('\n')
    expect(diffCounts(diffLines(before, after))).toEqual({ add: 3000, del: 3000 })
  })

  it('foldDiff：前后各留 3 行上下文，中间与无改动段折叠', () => {
    const lines = (spec: string) =>
      [...spec].map((kind, index) => ({
        kind: kind === '+' ? ('add' as const) : kind === '-' ? ('del' as const) : ('same' as const),
        text: String(index),
      }))
    const chunks = foldDiff(lines('..........+..........-..........'))
    expect(chunks.map((c) => [c.kind, c.lines.length])).toEqual([
      ['fold', 7],
      ['lines', 7],
      ['fold', 4],
      ['lines', 7],
      ['fold', 7],
    ])
    expect(chunks[2]?.kind === 'fold' && chunks[2].at).toBe(14)
    expect(foldDiff(lines('...+...')).map((c) => c.kind)).toEqual(['lines'])
    expect(foldDiff(lines('.....')).map((c) => c.kind)).toEqual(['fold'])
  })

  it('filterHistoryIndices：按轮次、步骤、时间、判定多词过滤并保持倒序', () => {
    const order = [4, 3, 2, 1, 0]
    const labels = [
      '第 1 轮 · 独立评估后',
      '第 2 轮 · 独立评估后',
      '第 10 轮 · 复测后',
      '第 17 轮 · 独立评估后',
      '最新',
    ]
    const times = ['11-30 00:29', '11-30 00:46', '11-30 02:57', '11-30 09:26', '']
    const tones = ['打回', '通过', '打回', '打回', '']
    const parts = (index: number) => [labels[index], times[index], tones[index]]

    expect(filterHistoryIndices(order, searchWords(''), parts)).toEqual(order)
    expect(filterHistoryIndices(order, searchWords('17'), parts)).toEqual([3])
    expect(filterHistoryIndices(order, searchWords('独立评估 打回'), parts)).toEqual([3, 0])
    expect(filterHistoryIndices(order, searchWords('02:57'), parts)).toEqual([2])
    expect(filterHistoryIndices(order, searchWords('最新'), parts)).toEqual([4])
    expect(filterHistoryIndices(order, searchWords('不存在'), parts)).toEqual([])
  })
})
