/**
 * 谁负责触发（`host/triggers/owner.ts`）：租约互斥、失效与超时接手、多进程并发争抢与 SIGKILL 立即接管。
 */

import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import {
  OWNER_BEAT_MS,
  OWNER_STALE_MS,
  OwnerLock,
  processAlive,
} from '../../src/host/triggers/owner.ts'

let dir: string
let databases: PluginDatabase[]
let clock: number

function lock(pid: number, alive: (pid: number) => boolean = () => true): OwnerLock {
  const database = new PluginDatabase(() => join(dir, DATABASE_FILE))
  databases.push(database)
  return new OwnerLock({ database, now: () => clock, pid, alive })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'workflow-lite-owner-'))
  databases = []
  clock = 1_000_000
})

afterEach(async () => {
  for (const database of databases) database.close()
  await rm(dir, { recursive: true, force: true })
})

describe('OwnerLock 租约与多进程锁', () => {
  it('互斥拿锁、过期/卡死接手、按存活检查早接管及正常释放与 processAlive', async () => {
    let firstAlive = true
    const first = lock(1)
    const second = lock(2, (pid) => pid !== 1 || firstAlive)
    expect(await first.beat()).toBe(true)
    expect(await second.beat()).toBe(false)
    expect(await second.current()).toEqual({ mine: false, pid: 1, since: clock })

    // 进程退出：到 OWNER_BEAT_MS 就接手
    firstAlive = false
    clock += OWNER_BEAT_MS - 1
    expect(await second.beat()).toBe(false)
    clock += 1
    expect(await second.beat()).toBe(true)

    // 卡死超时（OWNER_STALE_MS）后接手，旧主让出，非持有者 release 无效
    const third = lock(3)
    await third.release()
    expect((await second.current())?.pid).toBe(2)
    clock += OWNER_STALE_MS + 1
    expect(await second.holds()).toBe(false)
    clock += OWNER_BEAT_MS
    expect(await third.beat()).toBe(true)
    expect(await second.holds()).toBe(false)

    await third.release()
    expect(await second.current()).toBeUndefined()
    expect(processAlive(process.pid)).toBe(true)
    expect(processAlive(2 ** 30)).toBe(false)
  })

  describe('真实子进程 SQLite 竞态', () => {
    const child = fileURLToPath(new URL('./support/owner-child.ts', import.meta.url))
    let children: ChildProcess[]

    beforeEach(() => {
      children = []
    })

    afterEach(async () => {
      await Promise.all(
        children.map(
          (one) =>
            new Promise<void>((done) => {
              if (one.exitCode !== null || one.signalCode !== null) return done()
              one.once('exit', () => done())
              one.stdin?.end()
              setTimeout(() => one.kill(), 2_000)
            }),
        ),
      )
    })

    function start(startAt: number): Promise<{ child: ChildProcess; pid: number; mine: boolean }> {
      const one = spawn(
        process.execPath,
        [
          '--experimental-strip-types',
          '--no-warnings',
          child,
          join(dir, DATABASE_FILE),
          String(startAt),
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      )
      children.push(one)
      return new Promise((done, failed) => {
        let out = ''
        let err = ''
        one.stdout?.on('data', (chunk: Buffer) => {
          out += chunk.toString()
          const line = out.split('\n')[0]
          if (out.includes('\n') && line !== undefined) {
            done({ child: one, ...(JSON.parse(line) as { pid: number; mine: boolean }) })
          }
        })
        one.stderr?.on('data', (chunk: Buffer) => {
          err += chunk.toString()
        })
        one.once('exit', (code) => failed(new Error(`子进程退出了（${String(code)}）：${err}`)))
      })
    }

    it('6 个进程同时抢锁仅一个成功', async () => {
      await lock(0).current()
      const results = await Promise.all(Array.from({ length: 6 }, () => start(Date.now() + 1_500)))
      expect(results.filter((one) => one.mine)).toHaveLength(1)
      const holder = results.find((one) => one.mine)
      expect((await lock(process.pid, processAlive).current())?.pid).toBe(holder?.pid)
    }, 30_000)

    it('持锁子进程被 SIGKILL 杀掉后下一心跳间隔即刻接手（无需等超时）', async () => {
      await lock(0).current()
      clock = Date.now()
      const held = await start(Date.now())
      expect(held.mine).toBe(true)
      const here = lock(process.pid, processAlive)
      expect(await here.beat()).toBe(false)

      await new Promise<void>((done) => {
        held.child.once('exit', () => done())
        held.child.kill('SIGKILL')
      })
      clock += OWNER_BEAT_MS
      expect(await here.beat()).toBe(true)
      expect(await here.current()).toMatchObject({ mine: true, pid: process.pid })
    }, 30_000)
  })
})
