import { describe, expect, it } from 'vitest'
import {
  cronAsSimple,
  DAILY_TIMES_MAX,
  dailyTimes,
  nextFire,
  scheduleIssue,
  tidyTimes,
  upcomingFires,
  withDailyTimes,
} from '../../src/shared/schedule.ts'
import { readTriggerData } from '../../src/shared/trigger.ts'
import type { TriggerSchedule } from '../../src/shared/types.ts'

type Daily = Extract<TriggerSchedule, { kind: 'daily' }>
const at = (month: number, day: number, hour = 0, minute = 0): Date =>
  new Date(2026, month - 1, day, hour, minute)

describe('每隔多久（every）', () => {
  it('从起算时刻往后数且严格晚于现在；seconds=0 不合法且无下次触发', () => {
    const rule = { kind: 'every', seconds: 1800 } as const
    const start = at(11, 12, 9, 10)
    expect(nextFire(rule, start, start)).toEqual(at(11, 12, 9, 40))
    expect(nextFire(rule, at(11, 12, 9, 40), start)).toEqual(at(11, 12, 10, 10))
    expect(nextFire(rule, at(11, 12, 11, 5), start)).toEqual(at(11, 12, 11, 10))
    expect(scheduleIssue({ kind: 'every', seconds: 0 })).not.toBeNull()
    expect(nextFire({ kind: 'every', seconds: 0 }, start)).toBeNull()
  })
})

describe('每天几个时刻（daily）', () => {
  const twice: Daily = { kind: 'daily', time: '09:00', moreTimes: ['18:30'] }

  it('nextFire 取最近时刻、支持乱序时刻与星期过滤', () => {
    expect(nextFire(twice, at(11, 16, 8))).toEqual(at(11, 16, 9))
    expect(nextFire(twice, at(11, 16, 9))).toEqual(at(11, 16, 18, 30))
    expect(nextFire(twice, at(11, 16, 19))).toEqual(at(11, 17, 9))

    const shuffled: Daily = { kind: 'daily', time: '18:30', moreTimes: ['09:00'], weekdays: [1] }
    expect(nextFire(shuffled, at(11, 16, 8))).toEqual(at(11, 16, 9))
    expect(nextFire(shuffled, at(11, 16, 19))).toEqual(at(11, 23, 9))

    const thu: Daily = { kind: 'daily', time: '09:00', weekdays: [1, 5] }
    expect(nextFire(thu, at(11, 12, 10))).toEqual(at(11, 13, 9))
    expect(nextFire(thu, at(11, 13, 10))).toEqual(at(11, 16, 9))
  })

  it('upcomingFires 与 scheduleIssue', () => {
    expect(upcomingFires(twice, at(11, 16, 8), 3)).toEqual([
      at(11, 16, 9),
      at(11, 16, 18, 30),
      at(11, 17, 9),
    ])
    expect(upcomingFires({ kind: 'cron', expression: 'x' }, at(11, 16, 8), 3)).toEqual([])
    expect(scheduleIssue({ kind: 'daily', time: '09:00', moreTimes: ['25:00'] })).toEqual({
      code: 'time',
      time: '25:00',
    })
    expect(scheduleIssue({ kind: 'daily', time: '9点' })).not.toBeNull()
  })

  it('读入规范化、去重排序、tidyTimes 与 withDailyTimes 上限控制', () => {
    const read = (schedule: unknown): TriggerSchedule | undefined => {
      const data = readTriggerData({ source: { kind: 'schedule', schedule } })
      return data.source.kind === 'schedule' ? data.source.schedule : undefined
    }
    expect(read({ kind: 'daily', time: '18:30', moreTimes: ['9:00', '09:00', 7] })).toEqual({
      kind: 'daily',
      time: '09:00',
      moreTimes: ['18:30'],
    })
    expect(read({ kind: 'daily', time: '09:00', moreTimes: ['09:00'] })).toEqual({
      kind: 'daily',
      time: '09:00',
    })

    expect(tidyTimes(['18:00', 'x', '9:05'])).toEqual(['09:05', '18:00', 'x'])
    const many = Array.from(
      { length: DAILY_TIMES_MAX + 3 },
      (_, i) => `${String(i).padStart(2, '0')}:00`,
    )
    expect(dailyTimes(withDailyTimes({ kind: 'daily', time: '09:00' }, many))).toHaveLength(
      DAILY_TIMES_MAX,
    )
    expect(withDailyTimes({ kind: 'daily', time: '09:00', weekdays: [1] }, [])).toEqual({
      kind: 'daily',
      time: '09:00',
      weekdays: [1],
    })
  })
})

