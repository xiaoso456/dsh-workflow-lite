import { describe, expect, it } from 'vitest'
import {
  appendWindow,
  extendWindow,
  filterProblem,
  lineLevel,
  prependWindow,
  windowOf,
} from '../../src/client/model/logLines.ts'
import type { RunLine, RunLinesResponse } from '../../src/shared/wire/run.ts'

const line = (at: number, text = `line ${at}`, extra: Partial<RunLine> = {}): RunLine => ({
  at,
  text,
  ...extra,
})

const response = (patch: Partial<RunLinesResponse>): RunLinesResponse => ({
  path: '/x/a.log',
  display: 'a.log',
  exists: true,
  size: 1000,
  mtime: 1,
  kind: 'lines',
  lines: [],
  start: 0,
  end: 0,
  tag: 't',
  trail: 0,
  matched: 0,
  more: false,
  ...patch,
})

describe('窗口拼接', () => {
  const first = windowOf(
    response({ lines: [line(10), line(20)], start: 10, end: 30, more: true, matched: 2 }),
    'tail',
  )

  it('续读接上（含超限裁剪与过滤 skip 累加），重写清空标新、断开按新段起', () => {
    const next = appendWindow(
      first,
      response({ lines: [line(30), line(40)], start: 30, end: 50, appended: true, matched: 2 }),
      3,
    )
    expect(next.lines.map((entry) => entry.at)).toEqual([20, 30, 40])
    expect(next.before).toBe(true)
    expect([...(next.fresh ?? [])]).toEqual([30, 40])
    expect(next.matched).toBe(4)

    const filtered = appendWindow(
      { ...first, trail: 3 },
      response({ lines: [line(60, 'x', { skip: 2 })], end: 70, appended: true, trail: 1 }),
      10,
    )
    expect(filtered.lines.at(-1)?.skip).toBe(5)
    const emptyTail = appendWindow(
      filtered,
      response({ lines: [], end: 90, appended: true, trail: 4 }),
      10,
    )
    expect(emptyTail.trail).toBe(5)
    expect(emptyTail.fresh).toBeNull()

    const reset = appendWindow(first, response({ lines: [line(0)], end: 5 }), 10)
    expect(reset.fresh).toBeNull()
    const gap = appendWindow(
      first,
      response({ lines: [line(900)], start: 900, end: 950, appended: true, gap: true }),
      10,
    )
    expect([...(gap.fresh ?? [])]).toEqual([900])
  })

  it('向上与向下翻页接上并裁剪越界行', () => {
    const up = prependWindow(
      first,
      response({ lines: [line(0), line(5)], start: 0, end: 10, more: false, trail: 2 }),
      3,
    )
    expect(up.lines.map((entry) => entry.at)).toEqual([0, 5, 10])
    expect(up.lines[2]?.skip).toBe(2)
    expect(up.before).toBe(false)
    expect(up.after).toBe(true)

    const head = windowOf(response({ lines: [line(0)], start: 0, end: 10, more: true }), 'head')
    expect(head.after).toBe(true)
    const down = extendWindow(
      head,
      response({ lines: [line(10)], start: 10, end: 20, more: false }),
      5,
    )
    expect(down.lines.map((entry) => entry.at)).toEqual([0, 10])
    expect(down.after).toBe(false)
  })
})

describe('级别与正则校验', () => {
  it('识别常见错误/警告前缀，忽略普通句子中的词', () => {
    expect(lineLevel('2026 ERROR worker failed')).toBe('error')
    expect(lineLevel('[Fatal] out of memory')).toBe('error')
    expect(lineLevel('ts=1 level=error msg=x')).toBe('error')
    expect(lineLevel('✗ 3 tests failed')).toBe('error')
    expect(lineLevel('WARN slow query')).toBe('warn')
    expect(lineLevel('warning: deprecated')).toBe('warn')
    expect(lineLevel('no error found, 0 errors')).toBeNull()
    expect(lineLevel('INFO ok')).toBeNull()
  })

  it('仅在开启正则时检查语法错误并返回原因', () => {
    expect(filterProblem({ pattern: '(', regex: true })).toBeTruthy()
    expect(filterProblem({ pattern: '(' })).toBeNull()
    expect(filterProblem({ pattern: 'a|b', regex: true })).toBeNull()
  })
})
