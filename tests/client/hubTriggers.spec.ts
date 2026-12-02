/**
 * 工作流中心「触发」页与触发记录聚合：列表分组/排序/筛选、7 天活动与节律、滚动数字、节律点切换、时间线与 fireView 统计。
 */

import { describe, expect, it } from 'vitest'
import {
  countKinds,
  groupByDay,
  queuedFires,
  settledFires,
} from '../../src/client/model/fireView.ts'
import {
  matchesOutcome,
  plannedHours,
  rhythmSince,
  tallyActivity,
  upcomingAt,
} from '../../src/client/model/triggerActivity.ts'
import {
  arrangeTriggers,
  DEFAULT_LIST_VIEW,
  groupId,
  needsAction,
} from '../../src/client/model/triggerList.ts'
import {
  EMPTY_RHYTHM,
  type RhythmDot,
  reconcileRhythm,
  rhythmLeaving,
  settleRhythm,
} from '../../src/client/ui/hub/triggers/rhythmMotion.ts'
import { EMPTY_ROLL, reconcileRoll, settleRoll } from '../../src/client/ui/motion/rollState.ts'
import type { TriggerData, TriggerSource } from '../../src/shared/types.ts'
import type {
  FireRecord,
  TriggerActivitySlot,
  TriggerEntry,
  TriggerView,
} from '../../src/shared/wire/trigger.ts'

function entry(
  workflow: string,
  name: string,
  data: Partial<TriggerData>,
  view: Partial<TriggerView>,
): TriggerEntry {
  return {
    workflow,
    name,
    data: { source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } }, ...data },
    view: { node: name, enabled: false, state: 'off', ...view },
  }
}

const fire = (
  at: number,
  outcome: FireRecord['outcome'],
  extra: Partial<FireRecord> = {},
): FireRecord => ({
  id: `f${at}`,
  workflow: 'w',
  node: 'n',
  name: 'n',
  channel: 'schedule',
  at,
  outcome,
  ...extra,
})

const now = new Date(2026, 10, 11, 14, 30).getTime()
const hour = 3_600_000

describe('触发列表：分组、排序与筛选', () => {
  const list = [
    entry(
      'deploy',
      'main push',
      {
        source: {
          kind: 'schedule',
          schedule: { kind: 'every', seconds: 300 },
          check: { command: 'git', when: 'every' },
        },
      },
      { enabled: true, state: 'waiting', next: now + 2 * 60_000, last: fire(now - hour, 'sent') },
    ),
    entry(
      'nightly',
      'morning check',
      {},
      { enabled: true, state: 'waiting', next: now + 3 * hour },
    ),
    entry(
      'warehouse',
      'stock sync',
      {
        source: {
          kind: 'schedule',
          schedule: { kind: 'every', seconds: 900 },
          check: { command: 'py', when: 'every' },
        },
      },
      { enabled: false, state: 'stopped', last: fire(now - 20 * hour, 'failed') },
    ),
    entry('deploy', 'ci hook', { source: { kind: 'http' } }, { enabled: false, state: 'off' }),
  ]

  it('needsAction、按状态/工作流/触发方式分组及 counts', () => {
    expect(needsAction(list[2] as TriggerEntry)).toBe(true)
    expect(needsAction(entry('w', 'a', {}, { enabled: true, state: 'paused' }))).toBe(false)
    expect(needsAction(entry('w', 'b', {}, { enabled: true, state: 'invalid' }))).toBe(true)

    const byState = arrangeTriggers(list, DEFAULT_LIST_VIEW)
    expect(byState.groups.map((g) => g.key)).toEqual(['act', 'on', 'off'])
    expect(byState.groups.map(groupId)).toEqual(['state:act', 'state:on', 'state:off'])
    expect(byState.groups[1]?.entries.map((i) => i.name)).toEqual(['main push', 'morning check'])
    expect(byState.counts).toEqual({ all: 4, on: 2, act: 1 })
    expect(byState.shown).toBe(4)

    const byWorkflow = arrangeTriggers(list, { ...DEFAULT_LIST_VIEW, group: 'workflow' })
    expect(byWorkflow.groups.map((g) => g.key)).toEqual(['deploy', 'nightly', 'warehouse'])
    expect(byWorkflow.groups[0]?.entries.map((i) => i.name)).toEqual(['ci hook', 'main push'])

    const byKind = arrangeTriggers(list, { ...DEFAULT_LIST_VIEW, group: 'kind' })
    expect(byKind.groups.map((g) => g.key)).toEqual(['schedule', 'http'])
  })

  it('按 recent / next 排序与 on / act 过滤', () => {
    expect(
      arrangeTriggers(list, {
        ...DEFAULT_LIST_VIEW,
        group: 'none',
        sort: 'recent',
      }).groups[0]?.entries.map((i) => i.name),
    ).toEqual(['main push', 'stock sync', 'ci hook', 'morning check'])

    expect(
      arrangeTriggers(list, { ...DEFAULT_LIST_VIEW, group: 'none', sort: 'next' })
        .groups[0]?.entries.map((i) => i.name)
        .slice(0, 2),
    ).toEqual(['main push', 'morning check'])

    expect(arrangeTriggers(list, { ...DEFAULT_LIST_VIEW, show: 'on' }).shown).toBe(2)
    expect(
      arrangeTriggers(list, {
        ...DEFAULT_LIST_VIEW,
        show: 'act',
        group: 'none',
      }).groups[0]?.entries.map((i) => i.name),
    ).toEqual(['stock sync'])
    expect(arrangeTriggers([], { ...DEFAULT_LIST_VIEW, group: 'none' }).groups).toEqual([])
  })
})

