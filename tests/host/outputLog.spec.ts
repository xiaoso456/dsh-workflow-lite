/**
 * 最近的输出存在插件数据库里：检查归并、监听流式追加与去重、行数预算裁剪、跨连接读写与清理。
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import { type CheckInput, OutputLog, storedLine } from '../../src/host/triggers/outputLog.ts'
import { OUTPUT_LINE_MAX_CHARS } from '../../src/shared/wire/trigger.ts'

let dataDir: string
const opened: PluginDatabase[] = []

function open(): OutputLog {
  const database = new PluginDatabase(() => join(dataDir, DATABASE_FILE))
  opened.push(database)
  return new OutputLog(database)
}

const KEEP = 300
let clock = 0

function check(extra: Partial<CheckInput> = {}): CheckInput {
  clock += 60_000
  return { at: clock, verdict: 'unmet', code: 1, ms: 120, out: 'abc\n', err: '', ...extra }
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-output-'))
  clock = new Date(2026, 10, 12, 9, 0).getTime()
})

afterEach(async () => {
  for (const database of opened.splice(0)) database.close()
  await rm(dataDir, { recursive: true, force: true })
})

describe('OutputLog', () => {
  it('检查按顺序记下 stdout/stderr、相同未触发结果合并计数并支持分页与筛选', () => {
    const log = open()
    log.check('wf', 'p', check({ verdict: 'met', code: 0, out: '\nok\n', err: 'warn\n' }), KEEP)
    const metList = log.list('wf', 'p', 'all', 50)
    expect(metList.entries[0]).toMatchObject({
      kind: 'check',
      verdict: 'met',
      preview: 'ok',
      lines: 3,
    })
    expect(
      log.lines('wf', 'p', [metList.entries[0]?.id ?? 0])[0]?.lines.map((l) => [l.stream, l.text]),
    ).toEqual([
      ['out', ''],
      ['out', 'ok'],
      ['err', 'warn'],
    ])

    const c = open()
    c.check('wf', 'q', check(), KEEP)
    c.check('wf', 'q', check(), KEEP)
    c.check('wf', 'q', check({ out: 'changed' }), KEEP)
    c.check('wf', 'q', check({ verdict: 'fail', code: null, note: '超时', out: '' }), KEEP)
    const res = c.list('wf', 'q', 'all', 2)
    expect(res.more).toBe(true)
    expect(res.counts).toEqual({ all: 4, met: 0, fail: 1 })
    expect(c.list('wf', 'q', 'fail', 3).entries[0]).toMatchObject({ verdict: 'fail', note: '超时' })
  })

  it('监听流追加折叠重复行、清除 ANSI、换连接把未结束旧运行记为 stopped，storedLine 截断长行', () => {
    const log = open()
    const run = log.runStart('wf', 'l', 1000)
    log.append(
      run,
      [
        { at: 1001, stream: 'out', text: 'GET / 200' },
        { at: 1002, stream: 'err', text: 'ECONNREFUSED' },
        { at: 1003, stream: 'err', text: 'ECONNREFUSED' },
      ],
      KEEP,
    )
    log.append(
      run,
      [
        { at: 1004, stream: 'err', text: 'ECONNREFUSED' },
        { at: 1005, stream: 'out', text: '\u001b[32mdone\u001b[0m' },
      ],
      KEEP,
    )
    expect(log.lines('wf', 'l', [run])[0]?.lines).toEqual([
      { at: 1001, stream: 'out', text: 'GET / 200' },
      { at: 1002, stream: 'err', text: 'ECONNREFUSED', repeat: 3 },
      { at: 1005, stream: 'out', text: 'done' },
    ])
    expect(log.lines('wf', 'l', [run], 1)[0]?.lines).toEqual([
      { at: 1005, stream: 'out', text: 'done' },
    ])

    const second = open()
    const fresh = second.runStart('wf', 'l', 9000)
    expect(second.list('wf', 'l', 'all', 10).entries.map((e) => [e.id, e.verdict, e.end])).toEqual([
      [fresh, 'running', undefined],
      [run, 'stopped', 1005],
    ])

    const long = 'é'.repeat(OUTPUT_LINE_MAX_CHARS + 10)
    expect(storedLine(long)).toEqual({
      text: 'é'.repeat(OUTPUT_LINE_MAX_CHARS),
      size: long.length * 2,
    })
  })

  it('按保留行数裁剪（含单次运行超限）与跨工作流隔离/clear/forget 清理', () => {
    const log = open()
    for (let n = 0; n < 6; n += 1) log.check('wf', 'p', check({ out: `${n}\n${n}` }), 7)
    expect(log.list('wf', 'p', 'all', 50).entries.map((e) => e.preview)).toEqual(['5', '4', '3'])
    expect(log.list('wf', 'p', 'all', 50).dropped).toBe(true)

    const run = log.runStart('wf', 'l', 1)
    log.append(
      run,
      Array.from({ length: 8 }, (_, n) => ({ at: n, stream: 'out' as const, text: `line ${n}` })),
      5,
    )
    expect(log.lines('wf', 'l', [run])[0]?.lines.map((l) => l.text)).toEqual([
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
    ])

    // clear 保留运行中条目并重置 dropped；跨连接读取与 forget 清除
    log.clear('wf', 'l')
    expect(log.list('wf', 'l', 'all', 10)).toMatchObject({ dropped: false })
    expect(log.list('wf', 'l', 'all', 10).entries).toHaveLength(1)

    const reader = open()
    expect(reader.list('wf', 'p', 'all', 10).entries).toHaveLength(3)
    expect(
      reader.lines('wf', 'other', [log.list('wf', 'p', 'all', 1).entries[0]?.id ?? 0]),
    ).toEqual([])
    log.forget('wf')
    expect(reader.list('wf', 'p', 'all', 10).entries).toEqual([])
  })
})
