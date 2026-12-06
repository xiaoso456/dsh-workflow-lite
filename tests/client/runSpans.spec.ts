/**
 * 「运行实例」页概览的「进程」、横轴刻度、「画布」页签小图、「时间线」。
 */

import { describe, expect, it } from 'vitest'
import { ganttSpan, runSpans, spanTicks } from '../../src/client/model/runSpans.ts'
import { runTimeline } from '../../src/client/model/runTimeline.ts'
import { MAP_CARD, runMap } from '../../src/client/ui/hub/runs/runMap.ts'
import type { RunLogEntry, RunState } from '../../src/shared/runState.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'
import type { FireRecord } from '../../src/shared/wire/trigger.ts'

const T0 = new Date(2026, 10, 16, 9, 30).getTime()
const MIN = 60_000
const at = (minutes: number): string => new Date(T0 + minutes * MIN).toISOString()

function state(status: RunState['status'], log: RunLogEntry[], updated = 0): RunState {
  return {
    version: 1,
    instance: 'i',
    workflow: 'w',
    plan: 'p',
    graph: 'g',
    mode: 'serial',
    status,
    updatedAt: at(updated),
    nodes: {},
    log,
  } as unknown as RunState
}

describe('进程与刻度', () => {
  it('按开始/等待/完成分段，还在跑的拉到现在，早于建档的时间往前延，空流水无段', () => {
    const empty = runSpans(state('running', []), T0, T0 + 5 * MIN)
    expect(empty.end).toBe(T0 + 5 * MIN)
    expect(empty.steps.size).toBe(0)

    const spans = runSpans(
      state('waiting', [
        { at: at(-10), event: 'start', node: 'pull', round: 1 },
        { at: at(2), node: 'pull', event: 'done', round: 1 },
        { at: at(2), node: 'ask', event: 'start', round: 1 },
        { at: at(5), node: 'ask', event: 'waiting', round: 1 },
      ]),
      T0,
      T0 + 30 * MIN,
    )
    expect(spans).toMatchObject({ start: T0 - 10 * MIN, end: T0 + 30 * MIN, live: true })
    expect(spans.steps.get('pull')).toEqual([
      { from: T0 - 10 * MIN, to: T0 + 2 * MIN, status: 'done', round: 1 },
    ])
    expect(spans.steps.get('ask')).toEqual([
      { from: T0 + 2 * MIN, to: T0 + 5 * MIN, status: 'running', round: 1 },
      { from: T0 + 5 * MIN, to: T0 + 30 * MIN, status: 'waiting', round: 1, open: true },
    ])
  })

  it('重跑拆段、跳过与坏时间戳收口在最后一次记录', () => {
    const spans = runSpans(
      state(
        'failed',
        [
          { at: at(1), node: 'test', event: 'start', round: 1 },
          { at: at(3), node: 'test', event: 'failed', round: 1 },
          { at: at(4), node: 'test', event: 'start', round: 2 },
          { at: at(8), node: 'test', event: 'failed', round: 2 },
          { at: at(8), node: 'pack', event: 'start' },
          { at: at(9), node: 'pack', event: 'skipped' },
          { at: at(9), node: 'notes', event: 'start' },
          { at: 'not a time', node: 'notes', event: 'done' },
          { at: at(10), event: 'failed' },
        ],
        6,
      ),
      T0,
      T0 + 99 * MIN,
    )
    expect(spans.live).toBe(false)
    expect(spans.end).toBe(T0 + 10 * MIN)
    expect(spans.steps.get('test')?.map((span) => [span.status, span.round])).toEqual([
      ['failed', 1],
      ['failed', 2],
    ])
    expect(spans.steps.get('pack')?.[0]?.status).toBe('stopped')
    expect(spans.steps.get('notes')?.[0]).toMatchObject({ to: T0 + 10 * MIN, status: 'stopped' })

    expect(spanTicks(T0, T0 + 12 * MIN).map((tick) => (tick - T0) / MIN)).toEqual([5, 10])
  })

  it('没标开始、直接标完成或失败的一步从前面最近一条记录算起', () => {
    const spans = runSpans(
      state('done', [
        { at: at(0), event: 'start' },
        { at: at(0), node: 'collect', event: 'start' },
        { at: at(1), node: 'collect', event: 'done' },
        { at: at(3), node: 'judge', event: 'done', round: 1 },
        { at: at(14), node: 'fix', event: 'failed' },
        { at: at(22), node: 'close', event: 'done' },
        { at: at(22), event: 'done' },
      ]),
      T0,
      T0 + 99 * MIN,
    )
    const of = (id: string) =>
      spans.steps
        .get(id)
        ?.map((span) => [(span.from - T0) / MIN, (span.to - T0) / MIN, span.status])
    expect(of('collect')).toEqual([[0, 1, 'done']])
    expect(of('judge')).toEqual([[1, 3, 'done']])
    expect(spans.steps.get('judge')?.[0]?.round).toBe(1)
    expect(of('fix')).toEqual([[3, 14, 'failed']])
    expect(of('close')).toEqual([[14, 22, 'done']])
  })

  it('横轴刻度选整分间隔', () => {
    const hour = spanTicks(T0 - 15 * MIN, T0 + 72 * MIN)
    expect(hour.length).toBeLessThanOrEqual(5)
    for (const tick of hour) expect(new Date(tick).getMinutes() % 15).toBe(0)
    expect(spanTicks(T0, T0)).toEqual([])
  })
})

