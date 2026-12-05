import { appendFile, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type LineScanJob,
  LineScanner,
  readRunLines,
  SlowPatternError,
  scanLines,
} from '../../src/host/runs/lines.ts'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wl-lines-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

let count = 0
async function file(content: string | Buffer): Promise<string> {
  count += 1
  const path = join(dir, `f${count}.log`)
  await writeFile(path, content)
  return path
}

const job = (full: string, extra: Partial<LineScanJob>): LineScanJob => ({
  full,
  mode: 'tail',
  limit: 3,
  maxBytes: 64 * 1024 * 1024,
  maxMs: 10_000,
  ...extra,
})
const scan = (full: string, extra: Partial<LineScanJob>) => scanLines(job(full, extra), { open })
const numbered = (n: number, from = 1): string =>
  Array.from({ length: n }, (_, index) => `line ${index + from}\n`).join('')

describe('scanLines：分页与追踪', () => {
  it('tail/before 向上翻页、head 向下翻页及未换行末尾 pending', async () => {
    const path = await file(numbered(10))
    const last = await scan(path, {})
    expect(last.lines.map((l) => l.text)).toEqual(['line 8', 'line 9', 'line 10'])
    const earlier = await scan(path, { before: last.start })
    expect(earlier.lines.map((l) => l.text)).toEqual(['line 5', 'line 6', 'line 7'])

    const text = await readFile(path, 'utf8')
    const top = await scan(path, { before: text.indexOf('line 3'), limit: 5 })
    expect(top.lines.map((l) => l.text)).toEqual(['line 1', 'line 2'])
    expect(top.more).toBe(false)

    const head = await scan(path, { mode: 'head', from: 0 })
    expect(head.lines.map((l) => l.text)).toEqual(['line 1', 'line 2', 'line 3'])
    expect((await scan(path, { mode: 'head', from: head.end, limit: 100 })).lines).toHaveLength(7)

    const half = await scan(await file('a\nb\nhalf'), {})
    expect(half.lines.map((l) => l.text)).toEqual(['a', 'b'])
    expect(half.pending).toEqual({ at: 4, text: 'half' })
  })

  it('follow 追加半行合并、大批量新增标 gap，重写或截断重置游标', async () => {
    const path = await file('one\ntwo\nhal')
    const first = await scan(path, {})
    await appendFile(path, 'f\nthree\n')
    const next = await scan(path, { mode: 'follow', from: first.end, tag: first.tag })
    expect(next.appended).toBe(true)
    expect(next.lines.map((l) => l.text)).toEqual(['half', 'three'])

    await writeFile(path, 'new\ncontent!\n')
    const reset = await scan(path, { mode: 'follow', from: next.end, tag: next.tag })
    expect(reset.appended).toBeUndefined()
    expect(reset.lines.map((l) => l.text)).toEqual(['new', 'content!'])

    const gapPath = await file('start\n')
    const gFirst = await scan(gapPath, {})
    await appendFile(gapPath, numbered(50))
    const gap = await scan(gapPath, { mode: 'follow', from: gFirst.end, tag: gFirst.tag })
    expect(gap.gap).toBe(true)
    expect(gap.lines.map((l) => l.text)).toEqual(['line 48', 'line 49', 'line 50'])
  })

  it('跨块 6000 行 CRLF/ANSI 偏移与 head 一致，支持 GBK 与超长行截断', async () => {
    const raw = Array.from(
      { length: 6000 },
      (_, i) => `\u001b[32m${String(i).padStart(5, '0')}\u001b[0m ${'x'.repeat(i % 70)}`,
    )
    const content = `${raw.join('\r\n')}\r\n`
    const path = await file(content)
    const tail = await scan(path, { limit: 6000 })
    const head = await scan(path, { mode: 'head', from: 0, limit: 6000 })
    expect(tail.lines).toHaveLength(6000)
    expect(head.lines.map((l) => l.at)).toEqual(tail.lines.map((l) => l.at))

    const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0a])
    expect(
      (await scan(await file(Buffer.concat([gbk, gbk])), {})).lines.map((l) => l.text),
    ).toEqual(['中文', '中文'])
    const long = await scan(await file(`short\n${'y'.repeat(200_000)}\nend\n`), { limit: 3 })
    expect(long.lines.map((l) => l.text.length)).toEqual([5, 4096, 3])
    expect(long.lines[1]?.long).toBe(true)
  })
})

