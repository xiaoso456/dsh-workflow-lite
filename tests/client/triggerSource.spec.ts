import { describe, expect, it } from 'vitest'
import { en as enText, zh } from '../../src/client/i18n.ts'
import { CHECK_TEMPLATES, LISTEN_TEMPLATES } from '../../src/client/model/commandTemplates.ts'
import { SAMPLE_BODY, SNIPPET_LANGS, snippetOf } from '../../src/client/model/httpSnippets.ts'
import { fillSay } from '../../src/client/model/triggerText.ts'
import { DAY_DOTS_MAX, WEEK_DAYS, weekOf } from '../../src/client/model/triggerWeek.ts'
import {
  EVERY_PRESETS,
  SCHEDULE_PRESETS,
} from '../../src/client/ui/trigger/source/SchedulePresets.tsx'
import { EVERY_MAX, scheduleIssue } from '../../src/shared/schedule.ts'
import { PLAIN_EVERY_MIN } from '../../src/shared/trigger.ts'
import { TRIGGER_MARK } from '../../src/shared/triggerMark.ts'

describe('triggerSource 逻辑与模板守卫', () => {
  it('fillSay：占位替换、保留未知占位与中英文边界补空格', () => {
    expect(fillSay('每{every}跑一次，{when}时执行{x}', { every: '5 分钟', when: '变了' })).toBe(
      '每 5 分钟跑一次，变了时执行{x}',
    )
    expect(fillSay('发{method}请求', { method: 'POST' })).toBe('发 POST 请求')
    expect(fillSay('{rule}执行一次', { rule: '每天 18:00' })).toBe('每天 18:00 执行一次')
    expect(fillSay('{name}执行{result}之后', { name: '夜间巡检', result: '失败' })).toBe(
      '夜间巡检执行失败之后',
    )
    expect(fillSay('Runs {rule}', { rule: 'daily' })).toBe('Runs daily')
  })

  const now = new Date(2026, 10, 11, 12, 0).getTime()

  it('weekOf：7 天星期轮转、过去/未来归类与工作日过滤', () => {
    const week = weekOf({ kind: 'daily', time: '09:00' }, now)
    expect(week.days).toHaveLength(WEEK_DAYS)
    expect(week.days.map((d) => d.weekday)).toEqual([3, 4, 5, 6, 7, 1, 2])
    expect(week.now).toBeCloseTo(0.5)
    expect(week.days[0]?.past).toHaveLength(1)
    expect(week.days[0]?.past[0]).toBeCloseTo(9 / 24)
    expect(week.days[0]?.fires).toEqual([])
    expect(week.days[1]?.fires).toHaveLength(1)
    expect(week.next?.ahead).toBe(1)
    expect(week.next?.at).toBe(new Date(2026, 10, 12, 9, 0).getTime())

    const work = weekOf({ kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] }, now)
    expect(work.days.filter((d) => d.weekday >= 6).map((d) => d.count)).toEqual([0, 0])
  })

  it('weekOf：高频 every（300s/30s）折叠 dense 计数与实时 next 锚点', () => {
    const dense5m = weekOf({ kind: 'every', seconds: 300 }, now)
    expect(dense5m.days[1]).toMatchObject({ dense: true, fires: [] })
    expect(dense5m.days[1]!.count).toBeGreaterThan(DAY_DOTS_MAX)

    const evening = new Date(2026, 10, 16, 20, 0).getTime()
    const dense30s = weekOf({ kind: 'every', seconds: 30 }, evening)
    expect(dense30s.days.every((d) => d.dense)).toBe(true)
    expect(dense30s.days[6]?.count).toBe(2880)
    expect(dense30s.days[0]?.count).toBe(4 * 120 - 1)
    expect(dense30s.upcoming).toBe(dense30s.days.reduce((sum, d) => sum + d.count, 0))
    expect(dense30s.next?.at).toBe(evening + 30_000)

    const live = now + 20 * 60_000
    const anchored = weekOf({ kind: 'every', seconds: 3600 }, now, live)
    expect(anchored.next?.at).toBe(live)
    expect(anchored.days[0]?.past).toEqual([])
  })

  it('weekOf：非法 cron 不排任何触发', () => {
    const week = weekOf({ kind: 'cron', expression: 'not a cron' }, now)
    expect(week.next).toBeUndefined()
    expect(week.days.every((d) => d.count === 0)).toBe(true)
  })

  it('snippetOf：各语言均含 URL/示例体，仅在传 token 时带 Authorization', () => {
    expect(JSON.parse(SAMPLE_BODY)).toEqual({ event: 'deploy', ref: 'main' })
    for (const lang of SNIPPET_LANGS) {
      const withAuth = snippetOf(lang, { url: 'http://127.0.0.1:3791/trigger/abc', token: 'tok' })
      expect(withAuth).toContain('http://127.0.0.1:3791/trigger/abc')
      expect(withAuth).toContain('Bearer tok')
      expect(withAuth).toContain('"event":"deploy"')

      const noAuth = snippetOf(lang, { url: 'http://127.0.0.1:3791/trigger/abc', token: null })
      expect(noAuth).not.toContain('Authorization')
      expect(noAuth).toContain('http://127.0.0.1:3791/trigger/abc')
    }
  })

  it('命令模板与定时预设结构守卫：id 唯一、双语键齐全、合法区间与有效规则', () => {
    for (const list of [CHECK_TEMPLATES, LISTEN_TEMPLATES]) {
      expect(new Set(list.map((i) => i.id)).size).toBe(list.length)
      for (const item of list) {
        expect(item.command.trim()).not.toBe('')
        expect(zh[item.label] && enText[item.label]).toBeTruthy()
        expect(zh[item.desc] && enText[item.desc]).toBeTruthy()
      }
    }
    for (const item of LISTEN_TEMPLATES.filter((t) => t.id !== 'script')) {
      expect(item.command).toContain(`console.log('${TRIGGER_MARK} '`)
    }
    for (const seconds of EVERY_PRESETS) {
      expect(seconds).toBeGreaterThanOrEqual(PLAIN_EVERY_MIN)
      expect(seconds).toBeLessThanOrEqual(EVERY_MAX)
    }
    const all = Object.entries(SCHEDULE_PRESETS).flatMap(([kind, list]) =>
      list.map((preset) => ({ kind, preset })),
    )
    expect(new Set(all.map(({ preset }) => preset.id)).size).toBe(all.length)
    for (const { kind, preset } of all) {
      expect(scheduleIssue(preset.schedule)).toBeNull()
      expect(preset.schedule.kind).toBe(kind)
    }
  })
})
