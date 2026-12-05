/**
 * skill `workflow-trigger` 随附的监视底子 `kit/watch.mjs` 验证。
 */

import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const KIT = fileURLToPath(new URL('../../skills/workflow-trigger/kit/watch.mjs', import.meta.url))

interface Kit {
  dataDir: string
  secretsDir: string
  secret(name: string, what?: string): string
  remember<T>(name: string, initial: T): { first: boolean; value: T; save(next?: T): void }
  seenIds(
    name?: string,
    limit?: number,
  ): { first: boolean; has(id: unknown): boolean; add(id: unknown): boolean; save(): void }
  edges(
    name?: string,
    options?: { confirm?: number },
  ): {
    update(key: string, value: string): { from: string; to: string } | null
    value(key: string): string | undefined
    save(): void
  }
  getJson(
    url: string,
    options?: { etag?: string | undefined },
  ): Promise<{ notModified: boolean; etag?: string; data?: unknown }>
  settle(path: string, options?: { quiet?: number; step?: number }): Promise<boolean>
}

let scratch: string
let kit: Kit

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'wl-watch-kit-'))
  process.env.TRIGGER_DATA_DIR = join(scratch, 'data')
  process.env.TRIGGER_SECRETS_DIR = join(scratch, 'secrets')
  kit = (await import(KIT)) as Kit
})

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('kit/watch.mjs', () => {
  it('remember/secret/seenIds/edges 状态持久化与去重确认逻辑', () => {
    const cursor = kit.remember('cursor.json', { since: 0 })
    expect(cursor.first).toBe(true)
    cursor.save({ since: 42 })
    expect(kit.remember('cursor.json', { since: 0 })).toMatchObject({
      first: false,
      value: { since: 42 },
    })

    execFileSync(process.execPath, [
      '-e',
      `require('fs').mkdirSync(${JSON.stringify(kit.secretsDir)})`,
    ])
    writeFileSync(join(kit.secretsDir, 'token.txt'), '  t0k\n')
    expect(kit.secret('token.txt')).toBe('t0k')

    const seen = kit.seenIds('ids.json', 3)
    expect([1, 2, 1, 3, 4].map((id) => seen.add(id))).toEqual([true, true, false, true, true])
    expect(seen.has(1)).toBe(false)
    seen.save()
    expect(kit.seenIds('ids.json', 3).add(2)).toBe(false)

    const health = kit.edges('health.json', { confirm: 2 })
    expect(health.update('api', 'up')).toBeNull()
    expect(health.update('api', 'down')).toBeNull()
    expect(health.update('api', 'up')).toBeNull()
    expect(health.update('api', 'down')).toBeNull()
    expect(health.update('api', 'down')).toEqual({ from: 'up', to: 'down' })
    health.save()
    expect(kit.edges('health.json').update('api', 'up')).toEqual({ from: 'down', to: 'up' })
  })

  it('getJson 支持 ETag 304 与 500 报错；settle 等待文件停止写入', async () => {
    const server: Server = createServer((req, res) => {
      if (req.url === '/broken') return res.writeHead(500).end('boom')
      if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end()
      res.writeHead(200, { 'content-type': 'application/json', etag: '"v1"' })
      res.end(JSON.stringify({ items: [1] }))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const first = await kit.getJson(`${base}/items`)
      expect(first).toEqual({ notModified: false, etag: '"v1"', data: { items: [1] } })
      expect(await kit.getJson(`${base}/items`, { etag: first.etag })).toEqual({
        notModified: true,
        etag: '"v1"',
      })
      await expect(kit.getJson(`${base}/broken`)).rejects.toThrow('返回 500：boom')
    } finally {
      server.close()
    }

    const file = join(scratch, 'big.bin')
    writeFileSync(file, 'a')
    const writer = setInterval(() => writeFileSync(file, 'ab'.repeat(Date.now() % 50)), 50)
    setTimeout(() => clearInterval(writer), 300)
    expect(await kit.settle(file, { quiet: 200, step: 20 })).toBe(true)
    expect(await kit.settle(join(scratch, 'nope.bin'), { quiet: 50, step: 10 })).toBe(false)
  })

  it('stream 指数退避重连与封顶', () => {
    const dir = join(scratch, 'stream')
    execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(dir)})`])
    copyFileSync(KIT, join(dir, 'watch.mjs'))
    writeFileSync(
      join(dir, 'probe.mjs'),
      [
        "import { stream } from './watch.mjs'",
        'const times = []',
        'await stream(async () => {',
        '  times.push(Date.now())',
        '  if (times.length === 5) {',
        '    console.log("gaps " + JSON.stringify(times.slice(1).map((t, i) => t - times[i])))',
        '    process.exit(0)',
        '  }',
        "  throw new Error('连不上')",
        '}, { min: 100, max: 300 })',
      ].join('\n'),
    )
    const out = execFileSync(process.execPath, [join(dir, 'probe.mjs')], {
      env: { ...process.env, TRIGGER_DATA_DIR: join(scratch, 'stream-data') },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString()
    const gaps = JSON.parse(out.match(/gaps (.*)/)?.[1] ?? '[]') as number[]
    expect(gaps).toHaveLength(4)
    expect(gaps[0]).toBeGreaterThanOrEqual(95)
    expect(gaps[1]).toBeGreaterThanOrEqual(195)
    expect(gaps[2]).toBeGreaterThanOrEqual(295)
  }, 20_000)

  it('poll 自适应节奏、报错退避恢复及 inject 样本注入', async () => {
    const dir = join(scratch, 'flow')
    const data = join(scratch, 'flow-data')
    execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(dir)})`])
    copyFileSync(KIT, join(dir, 'watch.mjs'))
    writeFileSync(
      join(dir, 'probe.mjs'),
      [
        "import { emit, injected, log, poll } from './watch.mjs'",
        'let round = 0',
        "const handle = (item) => emit('工单 ' + item.id + ' 新建：' + item.title, { id: item.id })",
        'injected(handle, { every: 50 })',
        'await poll(() => {',
        '  round += 1',
        "  log('round', round)",
        "  if (round === 4) throw new Error('接口超时')",
        '  return round === 1',
        '}, { every: 60, idle: 400, calm: 2, max: 120 })',
      ].join('\n'),
    )
    writeFileSync(join(dir, 'sample.json'), JSON.stringify([{ id: 7, title: '登录\n失败' }]))
    const child = spawn(process.execPath, [join(dir, 'probe.mjs')], {
      env: { ...process.env, TRIGGER_DATA_DIR: data },
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => {
      out += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      err += String(chunk)
    })
    await new Promise((done) => setTimeout(done, 300))
    execFileSync(process.execPath, [join(dir, 'watch.mjs'), 'inject', join(dir, 'sample.json')], {
      env: { ...process.env, TRIGGER_DATA_DIR: data },
    })
    await new Promise((done) => setTimeout(done, 900))
    child.kill('SIGTERM')
    await new Promise((done) => child.once('exit', done))
    expect(out).toContain('::trigger:: 工单 7 新建：登录 ⏎ 失败 {"id":7}')
    expect(err).toContain('接口超时')
    expect(out).toContain('恢复正常')
  }, 20_000)
})
