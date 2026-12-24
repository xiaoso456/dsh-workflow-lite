/**
 * 触发器（host）：负责权、调度/排队/限制/停用、实例来源认领、常驻触发源生命周期与配置、HTTP 端点、模型工具、全部暂停、接续触发与总表。
 */

import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunService } from '../../src/host/runs/service.ts'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import { assetsDir } from '../../src/host/store/paths.ts'
import type { DataReady } from '../../src/host/store/readiness.ts'
import { fail, ok } from '../../src/host/store/repoResult.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import { createWorkflowLiteHandler } from '../../src/host/tool/tool.ts'
import type { FinishedRun, RunWatch } from '../../src/host/triggers/after.ts'
import { cardDataDir, cardDir, cardSecretsDir } from '../../src/host/triggers/cardDirs.ts'
import { createFireClaims } from '../../src/host/triggers/claims.ts'
import {
  createTriggerGraphs,
  followWorkflows,
  wakeOnGraphWrites,
} from '../../src/host/triggers/graphs.ts'
import { OwnerLock } from '../../src/host/triggers/owner.ts'
import type { LiveRuntime, LiveSpec, RuntimeEvents } from '../../src/host/triggers/runtime.ts'
import { LATE_MS, TriggerService } from '../../src/host/triggers/service.ts'
import type { SessionPort } from '../../src/host/triggers/sessions.ts'
import { detectShells, systemShell } from '../../src/host/triggers/shells.ts'
import { TriggerStore } from '../../src/host/triggers/store.ts'
import type { RunStatus } from '../../src/shared/runState.ts'
import { sessionTitle } from '../../src/shared/sessionTitle.ts'
import { readTriggerData, settingsOf, withSettings } from '../../src/shared/trigger.ts'
import type {
  SessionChoice,
  TriggerData,
  WorkflowDocument,
  WorkflowSettings,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import type { ChoiceFallback } from '../../src/shared/wire/host.ts'

const MINUTE = 60_000

let dataDir: string
let workspace: string
let repository: Repository
let store: TriggerStore
let database: PluginDatabase
let clock: number
let sent: { session: string; text: string }[]
let opened: { cwd: string; title: string; choice?: SessionChoice; team?: boolean }[]
let openFallbacks: ChoiceFallback[]
let states: Map<string, { status?: RunStatus; at?: number } | null>
let gone: Set<string>
let unavailable: string | null
let listenHost = '127.0.0.1'
let defaultShell = ''
let openError: string | null
let finished: Map<string, FinishedRun[]>
let newest: Map<string, { id: string; status?: RunStatus; at: number }>
let live: { specs: LiveSpec[]; events: RuntimeEvents | undefined; stopped: number }

const validate = (document: WorkflowDocument, workflow: string) =>
  reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 }))

const sessions: SessionPort = {
  unavailable: () => unavailable,
  open: async (input) => {
    if (openError !== null) throw new Error(openError)
    opened.push(input)
    return { session: `s${String(opened.length)}`, fallbacks: openFallbacks }
  },
  send: async (session, text) => {
    if (gone.has(session)) throw new Error('会话不存在')
    sent.push({ session, text })
  },
  prepare: async () => [],
  catalog: async () => ({ presets: [], providers: [], failures: [], modelSelectable: null }),
}

const watch: RunWatch = {
  finished: async (workflow, since, skip) => {
    const all = finished.get(workflow) ?? []
    return {
      runs: all.filter((run) => run.at > since && !skip.has(run.id)).sort((a, b) => a.at - b.at),
      ids: all.map((run) => run.id),
    }
  },
  stateOf: async (instance) => states.get(instance) ?? null,
  newest: async (workflow) => newest.get(workflow) ?? null,
}

async function claim(
  fire: string | undefined,
  instance: string,
  status?: RunStatus,
): Promise<void> {
  await store.bind(fire ?? '', instance)
  states.set(instance, status === undefined ? {} : { status, at: clock })
}

function service(
  pid = 100,
  alive: (pid: number) => boolean = () => true,
  ready?: DataReady,
): TriggerService {
  return new TriggerService({
    dataDir: () => dataDir,
    ...(ready === undefined ? {} : { ready }),
    store,
    graphs: createTriggerGraphs(repository),
    sessions,
    now: () => clock,
    listen: () => ({ host: listenHost, port: 3791 }),
    defaultShell: () => defaultShell,
    runs: watch,
    lock: new OwnerLock({ database, now: () => clock, pid, alive }),
    runtime: (events): LiveRuntime => {
      live.events = events
      return {
        sync: async (specs) => {
          live.specs = [...specs]
        },
        stopAll: async () => {
          live.specs = []
          live.stopped += 1
        },
      }
    },
  })
}

