import { describe, expect, it } from 'vitest'
import { en, type LocaleKey, zh } from '../../src/client/i18n.ts'
import { changeCounts, changeMarks, timelineWhens } from '../../src/client/model/versionTimeline.ts'

const t = (key: LocaleKey): string => zh[key]
const tEn = (key: LocaleKey): string => en[key]
const at = (...parts: [number, number, number, number, number]): { createdAt: number } => ({
  createdAt: new Date(...parts).getTime(),
})

describe('timelineWhens', () => {
  it('一天里只有头一行写日期；跨年的同月同日算两天', () => {
    expect(
      timelineWhens([
        at(2026, 11, 21, 11, 6),
        at(2026, 11, 21, 9, 5),
        at(2026, 9, 17, 17, 49),
        at(2025, 9, 17, 8, 0),
      ]),
    ).toEqual([
      { date: '12-21', time: '11:06' },
      { date: null, time: '09:05' },
      { date: '10-17', time: '17:49' },
      { date: '10-17', time: '08:00' },
    ])
  })

  it('时间读不出来的空着，不打断同一天', () => {
    expect(timelineWhens([at(2026, 0, 2, 3, 4), { createdAt: 0 }, at(2026, 0, 2, 1, 0)])).toEqual([
      { date: '01-02', time: '03:04' },
      { date: null, time: '' },
      { date: null, time: '01:00' },
    ])
  })
})

describe('改动摘要', () => {
  const changes = {
    added: { names: ['评审', '复查'], total: 2 },
    changed: { names: ['实现'], total: 9 },
    removed: { names: ['草稿'], total: 1 },
    edges: 3,
    settings: true as const,
  }

  it('点名：连线、设置跟在改了的后面，名字没列全就说一共几个', () => {
    expect(changeMarks(t, changes)).toEqual([
      { kind: 'added', text: '评审、复查' },
      { kind: 'changed', text: '实现 等 9 个、3 条连线、工作流设置' },
      { kind: 'removed', text: '草稿' },
    ])
    expect(changeMarks(t, { layout: true })).toEqual([{ kind: 'changed', text: '卡片位置' }])
  })

  it('只写数目：没有的那几类不提', () => {
    expect(changeCounts(t, changes)).toBe('加 2、改 9、删 1 张卡片，改 3 条连线，改工作流设置')
    expect(changeCounts(t, { edges: 1 })).toBe('改 1 条连线')
    expect(changeCounts(tEn, { changed: { names: ['a'], total: 1 }, edges: 2 })).toBe(
      'Cards: 1 changed; 2 lines changed',
    )
  })
})