describe('概览统计与时间线', () => {
  it('tallyActivity（7×24 失败优先、截断区间外）、rhythmSince 与 plannedHours', () => {
    const slot = (at: number, outcome: TriggerActivitySlot['outcome'], count = 1) => ({
      at,
      outcome,
      count,
    })
    const slots = [
      slot(now - 10 * 60_000, 'sent'),
      slot(now - 20 * 60_000, 'failed'),
      slot(now - 25 * hour, 'skipped'),
      slot(now - 9 * 24 * hour, 'sent'),
      slot(now + hour, 'sent'),
    ]
    const tally = tallyActivity(slots, now)
    expect(tally.total).toBe(3)
    expect(tally.counts).toEqual({ sent: 1, skipped: 1, failed: 1 })
    expect(tally.cells[6]?.[14]).toEqual({ outcome: 'failed', count: 2 })
    const yesterday = new Date(now - 25 * hour).getHours()
    expect(tally.cells[5]?.[yesterday]).toEqual({ outcome: 'skipped', count: 1 })
    expect(tally.days).toHaveLength(7)
    expect(tally.cells.every((row) => row.length === 24)).toBe(true)
    expect(tallyActivity([slot(now - 60_000, 'sent', 40)], now).counts.sent).toBe(40)
    expect(rhythmSince(now)).toBe(tally.days[0])

    const source: TriggerSource = {
      kind: 'schedule',
      schedule: { kind: 'daily', time: '09:00', moreTimes: ['18:00', '21:30'] },
    }
    expect(plannedHours(source, now)).toEqual([18, 21])
    expect(
      plannedHours({ kind: 'schedule', schedule: { kind: 'every', seconds: 300 } }, now),
    ).toEqual([])
    expect(plannedHours({ kind: 'http' }, now)).toEqual([])
  })

  it('matchesOutcome（queued 不进任何结果类）与 upcomingAt（daily/every/check/被动/off）', () => {
    const declined = fire(now, 'sent', { declined: '不需要' })
    expect(matchesOutcome(declined, 'sent')).toBe(true)
    expect(matchesOutcome(declined, 'skipped')).toBe(false)
    expect(matchesOutcome(fire(now, 'failed'), 'all')).toBe(true)
    expect(matchesOutcome({ outcome: 'queued' }, 'all')).toBe(false)

    const daily = { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } } as const
    expect(upcomingAt(daily, { state: 'waiting' }, now, 3)).toEqual([
      new Date(2026, 10, 12, 9, 0).getTime(),
      new Date(2026, 10, 13, 9, 0).getTime(),
      new Date(2026, 10, 14, 9, 0).getTime(),
    ])
    const every = { kind: 'schedule', schedule: { kind: 'every', seconds: 1800 } } as const
    expect(upcomingAt(every, { state: 'waiting', next: now + 600_000 }, now, 2)).toEqual([
      now + 600_000,
      now + 2_400_000,
    ])
    expect(
      upcomingAt(
        { ...every, check: { command: 'x', when: 'every' } },
        { state: 'waiting', next: now + 5000 },
        now,
        3,
      ),
    ).toEqual([now + 5000])
    expect(upcomingAt({ kind: 'http' }, { state: 'listening' }, now, 3)).toEqual([])
    expect(upcomingAt(daily, { state: 'off' }, now, 3)).toEqual([])
  })

  it('fireView：declined 单独计数、queued 不进已定格计数且反转成 FIFO、按天分组保序', () => {
    expect(
      countKinds([
        { outcome: 'sent' },
        { outcome: 'sent', declined: 'x' },
        { outcome: 'failed' },
        { outcome: 'sent' },
      ]),
    ).toEqual({ sent: 2, declined: 1, skipped: 0, failed: 1 })
    expect(countKinds([{ outcome: 'queued' }, { outcome: 'skipped' }])).toEqual({
      sent: 0,
      declined: 0,
      skipped: 1,
      failed: 0,
    })

    const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).getTime()
    const fires = [
      fire(at(14, 9, 30), 'queued', { id: 'q2' }),
      fire(at(14, 9, 20), 'sent', { id: 's1' }),
      fire(at(14, 9, 10), 'queued', { id: 'q1' }),
      fire(at(13, 2, 30), 'sent', { id: 's0' }),
    ]
    expect(queuedFires(fires).map((r) => r.id)).toEqual(['q1', 'q2'])
    expect(settledFires(fires).map((r) => r.id)).toEqual(['s1', 's0'])

    const groups = groupByDay(fires)
    expect(groups.map((g) => g.fires.length)).toEqual([3, 1])
    expect(groups.map((g) => g.day)).toEqual([at(14, 0, 0), at(13, 0, 0)])
    expect(groups.flatMap((g) => g.fires)).toEqual(fires)
    expect(groupByDay([])).toEqual([])
  })
})