async function saveGraph(
  name: string,
  data: Partial<TriggerData> = {},
  runState = true,
  choice: SessionChoice & Pick<WorkflowSettings, 'mode'> = {},
): Promise<void> {
  const settings = { ...(runState ? { runState: true as const } : {}), ...choice }
  const existing = await repository.load(name)
  const card = existing.exists
    ? existing.document?.nodes.find((node) => node.id === 'tick')
    : undefined
  const kept = card === undefined ? {} : settingsOf(readTriggerData(card.data))
  const fresh = readTriggerData({
    label: '巡检',
    source: { kind: 'schedule', schedule: { kind: 'every', seconds: 1800 } },
    ...data,
  })
  const document: WorkflowDocument = {
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
    nodes: [
      {
        id: 'tick',
        type: 'wfTrigger',
        position: { x: 0, y: 0 },
        data: withSettings(fresh, { ...kept, ...settingsOf(fresh) }),
      },
      { id: 'work', type: 'wfNode', position: { x: 300, y: 0 }, data: { prompt: '干活' } },
    ],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  if (!existing.exists) await repository.create(name)
  const base = (await repository.load(name)).hash
  const saved = await repository.save(name, document, { baseHash: base as string })
  expect(saved.ok).toBe(true)
}

async function cardData(id: string): Promise<Record<string, unknown> | undefined> {
  return (await repository.load('patrol')).document?.nodes.find((node) => node.id === id)?.data as
    | Record<string, unknown>
    | undefined
}

function workflowKey(name: string): string {
  const key = repository.workflowByName(name)?.id
  if (key === undefined) throw new Error(`工作流 ${name} 没有 ID`)
  return key
}

async function own(triggers: TriggerService): Promise<void> {
  await triggers.tick()
  await triggers.tick()
}

async function ready(data: Partial<TriggerData> = {}): Promise<TriggerService> {
  await saveGraph('patrol', data)
  const triggers = service()
  const on = await triggers.set('patrol', 'tick', { enabled: true, workspace })
  expect(on.ok).toBe(true)
  await own(triggers)
  return triggers
}

async function lastSent(triggers: TriggerService): Promise<string | undefined> {
  return (await triggers.history('patrol')).find((record) => record.outcome === 'sent')?.id
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-triggers-'))
  listenHost = '127.0.0.1'
  defaultShell = ''
  workspace = join(dataDir, 'ws')
  await mkdir(workspace)
  database = new PluginDatabase(() => join(dataDir, DATABASE_FILE))
  const workflows = createRepository({ dataDir, validate })
  store = new TriggerStore(workflows, database)
  repository = followWorkflows(workflows, store)
  await repository.ensureLayout()
  clock = new Date(2026, 10, 12, 9, 0).getTime()
  sent = []
  opened = []
  openFallbacks = []
  states = new Map()
  gone = new Set()
  unavailable = null
  openError = null
  live = { specs: [], events: undefined, stopped: 0 }
  finished = new Map()
  newest = new Map()
})

afterEach(async () => {
  database.close()
  await rm(dataDir, { recursive: true, force: true })
})