describe('画布页签小图', () => {
  const step = (id: string, x: number, y: number) => ({
    id,
    type: 'wfNode',
    position: { x, y },
    data: { label: id.toUpperCase(), prompt: '' },
  })
  const doc = {
    nodes: [
      step('a', 0, 0),
      step('b', 400, 0),
      step('c', 800, 0),
      {
        id: 'f',
        type: 'wfResource',
        position: { x: 0, y: 300 },
        data: { kind: 'file', items: [] },
      },
    ],
    edges: [
      { id: 'ab', source: 'a', target: 'b' },
      { id: 'bc', source: 'b', target: 'c', data: { when: 'pass' } },
      { id: 'ba', source: 'b', target: 'a', data: { when: 'fail' } },
      { id: 'af', source: 'a', target: 'f' },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
  } as unknown as WorkflowDocument

  it('只画步骤和流程线、回环走走廊、走过的盖在上层', async () => {
    const map = await runMap(doc, new Set(['ab']))
    expect(map.cards.map((card) => card.id)).toEqual(['a', 'b', 'c'])
    for (const card of map.cards) {
      expect(card.x).toBeGreaterThanOrEqual(0)
      expect(card.x + MAP_CARD.w).toBeLessThanOrEqual(map.width)
      expect(card.y).toBeGreaterThanOrEqual(0)
      expect(card.y + MAP_CARD.h).toBeLessThanOrEqual(map.height)
    }
    expect(map.lines.map((line) => [line.id, line.when, line.taken])).toEqual([
      ['bc', 'pass', false],
      ['ba', 'fail', false],
      ['ab', undefined, true],
    ])
    const back = map.lines.find((line) => line.id === 'ba')
    expect(back?.path).toMatch(/ L /)
    expect(back?.mid.y).toBeGreaterThan(Math.max(...map.cards.map((card) => card.y + MAP_CARD.h)))
  })

  it('空图返回空卡片和空连线', async () => {
    const map = await runMap({ nodes: [], edges: [] } as unknown as WorkflowDocument, new Set())
    expect(map).toMatchObject({ cards: [], lines: [] })
  })
})

describe('runTimeline', () => {
  const fire = (id: string, minutes: number, joined?: true): FireRecord => ({
    id,
    workflow: 'w',
    node: 't',
    name: '每天',
    channel: 'schedule',
    at: T0 + minutes * MIN,
    outcome: 'sent',
    instance: 'i',
    ...(joined === undefined ? {} : { joined }),
  })

  it('流水与触发按时间倒序、跨天分组，坏时间戳跟着前一条', () => {
    const sameDay = runTimeline(
      [
        { at: at(0), event: 'start', node: 'a' },
        { at: at(5), event: 'done', node: 'a' },
        { at: at(9), event: 'start', node: 'a' },
      ] as RunLogEntry[],
      [fire('f1', 0), fire('f2', 9, true)],
    )
    expect(sameDay).toHaveLength(1)
    expect(sameDay[0]?.items.map((item) => item.key)).toEqual([
      'log-2',
      'fire-f2',
      'log-1',
      'log-0',
      'fire-f1',
    ])

    const crossDay = runTimeline(
      [
        { at: at(0), event: 'start', node: 'a' },
        { at: 'bad', event: 'note' },
        { at: at(24 * 60), event: 'done', node: 'a' },
      ] as RunLogEntry[],
      [],
    )
    expect(crossDay.map((day) => day.items.map((item) => item.key))).toEqual([
      ['log-2'],
      ['log-1', 'log-0'],
    ])
  })
})

describe('ganttSpan（甘特横轴下限）', () => {
  it('零跨度实例用 1 秒下限：1ms 的差不放大成满宽条', () => {
    // 恢复的历史任务：start/end 只差 1ms，每段也只差 1ms。
    expect(ganttSpan(1_000, 1_001)).toBe(1000)
    // 1ms 的段在 1 秒轴上 = 0.1%（不是 100%）。
    expect(((1 / ganttSpan(1_000, 1_001)) * 100).toFixed(3)).toBe('0.100')
  })

  it('真实跨度不受影响：140 分钟还是 140 分钟', () => {
    expect(ganttSpan(0, 140 * 60_000)).toBe(140 * 60_000)
  })
})

describe('runSpans 的 finishedOnly（恢复的历史快照）', () => {
  it('restored 实例的 running 段不拉到 now：横轴右端是状态文件里的 updatedAt', () => {
    const now = 1_000_000_000_000
    const state = {
      instance: 'x',
      workflow: 'x',
      plan: '',
      graph: '',
      mode: 'auto',
      createdAt: '',
      updatedAt: new Date(now - 3 * 3_600_000).toISOString(),
      status: 'running',
      nodes: {
        '1.0': {
          status: 'done',
          startedAt: new Date(now - 3 * 3_600_000).toISOString(),
          finishedAt: new Date(now - 2 * 3_600_000).toISOString(),
        },
        '2.1': { status: 'running', startedAt: new Date(now - 2 * 3_600_000).toISOString() },
      },
      log: [],
    } as unknown as Parameters<typeof runSpans>[0]
    const live = runSpans(state, now - 4 * 3_600_000, now)
    const frozen = runSpans(state, now - 4 * 3_600_000, now, { finishedOnly: true })
    // 活实例右端 = now（4 小时）；历史快照右端 = 最后状态时刻（2 小时），不拉到打开实例的时刻。
    expect(live.end).toBe(now)
    expect(frozen.end).toBeLessThan(live.end)
  })
})