describe('数字滚动与节律动效状态机', () => {
  it('reconcileRoll：逐位滚动、进退位复用、快速反转沿用退场字形', () => {
    const initial = reconcileRoll(EMPTY_ROLL, 128)
    const raised = reconcileRoll(initial, 129)
    expect(raised.direction).toBe(1)
    expect(raised.places[1]).toBe(initial.places[1])
    expect(raised.places[2]).toBe(initial.places[2])
    expect(raised.places[0]?.glyphs).toEqual([
      { digit: '8', exit: 1 },
      { digit: '9', exit: null },
    ])
    const lowered = reconcileRoll(settleRoll(raised), 2)
    expect(lowered.direction).toBe(-1)
    expect(lowered.places[0]?.glyphs).toEqual([
      { digit: '9', exit: -1 },
      { digit: '2', exit: null },
    ])

    const carry = reconcileRoll(reconcileRoll(EMPTY_ROLL, 8), 18)
    expect(carry.places.map(({ power, digit }) => [power, digit])).toEqual([
      [0, '8'],
      [1, '1'],
    ])
    const borrow = reconcileRoll(carry, 8)
    expect(borrow.places[1]).toMatchObject({ power: 1, digit: null })
    expect(settleRoll(borrow).places).toHaveLength(1)

    const rev = reconcileRoll(reconcileRoll(reconcileRoll(EMPTY_ROLL, 99), 100), 99)
    expect(rev.places[0]?.glyphs).toEqual([
      { digit: '9', exit: null },
      { digit: '0', exit: -1 },
    ])
  })

  it('reconcileRoll：null 保持引用，真 0 才归零，切换列表项整块替换', () => {
    const initial = reconcileRoll(EMPTY_ROLL, 37)
    expect(reconcileRoll(initial, null)).toBe(initial)
    expect(reconcileRoll(initial, 37)).toBe(initial)
    expect(reconcileRoll(initial, 0).value).toBe(0)

    const swapped = reconcileRoll(reconcileRoll(EMPTY_ROLL, 12), 3, 'down')
    expect(swapped.direction).toBe(0)
    expect(swapped.swap).toEqual({ was: '12', n: 1, dir: 'down' })
    const again = reconcileRoll(swapped, 40, 'up')
    expect(again.swap).toEqual({ was: '3', n: 2, dir: 'up' })
    const live = reconcileRoll(again, 41)
    expect(live.direction).toBe(1)
    expect(live.swap).toBe(again.swap)
    expect(reconcileRoll(EMPTY_ROLL, 5, 'up').swap).toBeNull()
  })

  const dot = (hourVal: number, outcome: RhythmDot['outcome'] = 'sent', day = 1): RhythmDot => ({
    day,
    hour: hourVal,
    outcome,
    many: false,
  })

  it('reconcileRhythm：换卡片分 still/fresh/outgoing 层，同卡增量进退场', () => {
    const before = reconcileRhythm(EMPTY_RHYTHM, 'old', [dot(8), dot(9)])
    const after = reconcileRhythm(before, 'new', [dot(9), dot(10)])
    expect(after.generation).toBe(before.generation + 1)
    expect(after.marks.map(({ id, hour: h, layer, enter }) => [id, h, layer, enter])).toEqual([
      [before.marks[1]?.id, 9, 'still', false],
      [expect.any(Number), 10, 'fresh', false],
    ])
    expect(after.outgoing.map(({ hour: h }) => h)).toEqual([8])
    expect(rhythmLeaving(after)).toBe(false)

    const sameBase = reconcileRhythm(EMPTY_RHYTHM, 'old', [dot(8), dot(12)])
    const refreshed = reconcileRhythm(sameBase, 'old', [dot(12), dot(18, 'failed')])
    expect(refreshed.generation).toBe(sameBase.generation)
    expect(
      refreshed.marks.map(({ id, hour: h, enter, leaving }) => [id, h, enter, leaving]),
    ).toEqual([
      [sameBase.marks[0]?.id, 8, false, true],
      [sameBase.marks[1]?.id, 12, false, false],
      [expect.any(Number), 18, true, false],
    ])
    expect(rhythmLeaving(refreshed)).toBe(true)
    expect(settleRhythm(refreshed).marks.map(({ hour: h }) => h)).toEqual([12, 18])
  })

  it('reconcileRhythm：null 与相同数据保持原引用不变', () => {
    const before = reconcileRhythm(EMPTY_RHYTHM, 'old', [dot(10)])
    expect(reconcileRhythm(before, 'new', null)).toBe(before)
    expect(reconcileRhythm(before, 'old', [dot(10)])).toBe(before)
  })
})