describe('开关、负责权与工作流标识', () => {
  it('开启前需先选有效工作区或固定会话', async () => {
    await saveGraph('patrol')
    const triggers = service(100)
    expect((await triggers.set('patrol', 'tick', { enabled: true })).ok).toBe(false)
    expect((await triggers.set('patrol', 'tick', { workspace: join(dataDir, 'nope') })).ok).toBe(
      false,
    )

    await saveGraph('fixed', { launch: { session: 'fixed' } })
    expect((await triggers.set('fixed', 'tick', { enabled: true })).ok).toBe(false)
    expect((await triggers.set('fixed', 'tick', { enabled: true, session: 'chat' })).ok).toBe(true)
  })

  it('他进程持锁显示 elsewhere 并于退出后接管，无会话服务让出负责权', async () => {
    await saveGraph('patrol')
    const other = service(1)
    const here = service(2)
    await own(other)
    await here.set('patrol', 'tick', { enabled: true, workspace })
    await other.tick()
    expect((await here.list('patrol')).triggers[0]?.state).toBe('elsewhere')
    expect((await other.list('patrol')).triggers[0]?.state).toBe('waiting')

    await other.stop()
    clock += 31 * MINUTE
    await own(here)
    expect(sent).toHaveLength(1)

    unavailable = '没有会话服务'
    await own(here)
    expect((await here.list('patrol')).owner).toBeUndefined()
    expect((await here.list('patrol')).triggers[0]).toMatchObject({
      state: 'unavailable',
      problem: unavailable,
    })
  })

  it('数据没准备好时不触发、不争负责权，好了之后下一轮照常', async () => {
    await saveGraph('patrol')
    let usable = false
    const ready: DataReady = async () => (usable ? ok(null) : fail('io_error', '读不了'))
    const triggers = service(100, () => true, ready)
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    clock += 31 * MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(0)
    expect((await triggers.list('patrol')).owner).toBeUndefined()

    usable = true
    await own(triggers)
    clock += 31 * MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(1)
  })

  it('开启中改规则立即重算 next；非法表达式记 invalid 不触发', async () => {
    await saveGraph('patrol')
    const triggers = service()
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    await own(triggers)
    clock += 10 * MINUTE
    expect((await triggers.list('patrol')).triggers[0]?.next).toBe(clock + 20 * MINUTE)

    await saveGraph('patrol', {
      source: { kind: 'schedule', schedule: { kind: 'every', seconds: 7200 } },
    })
    expect((await triggers.list('patrol')).triggers[0]?.next).toBe(clock + 120 * MINUTE)

    await saveGraph('bad', {
      workspace,
      enabled: true,
      source: { kind: 'schedule', schedule: { kind: 'cron', expression: '0 25 * * *' } },
    })
    clock += 24 * 60 * MINUTE
    await triggers.tick()
    expect((await triggers.list('bad')).triggers[0]).toMatchObject({ state: 'invalid' })
    expect(sent).toEqual([])
  })

  it('改名保留 ID 且不改写 trigger_fires，删除联动清库', async () => {
    await saveGraph('patrol')
    const workflowId = workflowKey('patrol')
    const triggers = service()
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    await own(triggers)

    const fired = await triggers.fireNow({ workflow: 'patrol', node: 'tick' })
    if (!fired.ok) throw new Error('没触发')

    // 改名时数据库里的 workflow ID 列不能被更新，且记录与运行归属跟随新名字
    const SQLite = process.getBuiltinModule('node:sqlite').DatabaseSync
    const raw = new SQLite(join(dataDir, DATABASE_FILE))
    try {
      raw.exec(`CREATE TRIGGER no_rename BEFORE UPDATE OF workflow ON trigger_fires
        BEGIN SELECT RAISE(ABORT, 'unexpected workflow rewrite'); END`)
      expect((await repository.rename('patrol', 'watch')).ok).toBe(true)
      expect(
        (
          raw.prepare('SELECT workflow FROM trigger_fires WHERE id = ?').get(fired.result.id) as {
            workflow: string
          }
        ).workflow,
      ).toBe(workflowId)
    } finally {
      raw.close()
    }
    expect(Object.keys(store.runs.all())).toEqual([workflowId])
    expect(await triggers.history('watch', 'tick')).toMatchObject([
      { id: fired.result.id, workflow: 'watch' },
    ])

    await repository.remove('watch')
    expect(await triggers.history('watch', 'tick')).toEqual([])
    await triggers.tick()
    expect(store.runs.all()).toEqual({})
  })
})