describe('scanLines：筛选与资源限额', () => {
  const content =
    [
      'info start',
      'info a',
      'ERROR boom',
      'info b',
      'info c',
      'info d',
      'warn x',
      'error again',
      'info e',
    ].join('\n') + '\n'

  it('关键字、大小写、正则、反选、hits/skip、上下文前后一致性及 follow 补欠下文', async () => {
    const path = await file(content)
    const plain = await scan(path, { filter: { pattern: 'error' }, limit: 10 })
    expect(plain.lines.map((l) => l.text)).toEqual(['ERROR boom', 'error again'])
    expect(plain.lines[0]?.hits).toEqual([0, 5])
    expect(plain.lines.map((l) => l.skip)).toEqual([2, 4])

    const regex = await scan(path, { filter: { pattern: '^(warn|error)', regex: true }, limit: 10 })
    expect(regex.lines.map((l) => l.text)).toEqual(['ERROR boom', 'warn x', 'error again'])
    const invert = await scan(path, { filter: { pattern: 'info', invert: true }, limit: 10 })
    expect(invert.lines.map((l) => l.text)).toEqual(['ERROR boom', 'warn x', 'error again'])

    const tailCtx = await scan(path, { filter: { pattern: 'error', context: 1 }, limit: 10 })
    const headCtx = await scan(path, {
      mode: 'head',
      from: 0,
      filter: { pattern: 'error', context: 1 },
      limit: 10,
    })
    expect(headCtx.lines).toEqual(tailCtx.lines)

    const followPath = await file('x\nERROR one\n')
    const f1 = await scan(followPath, { filter: { pattern: 'error', context: 2 }, limit: 10 })
    expect(f1.owed).toBe(2)
    await appendFile(followPath, 'after 1\nafter 2\nafter 3\n')
    const f2 = await scan(followPath, {
      mode: 'follow',
      from: f1.end,
      tag: f1.tag,
      owed: f1.owed ?? 0,
      filter: { pattern: 'error', context: 2 },
    })
    expect(f2.lines.map((l) => l.text)).toEqual(['after 1', 'after 2'])
  })

  it('扫描达到 maxBytes 上限时中止并标明 stopped: bytes', async () => {
    const path = await file(numbered(40_000))
    const read = await scan(path, { filter: { pattern: 'nothing' }, maxBytes: 128 * 1024 })
    expect(read.lines).toEqual([])
    expect(read.stopped).toBe('bytes')
    expect(read.more).toBe(true)
    expect(read.end - read.start).toBeGreaterThanOrEqual(128 * 1024)
  })
})

describe('LineScanner（ReDoS 隔离）与 readRunLines', () => {
  it('正常正则走工作线程；灾难性回溯正则触发 SlowPatternError 终止并在重建后恢复可用', async () => {
    const scanner = new LineScanner()
    try {
      const okPath = await file('a\nabbb\nc\n')
      expect(
        (await scanner.scan(job(okPath, { filter: { pattern: 'b+', regex: true } }))).lines.map(
          (l) => l.text,
        ),
      ).toEqual(['abbb'])
      const evil = await file(`${'a'.repeat(40)}!\n`)
      await expect(
        scanner.scan(job(evil, { filter: { pattern: '(a+)+$', regex: true } })),
      ).rejects.toBeInstanceOf(SlowPatternError)
      expect((await scanner.scan(job(okPath, { filter: { pattern: 'abbb' } }))).matched).toBe(1)

      const request = { mode: 'tail' as const, limit: 10 }
      expect((await readRunLines(join(dir, 'none.log'), 'none.log', request, scanner)).kind).toBe(
        'missing',
      )
      expect(
        (await readRunLines(await file(Buffer.from([0x61, 0x00, 0x62])), 'b', request, scanner))
          .kind,
      ).toBe('binary')
      expect(
        (
          await readRunLines(
            await file(Buffer.from([0xff, 0xfe, 0x61, 0x00])),
            'u',
            request,
            scanner,
          )
        ).kind,
      ).toBe('utf16')
    } finally {
      scanner.dispose()
    }
  })
})