describe('cron 表达式', () => {
  it('步长、范围、列表、周日 0/7 与日/周 OR/AND 规则', () => {
    const work = { kind: 'cron', expression: '*/15 9-17 * * 1-5' } as const
    expect(nextFire(work, at(11, 12, 9, 1))).toEqual(at(11, 12, 9, 15))
    expect(nextFire(work, at(11, 13, 17, 45))).toEqual(at(11, 16, 9, 0))
    for (const expression of ['0 8 * * 0', '0 8 * * 7']) {
      expect(nextFire({ kind: 'cron', expression }, at(11, 12))).toEqual(at(11, 15, 8))
    }
    expect(nextFire({ kind: 'cron', expression: '30 6 1,15 * *' }, at(11, 12))).toEqual(
      at(11, 15, 6, 30),
    )

    // 日与周都显式限定：OR
    const either = { kind: 'cron', expression: '0 0 13 * 1' } as const
    expect(nextFire(either, at(11, 12, 1))).toEqual(at(11, 13))
    expect(nextFire(either, at(11, 13, 1))).toEqual(at(11, 16))
    // 带步长的星号：AND
    expect(nextFire({ kind: 'cron', expression: '0 0 */2 * 1' }, at(11, 12, 1))).toEqual(at(11, 23))
  })

  it('语法与永不触发的结构化错误', () => {
    expect(scheduleIssue({ kind: 'cron', expression: '5/20 * * * *' })).toBeNull()
    expect(scheduleIssue({ kind: 'cron', expression: '0 9 * *' })).toEqual({
      code: 'cronParts',
      count: 4,
    })
    expect(scheduleIssue({ kind: 'cron', expression: '0 9 */0 * *' })).toMatchObject({
      code: 'cronStep',
    })
    expect(scheduleIssue({ kind: 'cron', expression: '0 9 * * mon' })).toEqual({
      code: 'cronSyntax',
      field: 'weekday',
      part: 'mon',
    })
    expect(scheduleIssue({ kind: 'cron', expression: '0 0 31 2 *' })).toEqual({ code: 'cronNever' })
  })

  it('cronAsSimple 识别简单每日/等间隔表达，复杂表达式返回 null', () => {
    expect(cronAsSimple('0 9 * * 1-5')).toEqual({
      kind: 'daily',
      time: '09:00',
      weekdays: [1, 2, 3, 4, 5],
    })
    expect(cronAsSimple('30 2 * * *')).toEqual({ kind: 'daily', time: '02:30' })
    expect(cronAsSimple('0 9,18 * * 0,6')).toEqual({
      kind: 'daily',
      time: '09:00',
      moreTimes: ['18:00'],
      weekdays: [6, 7],
    })
    expect(cronAsSimple('*/15 * * * *')).toEqual({ kind: 'every', seconds: 900 })
    expect(cronAsSimple('0 */2 * * *')).toEqual({ kind: 'every', seconds: 7200 })
    expect(cronAsSimple('* * * * *')).toEqual({ kind: 'every', seconds: 60 })
    for (const complex of ['0 9 1 * *', '0 9 * 6 *', '5,20 * * * *', '0 9']) {
      expect(cronAsSimple(complex)).toBeNull()
    }
  })
})