describe('到点触发、重叠控制与流控', () => {
  it('到点新建会话（标题/choice 优先级与 fallbacks），last 复用及失效重建', async () => {
    await saveGraph(
      'patrol',
      {
        note: '只看 src/',
        launch: {
          session: 'last',
          overlap: 'parallel',
          model: { provider: 'acme', model: 'small' },
          permission: 'read-only',
        },
      },
      true,
      {
        preset: 'minimal',
        model: { provider: 'acme', model: 'big', effort: 'high' },
        permission: 'workspace-write',
      },
    )
    const triggers = service()
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    await own(triggers)
    openFallbacks = [{ kind: 'unsupported' }]

    const start = clock
    clock += 30 * MINUTE
    await triggers.tick()
    expect(opened).toEqual([
      {
        cwd: workspace,
        title: sessionTitle('patrol', '巡检', new Date(clock)),
        choice: {
          preset: 'minimal',
          model: { provider: 'acme', model: 'small' },
          permission: 'read-only',
        },
      },
    ])
    expect((await triggers.list('patrol')).triggers[0]).toMatchObject({
      state: 'waiting',
      next: start + 60 * MINUTE,
      workflowChoice: {
        preset: 'minimal',
        model: { provider: 'acme', model: 'big', effort: 'high' },
        permission: 'workspace-write',
      },
    })
    expect((await triggers.history('patrol'))[0]?.agent).toMatchObject({
      fallbacks: [{ kind: 'unsupported' }],
    })

    // 同一刻再 tick 不重发；下一次复用 s1，s1 没了新建 s2
    await triggers.tick()
    expect(sent).toHaveLength(1)
    clock += 30 * MINUTE
    await triggers.tick()
    gone.add('s1')
    clock += 30 * MINUTE
    await triggers.tick()
    expect(sent.map((item) => item.session)).toEqual(['s1', 's1', 's2'])
  })

  it('执行方式是 Agent 团队的工作流新建会话时要求打开团队模式', async () => {
    await saveGraph('patrol', {}, true, { mode: 'team' })
    const triggers = service()
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    await own(triggers)
    clock += 30 * MINUTE
    await triggers.tick()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.team).toBe(true)
  })

  it('queue 重叠排队、队列满跳过、取消与 waive 放行', async () => {
    const triggers = await ready({ launch: { overlap: 'queue', queueMax: 2 } })
    clock += 30 * MINUTE
    await triggers.tick()
    const firstFire = await lastSent(triggers)
    await claim(firstFire, 'r1', 'waiting')

    for (let i = 0; i < 3; i += 1) {
      clock += 30 * MINUTE
      await triggers.tick()
    }
    expect(sent).toHaveLength(1)
    const [full, q2, q1] = await triggers.history('patrol')
    expect(full).toMatchObject({ outcome: 'skipped', reason: expect.stringContaining('排满了') })
    expect([q1?.outcome, q2?.outcome]).toEqual(['queued', 'queued'])
    expect((await triggers.list('patrol')).triggers[0]?.queued).toBe(2)

    expect((await triggers.cancelQueued(q2?.id ?? '')).ok).toBe(true)
    expect((await triggers.cancelQueued(q2?.id ?? '')).ok).toBe(false)
    await triggers.waive('patrol', 'tick')
    await triggers.tick()
    expect(sent).toHaveLength(2)
    expect(sent[1]?.text).toContain(`fire=${q1?.id ?? ''}`)
  })

  it('skip 重叠下 decline 解除阻塞；缺 runState 对 skip/queue 标 invalid，parallel 不受影响', async () => {
    const triggers = await ready({ launch: { overlap: 'skip' } })
    clock += 30 * MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(1)

    clock += 30 * MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(1)
    await store.decline((await lastSent(triggers)) ?? '', '不需要')

    clock += 30 * MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(2)

    await saveGraph('patrol', {}, false)
    expect((await triggers.list('patrol')).triggers[0]?.state).toBe('invalid')
    await saveGraph('patrol', { launch: { overlap: 'parallel' } }, false)
    expect((await triggers.set('patrol', 'tick', { enabled: true })).ok).toBe(true)
  })

  it('catchUp 错失后补发一次；缺省不补只记一条跳过', async () => {
    const catchTriggers = await ready({ launch: { catchUp: true } })
    await catchTriggers.stop()
    clock += 10 * 60 * MINUTE
    const resumed = service(101)
    await own(resumed)
    expect(sent).toHaveLength(1)
    await resumed.stop()

    await saveGraph('patrol', { launch: {} })
    clock += 10 * 60 * MINUTE + LATE_MS
    const missed = service(102)
    await own(missed)
    expect((await missed.history('patrol'))[0]?.outcome).toBe('skipped')
  })

  it('maxPerHour（含 0 不限）、连续 3 次失败自动停用（成功重置）与不可编译计入失败', async () => {
    const rateTriggers = await ready({
      source: { kind: 'schedule', schedule: { kind: 'every', seconds: 600 } },
      launch: { maxPerHour: 2, overlap: 'parallel' },
    })
    for (let i = 0; i < 3; i += 1) {
      clock += 10 * MINUTE
      await rateTriggers.tick()
    }
    expect((await rateTriggers.history('patrol')).map((f) => f.outcome)).toEqual([
      'skipped',
      'sent',
      'sent',
    ])

    openError = '工作区不见了'
    await saveGraph('patrol', {
      source: { kind: 'schedule', schedule: { kind: 'every', seconds: 60 } },
      launch: { maxPerHour: 0, maxFailures: 3, overlap: 'parallel' },
    })
    clock += 2 * MINUTE
    await rateTriggers.tick()
    clock += 2 * MINUTE
    await rateTriggers.tick()
    openError = null
    clock += 2 * MINUTE
    await rateTriggers.tick() // 成功一次重置计数

    openError = '工作区不见了'
    for (let i = 0; i < 3; i += 1) {
      clock += 2 * MINUTE
      await rateTriggers.tick()
    }
    expect((await rateTriggers.list('patrol')).triggers[0]).toMatchObject({
      enabled: true,
      state: 'stopped',
      problem: expect.stringContaining('连续 3 次失败'),
    })
  })
})

