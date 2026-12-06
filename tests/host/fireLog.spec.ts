/**
 * 触发记录（TriggerStore）：按卡片隔离、长背景外存与清理、认领/拒绝/接续绑定、并发写入与排队状态迁移。
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import { SLOT_MS } from '../../src/host/triggers/fireLog.ts'
import {
  type FireDetail,
  fireInfoFile,
  INFO_INLINE_CHARS,
  newFireId,
  TriggerStore,
} from '../../src/host/triggers/store.ts'
import type { FireOutcome } from '../../src/shared/wire/trigger.ts'

const MINUTE = 60_000

let dataDir: string
let clock: number
const opened: PluginDatabase[] = []

function open(): TriggerStore {
  const database = new PluginDatabase(() => join(dataDir, DATABASE_FILE))
  opened.push(database)
  return new TriggerStore({ dataDir, workflowById: () => undefined }, database)
}

let serial = 0
function fire(
  node: string,
  outcome: FireOutcome = 'sent',
  extra: Partial<Omit<FireDetail, 'record'>> = {},
): FireDetail {
  serial += 1
  const id = `${newFireId(new Date(clock)).slice(0, -4)}${serial.toString(16).padStart(4, '0')}`
  return {
    record: { id, workflow: 'wf', node, name: node, channel: 'schedule', at: clock, outcome },
    note: '看一眼',
    ...extra,
  }
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-firelog-'))
  clock = new Date(2026, 10, 12, 9, 0).getTime()
})

afterEach(async () => {
  for (const database of opened.splice(0)) database.close()
  await rm(dataDir, { recursive: true, force: true })
})

describe('TriggerStore', () => {
  it('按卡片隔离、统计时间槽/近一小时次数与 lastFailure，多连接并发写一条不丢', async () => {
    const a = open()
    const b = open()
    await a.record('wf', fire('weekly'))
    await Promise.all(
      Array.from({ length: 40 }, (_, n) => {
        clock += MINUTE
        return (n % 2 === 0 ? a : b).record('wf', fire('chatty', n % 5 === 0 ? 'skipped' : 'sent'))
      }),
    )
    expect((await a.last('wf', 'weekly'))?.node).toBe('weekly')
    expect(await a.history('wf', 'chatty', 100)).toHaveLength(40)
    expect(await b.history('wf', 'chatty', 100)).toHaveLength(40)

    const slots = await a.activity('wf', 'chatty', 0, clock)
    expect(slots.every((s) => s.at % SLOT_MS === 0)).toBe(true)
    expect(await a.sentSince('wf', 'chatty', clock - 10 * MINUTE)).toBeGreaterThan(0)

    await a.record('wf', fire('f', 'failed'))
    const fAt = clock
    clock += MINUTE
    await a.record('wf', fire('f', 'sent'))
    expect(await a.lastFailure('wf', 'f')).toBe(fAt)
    expect(await a.lastFailure('wf', 'weekly')).toBeUndefined()

    const batchLast = new Map(
      (await a.lastAll()).map((row) => [`${row.workflow}:${row.node}`, row.record.id]),
    )
    for (const node of ['weekly', 'chatty', 'f']) {
      expect(batchLast.get(`wf:${node}`)).toBe((await a.last('wf', node))?.id)
    }
    const batchFail = new Map(
      (await a.lastFailureAll()).map((row) => [`${row.workflow}:${row.node}`, row.at]),
    )
    expect(batchFail.get('wf:f')).toBe(fAt)
    expect(batchFail.get('wf:weekly')).toBeUndefined()
  })

  it('长背景外存按需读写，forget 删除记录与外部详情文件', async () => {
    const store = open()
    const long = fire('tick', 'sent', { info: 'x'.repeat(INFO_INLINE_CHARS + 1) })
    await store.record('wf', long)
    expect(existsSync(fireInfoFile(dataDir, long.record.id))).toBe(true)
    expect(await store.history('wf', 'tick', 10)).toEqual([long.record])
    expect((await store.detail(long.record.id))?.info).toBe(long.info)

    await store.forget('wf')
    expect(await store.detail(long.record.id)).toBeNull()
    expect(existsSync(fireInfoFile(dataDir, long.record.id))).toBe(false)
  })

  it('bind / decline / join 与 unclaimed/ofInstance 按时间与会话准确归属', async () => {
    const store = open()
    const mk = (session: string, outcome: FireOutcome = 'sent'): FireDetail => {
      clock += MINUTE
      const d = fire('tick', outcome)
      d.record.session = session
      return d
    }
    const origin = mk('s1')
    const before = mk('s1')
    const during = mk('s1')
    const declined = mk('s1')
    const skipped = mk('s1', 'skipped')
    const other = mk('s2')
    for (const d of [origin, before, during, declined, skipped, other]) await store.record('wf', d)

    expect((await store.unclaimed('wf', 's1', 0))?.id).toBe(origin.record.id)
    await store.bind(origin.record.id, 'run-1')
    await store.decline(declined.record.id, '没变化')
    await store.join('wf', 's1', during.record.at, 'run-1')

    expect((await store.ofInstance('run-1')).map((r) => [r.id, r.joined])).toEqual([
      [origin.record.id, undefined],
      [during.record.id, true],
    ])
    expect((await store.unclaimed('wf', 's1', 0))?.id).toBe(before.record.id)

    await store.bind(during.record.id, 'run-2')
    expect((await store.ofInstance('run-2')).map((r) => [r.id, r.joined])).toEqual([
      [during.record.id, undefined],
    ])
    expect((await store.ofInstance('run-1')).map((r) => r.id)).toEqual([origin.record.id])
  })

  it('queued 计数与预览、release 幂等转为 sent（含 agent）与认领窗口、cancel / drop', async () => {
    const AGENT = {
      preset: 'ptc',
      model: { provider: 'acme', model: 'big' },
      fallbacks: [{ kind: 'unsupported' as const }],
    }
    const store = open()
    const first = fire('a', 'queued', { info: '第一条' })
    const second = fire('a', 'queued')
    await store.record('wf', first)
    clock += MINUTE
    await store.record('wf', second)
    await store.record('wf', fire('b', 'queued'))

    expect(await store.queuedCounts()).toEqual([
      { workflow: 'wf', node: 'a', count: 2 },
      { workflow: 'wf', node: 'b', count: 1 },
    ])
    expect((await store.queuedFires('wf', 'a'))[0]?.preview).toBe('第一条')
    expect(await store.sentSince('wf', 'a', clock - 60 * MINUTE)).toBe(2)
    expect(await store.activity('wf', 'a', 0, clock)).toEqual([])

    const sentAt = clock + 2 * 60 * MINUTE
    expect(
      await store.release(first.record.id, 'sent', { session: 's9', agent: AGENT }, sentAt),
    ).toBe(true)
    expect(await store.release(first.record.id, 'sent', { session: 's9' }, sentAt)).toBe(false)
    expect((await store.detail(first.record.id))?.record).toMatchObject({
      outcome: 'sent',
      session: 's9',
      sentAt,
      agent: AGENT,
    })
    expect((await store.unclaimed('wf', 's9', sentAt - 60 * MINUTE))?.id).toBe(first.record.id)

    expect(await store.cancel(second.record.id, '手动取消')).toBe(true)
    expect(await store.cancel(second.record.id, '手动取消')).toBe(false)
    expect(await store.drop('wf', 'b', '关闭')).toBe(1)
    expect(await store.queuedCounts()).toEqual([])
  })
})