describe('立即触发一次、来源认领与关联实例', () => {
  it('fireNow 缺工作区报错、detail 长度裁剪与路径穿越防护', async () => {
    await saveGraph('patrol')
    const triggers = service()
    const noWs = await triggers.fireNow({ workflow: 'patrol', node: 'tick' })
    expect(noWs.ok && noWs.result).toMatchObject({ outcome: 'failed' })

    await triggers.set('patrol', 'tick', { workspace })
    const longFire = await triggers.fireNow({
      workflow: 'patrol',
      node: 'tick',
      info: 'x'.repeat(20_500),
    })
    if (!longFire.ok) throw new Error('failed')
    expect((await triggers.detail(longFire.result.id)).info).toHaveLength(20_000)
    expect(await triggers.detail('../state')).toEqual({})
  })

  it('compile 显式 ID 认领、decline 后重认领及同实例后续触发记为 joined', async () => {
    await saveGraph('patrol', {
      note: '只看 src/',
      launch: { session: 'last', overlap: 'parallel' },
    })
    const runs = new RunService({
      dataDir: () => dataDir,
      validate,
      origins: createFireClaims(store, () => clock),
    })
    const run = createWorkflowLiteHandler({
      repository,
      dataDir: () => dataDir,
      maxResultBytes: () => 262_144,
      runs,
    })
    const triggers = service()
    await triggers.set('patrol', 'tick', { workspace })

    const declinedFire = await triggers.fireNow({ workflow: 'patrol', node: 'tick', info: '忽略' })
    if (!declinedFire.ok) throw new Error('failed')
    await triggers.decline(declinedFire.result.id, '无事发生')

    clock += MINUTE
    const f2 = await triggers.fireNow({ workflow: 'patrol', node: 'tick', info: '真实触发' })
    if (!f2.ok) throw new Error('failed')
    const workflowId = workflowKey('patrol')
    expect((await repository.rename('patrol', 'guard')).ok).toBe(true)

    const compiled = (await run(
      { action: 'compile', workflow_id: workflowId },
      { agent: { session: { header: { id: 's1', cwd: workspace } } } },
    )) as { instance?: string }
    const runId = compiled.instance as string
    const viewOutcome = await runs.view(runId, undefined)
    if (!viewOutcome.ok || 'unchanged' in viewOutcome.result) throw new Error('view failed')
    expect(viewOutcome.result.origin).toMatchObject({
      channel: 'now',
      trigger: { id: 'tick', name: '巡检' },
      info: '真实触发',
    })

    // 同一运行实例稍后再次被触发并执行时记为 joined
    clock = Date.now() + MINUTE
    const f3 = await triggers.fireNow({ workflow: 'guard', node: 'tick' })
    if (!f3.ok) throw new Error('failed')
    await run(
      { action: 'state', status: 'running' },
      { agent: { session: { header: { id: 's1', cwd: workspace } } } },
    )
    expect((await triggers.ofInstance(runId)).map((f) => [f.id, f.joined === true])).toEqual([
      [f2.result.id, false],
      [f3.result.id, true],
    ])
  })
})

describe('常驻触发源（目录、Shell、监听、HTTP）', () => {
  const COMMAND = 'node "{workflow}/triggers/tail-log.mjs" app.log'
  const ref = () => ({ workflow: workflowKey('patrol'), node: 'tick', kind: 'listen' }) as const

  it('命令目录环境变量与 cwd 变量展开、shell 优先级与校验', async () => {
    const bin = join(dataDir, 'bin')
    await mkdir(bin)
    const pwsh = join(bin, 'pwsh.exe')
    const bash = join(bin, 'bash')
    await writeFile(pwsh, '')
    await writeFile(bash, '')

    await saveGraph('patrol', { source: { kind: 'listen', command: COMMAND } })
    const triggers = service()
    await triggers.set('patrol', 'tick', { workspace, enabled: true })
    await own(triggers)

    const dir = assetsDir(dataDir, 'patrol')
    expect((await stat(cardDataDir(dir, 'tick'))).isDirectory()).toBe(true)
    expect((await stat(cardSecretsDir(dir, 'tick'))).isDirectory()).toBe(true)
    expect(live.specs[0]).toMatchObject({
      command: COMMAND.replace('{workflow}', dir.replace(/\\/gu, '/')),
      env: { WORKFLOW_DIR: dir, TRIGGER_WORKSPACE: workspace },
    })

    await triggers.set('patrol', 'tick', { cwd: '{workspace}/logs', shell: pwsh })
    await triggers.tick()
    expect(live.specs[0]).toMatchObject({
      cwd: `${workspace.replace(/\\/gu, '/')}/logs`,
      shell: pwsh,
    })

    defaultShell = bash
    await triggers.set('patrol', 'tick', { shell: '' })
    await triggers.tick()
    expect(live.specs[0]?.shell).toBe(bash)
    expect((await triggers.set('patrol', 'tick', { shell: 'pwsh' })).ok).toBe(false)
    const { fallback } = await triggers.shells()
    expect(fallback.path.length).toBeGreaterThan(0)
    void systemShell
    void detectShells
  })

  it('监听事件投递、大背景写文件、十分钟合并跳过日志、连续失败/healthy 重置与失权停机', async () => {
    await saveGraph('patrol', {
      source: { kind: 'listen', command: 'node w.mjs' },
      note: '检查模块',
      launch: { maxPerHour: 1, overlap: 'parallel' },
    })
    const triggers = service()
    await triggers.set('patrol', 'tick', { workspace, enabled: true })
    await own(triggers)

    const long = `${'x'.repeat(5000)}END`
    live.events?.deliver(ref(), { info: long, count: 2 })
    await triggers.settled()
    expect(sent[0]?.text).not.toContain('END')
    const filePath = /全文在 `([^`]+)`/u.exec(sent[0]?.text ?? '')?.[1] ?? ''
    expect(await readFile(filePath, 'utf8')).toBe(long)

    live.events?.deliver(ref(), { info: 'drop-1', count: 1 })
    live.events?.deliver(ref(), { info: 'drop-2', count: 1 })
    await triggers.settled()
    expect((await triggers.history('patrol')).map((f) => f.outcome)).toEqual(['skipped', 'sent'])

    live.events?.failed(ref(), 'exit 1')
    live.events?.failed(ref(), 'exit 1')
    live.events?.healthy(ref())
    live.events?.failed(ref(), 'exit 1')
    await triggers.settled()
    expect((await triggers.list('patrol')).triggers[0]?.enabled).toBe(true)

    live.events?.failed(ref(), 'exit 1')
    live.events?.failed(ref(), '找不到命令')
    await triggers.settled()
    await triggers.tick()
    expect((await triggers.list('patrol')).triggers[0]).toMatchObject({
      state: 'stopped',
      problem: '连续 3 次失败：找不到命令',
    })
    expect(live.specs).toEqual([])
  })

  it('HTTP 端点生成/换令牌/免令牌、重名冲突校检与 httpStatus 状态机', async () => {
    await saveGraph('patrol', { source: { kind: 'http' } })
    await saveGraph('other', { source: { kind: 'http' } })
    const triggers = service()
    await triggers.set('patrol', 'tick', { workspace, enabled: true })
    await own(triggers)
    const tok1 = (await triggers.list('patrol')).triggers[0]?.url
    expect(tok1).toBe('http://127.0.0.1:3791/trigger/patrol')

    await triggers.set('patrol', 'tick', { resetToken: true, noToken: true })
    await triggers.tick()
    expect(live.specs[0]?.hook).toEqual({ id: 'patrol', token: null })

    expect((await triggers.set('other', 'tick', { hook: 'patrol' })).ok).toBe(false)
    expect((await triggers.set('patrol', 'tick', { token: 'short' })).ok).toBe(false)
    expect((await triggers.endpoint('patrol', 'tick')).taken).toEqual([])

    expect(await triggers.httpStatus()).toEqual({ state: 'idle' })
    await store.runs.writeLive({
      pid: 100,
      sources: { [workflowKey('patrol')]: { tick: { state: 'running', since: clock } } },
      port: { kind: 'open', port: 3791, host: '192.168.1.20' },
    })
    expect(await triggers.httpStatus()).toMatchObject({ state: 'open', port: 3791 })
    expect((await triggers.list('patrol')).triggers[0]?.state).toBe('listening')
    await store.runs.writeLive({ pid: 999, sources: {}, port: { kind: 'closed' } })
    expect(await triggers.httpStatus()).toEqual({ state: 'idle' })
  })
})

describe('模型触发工具、全部暂停、接续触发与总表', () => {
  it('write_trigger/read/decline/trigger_queue/test_trigger（含 watch.mjs 铺设与 script retest 跟踪）', async () => {
    await saveGraph('patrol')
    await repository.create('上游')
    const triggers = service()
    const run = createWorkflowLiteHandler({
      repository,
      dataDir: () => dataDir,
      maxResultBytes: () => 262_144,
      triggers,
    })

    const kit = join(assetsDir(dataDir, 'patrol'), 'triggers', 'watch.mjs')
    const shipped = await readFile(
      fileURLToPath(new URL('../../skills/workflow-trigger/kit/watch.mjs', import.meta.url)),
      'utf8',
    )
    const created = (await run({
      action: 'write_trigger',
      workflow: 'patrol',
      trigger: {
        label: '检查',
        source: {
          kind: 'schedule',
          schedule: { kind: 'every', seconds: 60 },
          check: { command: 'node check.mjs' },
        },
        condition: '有报错才做',
      },
      local: { workspace, enabled: true },
    })) as { trigger: { id: string }; local?: { retest?: string } }
    const cardId = created.trigger.id
    expect(await readFile(kit, 'utf8')).toBe(shipped)
    expect(created.local?.retest).toContain('还没用 test_trigger 试过')

    const cDir = cardDir(assetsDir(dataDir, 'patrol'), cardId)
    const script = join(cDir, 'check.mjs')
    await mkdir(cDir, { recursive: true })
    await writeFile(script, "console.log('::trigger:: 有新提交')\n")
    expect(
      await run({ action: 'test_trigger', workflow: 'patrol', node: cardId, workspace }),
    ).toMatchObject({ info: '有新提交' })
    const read1 = (await run({ action: 'read', workflow: 'patrol', node: cardId })) as {
      local: { retest?: string }
    }
    expect(read1.local.retest).toBeUndefined()

    const later = new Date(Date.now() + 5000)
    await mkdir(cardDataDir(assetsDir(dataDir, 'patrol'), cardId), { recursive: true })
    await writeFile(join(cardDataDir(assetsDir(dataDir, 'patrol'), cardId), 'seen.json'), '[]')
    await utimes(join(cardDataDir(assetsDir(dataDir, 'patrol'), cardId), 'seen.json'), later, later)
    expect(
      (
        (await run({ action: 'read', workflow: 'patrol', node: cardId })) as {
          local: { retest?: string }
        }
      ).local.retest,
    ).toBeUndefined()
    await utimes(script, later, later)
    expect(
      (
        (await run({ action: 'read', workflow: 'patrol', node: cardId })) as {
          local: { retest?: string }
        }
      ).local.retest,
    ).toContain('check.mjs')

    // after 自动转成 workflow ID；decline 工具与已绑定后拒绝 decline
    await run({
      action: 'write_trigger',
      workflow: 'patrol',
      node: cardId,
      trigger: { source: { kind: 'after', workflow: '上游', when: 'failed' } },
    })
    expect((await cardData(cardId))?.source).toEqual({
      kind: 'after',
      workflow: workflowKey('上游'),
      when: 'failed',
    })

    const f = await triggers.fireNow({ workflow: 'patrol', node: cardId })
    if (!f.ok) throw new Error('failed')
    expect(await run({ action: 'decline', fire: f.result.id, reason: '不用' })).toMatchObject({
      declined: f.result.id,
    })
    await store.bind(f.result.id, 'run-1')
    expect((await triggers.decline(f.result.id, '晚了')).ok).toBe(false)
  })

  it('read / list 带上连续失败、最近失败、生效的会话设置与整个工作流的触发记录', async () => {
    const triggers = await ready({
      source: { kind: 'schedule', schedule: { kind: 'every', seconds: 60 } },
      launch: { overlap: 'parallel', maxFailures: 3, preset: 'card-preset' },
    })
    await saveGraph(
      'patrol',
      {
        source: { kind: 'schedule', schedule: { kind: 'every', seconds: 60 } },
        launch: { overlap: 'parallel', maxFailures: 3, preset: 'card-preset' },
      },
      true,
      { model: { provider: 'acme', model: 'big' }, permission: 'workspace-write' },
    )
    const run = createWorkflowLiteHandler({
      repository,
      dataDir: () => dataDir,
      maxResultBytes: () => 262_144,
      triggers,
    })
    openError = '工作区不见了'
    clock += 2 * MINUTE
    await triggers.tick()
    clock += 2 * MINUTE
    await triggers.tick()

    const read = (await run({
      action: 'read',
      workflow: 'patrol',
      node: 'tick',
      include: ['history', 'output'],
      output_filter: 'fail',
    })) as {
      local: Record<string, unknown>
      history: { outcome: string; reason?: string }[]
      outputCounts?: unknown
    }
    expect(read.local).toMatchObject({
      state: 'waiting',
      failures: 2,
      lastFailure: expect.any(String),
      choice: {
        preset: 'card-preset',
        model: { provider: 'acme', model: 'big' },
        permission: 'workspace-write',
      },
    })
    expect(read.history[0]).toMatchObject({ outcome: 'failed', reason: expect.any(String) })
    expect(read.outputCounts).toEqual({ all: 0, met: 0, fail: 0 })

    // 只有最新几次带行；更早的按编号读，连带重复、截断与 [err]
    const first = store.outputs.runStart(workflowKey('patrol'), 'tick', clock)
    store.outputs.append(
      first,
      [
        { at: clock, stream: 'out', text: '第一次' },
        { at: clock, stream: 'out', text: '同一行' },
        { at: clock, stream: 'out', text: '同一行' },
        { at: clock, stream: 'out', text: 'x'.repeat(5000) },
        { at: clock, stream: 'err', text: '坏了' },
      ],
      300,
    )
    for (let i = 1; i < 5; i += 1) {
      store.outputs.check(
        workflowKey('patrol'),
        'tick',
        { at: clock + i, verdict: 'fail', code: 1, ms: 5, out: `第 ${i + 1} 次`, err: '' },
        300,
      )
    }
    const outputs = (await run({
      action: 'read',
      workflow: 'patrol',
      node: 'tick',
      include: ['output'],
    })) as { output: { id: number; lines?: string[]; preview?: string }[] }
    expect(outputs.output).toHaveLength(5)
    const oldest = outputs.output[4]
    expect(oldest?.lines).toBeUndefined()
    expect(oldest?.preview).toEqual(expect.any(String))
    const entry = (await run({
      action: 'read',
      workflow: 'patrol',
      node: 'tick',
      output_entry: oldest?.id,
    })) as { outputEntry: { total: number; lines: string[]; omitted?: number } }
    expect(entry.outputEntry.total).toBe(4)
    expect(entry.outputEntry.omitted).toBeUndefined()
    expect(entry.outputEntry.lines[0]).toBe('第一次')
    expect(entry.outputEntry.lines[1]).toBe('同一行（×2）')
    expect(entry.outputEntry.lines[2]).toMatch(/^x+…（截断，原 5000 字节）$/)
    expect(entry.outputEntry.lines[3]).toBe('[err] 坏了')
    expect(
      (
        (await run({ action: 'read', workflow: 'patrol', node: 'tick', output_entry: 99_999 })) as {
          outputEntry: { missing?: string }
        }
      ).outputEntry.missing,
    ).toContain('没有这一次的输出')

    const listed = (await run({ action: 'list' })) as {
      triggers: { cards: Record<string, unknown>[] }
    }
    expect(listed.triggers.cards[0]).toMatchObject({
      failures: 2,
      lastFailure: expect.any(String),
      last: { outcome: 'failed', reason: expect.any(String) },
    })

    const index = (await run({
      action: 'read',
      workflow: 'patrol',
      include: ['history'],
      limit: 1,
    })) as { triggers: Record<string, unknown>[]; triggerHistory: Record<string, unknown>[] }
    expect(index.triggers[0]).toMatchObject({ failures: 2 })
    expect(index.triggerHistory).toHaveLength(1)
    expect(index.triggerHistory[0]).toMatchObject({ node: 'tick', name: '巡检', outcome: 'failed' })

    // 发出去一次清零
    openError = null
    clock += 2 * MINUTE
    await triggers.tick()
    const after = (await run({ action: 'read', workflow: 'patrol', node: 'tick' })) as {
      local: Record<string, unknown>
    }
    expect(after.local.failures).toBeUndefined()
  })

  it('全部暂停停下触发且恢复后不补；接续触发追踪上游改名与结果过滤', async () => {
    await repository.create('build')
    await repository.save(
      'build',
      {
        nodes: [{ id: 'b', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: '构建' } }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        settings: { runState: true },
      },
      { baseHash: (await repository.load('build')).hash as string },
    )
    const buildId = workflowKey('build')

    await saveGraph('patrol', { source: { kind: 'after', workflow: buildId, when: 'failed' } })
    const triggers = service()
    await triggers.set('patrol', 'tick', { enabled: true, workspace })
    await own(triggers)

    expect(await triggers.pause(true)).toEqual({ paused: clock })
    finished.set(buildId, [
      {
        id: 'r-paused',
        status: 'failed',
        at: clock + 1,
        goal: 'g',
        cwd: workspace,
        statePath: 's',
        done: 0,
        total: 1,
      },
    ])
    clock += MINUTE
    await triggers.tick()
    expect(sent).toEqual([])
    expect(await triggers.pause(false)).toEqual({})
    await triggers.tick()
    expect(sent).toEqual([]) // 暂停期间结束的恢复后不补

    expect((await repository.rename('build', 'assemble')).ok).toBe(true)
    finished.set(buildId, [
      ...(finished.get(buildId) ?? []),
      {
        id: 'r-done',
        status: 'done',
        at: clock + 1,
        goal: 'g',
        cwd: workspace,
        statePath: 's',
        done: 1,
        total: 1,
      },
      {
        id: 'r-fail',
        status: 'failed',
        at: clock + 2,
        goal: 'g',
        cwd: workspace,
        statePath: 's',
        done: 0,
        total: 1,
      },
    ])
    clock += MINUTE
    await triggers.tick()
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).toContain('工作流「assemble」的实例 r-fail')
  })

  it('「触发」页总表排序与 wakeOnGraphWrites 存图唤醒', async () => {
    const triggers = service()
    await saveGraph('patrol')
    await saveGraph('alpha', { label: '早报' })
    expect((await triggers.all()).triggers.map((e) => [e.workflow, e.name])).toEqual([
      ['alpha', '早报'],
      ['patrol', '巡检'],
    ])
    let woken = 0
    const watched = wakeOnGraphWrites(repository, () => {
      woken += 1
    })
    await watched.setTags('alpha', ['x'])
    expect(woken).toBe(0)
    await watched.writeTriggerSettings('alpha', 'tick', { enabled: true })
    expect(woken).toBe(1)
  })
})
