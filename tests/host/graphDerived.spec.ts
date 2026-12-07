/**
 * 派生图的 RPC 面：list 追加、load 现场生成并应用布局、save 只存布局、delete 拒绝、
 * run/start 拒绝、触发器拒绝、暂停 / 继续。
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { displayTargets } from '../../src/client/app/useDisplayStats.ts'
import { runSpans } from '../../src/client/model/runSpans.ts'
import { deriveDocument } from '../../src/host/deriveGraph.ts'
import type { FollowIndex, FollowTask } from '../../src/host/followTasks.ts'
import { compileWorkflow } from '../../src/host/plan.ts'
import {
  PROJECTION_VERSION,
  readProjection,
  SIGNALS_REV,
  saveProjection,
} from '../../src/host/projections.ts'
import { dispatchFollow } from '../../src/host/rpc/follow.ts'
import { dispatchGraph } from '../../src/host/rpc/graph.ts'
import { dispatchPack } from '../../src/host/rpc/pack.ts'
import { dispatchPlan } from '../../src/host/rpc/plan.ts'
import { dispatchRun, resetRestoreThrottle } from '../../src/host/rpc/run.ts'
import type { RpcDeps } from '../../src/host/rpc/shared.ts'
import { DerivedRuns, derivedId } from '../../src/host/runs/derived.ts'
import { RunService } from '../../src/host/runs/service.ts'
import { ensureDerived, followPatch } from '../../src/host/specruneTask.ts'
import { readDerivedSettings, saveDerivedSettings } from '../../src/host/store/derivedSettings.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import type { WorkflowTrigger } from '../../src/host/triggers/graphs.ts'
import type { FireInput } from '../../src/host/triggers/launcher.ts'
import { Launcher, SKIP_FOLLOW } from '../../src/host/triggers/launcher.ts'
import type { RunEnds } from '../../src/host/triggers/runEnd.ts'
import type { TriggerRun } from '../../src/host/triggers/runRecords.ts'
import type { SessionPort } from '../../src/host/triggers/sessions.ts'
import type { TriggerStore } from '../../src/host/triggers/store.ts'
import { clearSessionCache } from '../../src/host/workflowSteps.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { isResource, isStep } from '../../src/shared/model.ts'
import { runCursor } from '../../src/shared/runCursor.ts'
import { takenEdges } from '../../src/shared/runState.ts'
import type { WorkflowDocument, WorkflowSettings } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

let dataDir: string
let taskDir: string
let repository: Repository
let index: FollowIndex
let derived: DerivedRuns

/** 图里的非资源节点（任务占位 + 步骤）：用来断言「哪些算步骤」。 */
const tasksOnly = (doc: WorkflowDocument): string[] =>
  doc.nodes.filter((node) => !isResource(node)).map((node) => node.id)

const followTask = (): FollowTask => ({
  name: '演示任务',
  fact: {
    taskRef: '.specrune/tasks/12-01-demo',
    taskDir,
    repoRoot: taskDir,
    title: '演示任务',
    status: 'in_progress',
    phase: 'execute',
    stale: false,
  },
  steps: [
    { id: '1.1', title: '需求' },
    { id: '2.1', title: '实施' },
  ],
  nodeCount: 2,
  updatedAt: 1,
  archived: false,
  workspace: taskDir,
})

const makeDeps = (
  overrides: Partial<Record<string, unknown>> = {},
  /** `sessions.running()` 的返回值（派生图顶栏按钮的启用条件）。 */
  runningNow = false,
): RpcDeps => {
  const sessions = {
    stops: [] as string[],
    sends: [] as { session: string; text: string }[],
    async stop(session: string) {
      sessions.stops.push(session)
    },
    async send(session: string, text: string) {
      sessions.sends.push({ session, text })
    },
    async running() {
      return runningNow
    },
  }
  return {
    repository,
    dataDir: () => dataDir,
    limits: () => ({ maxNodes: 200, saveDebounceMs: 400 }),
    runs: {
      start: async () => ({ ok: true, result: { instance: { id: 'i' }, prompt: 'p' } }),
      list: async () => [],
      currentOf: async () => undefined,
      remove: async () => ({ ok: false, error: { code: 'not_found', message: '不存在' } }),
    },
    derived,
    triggers: {},
    sessions,
    follow: { index: async () => index },
    sessionQuery: () => ({
      readSession: async () => [
        {
          type: 'tool/call',
          data: { name: 'bash', arguments: '{"command":"specrune task start 12-01-demo"}' },
        },
        {
          type: 'tool/call',
          data: {
            name: 'bash',
            arguments: '{"command":"specrune context --mode phase --step 2.1"}',
          },
        },
      ],
    }),
    config: { port: () => undefined, live: {} },
    pack: { skillsRoot: '', plugin: '' },
    ...overrides,
  } as unknown as RpcDeps
}

beforeEach(async () => {
  resetRestoreThrottle()
  // 恢复旧投影会读会话（补时间）：会话事件缓存的 key 只有 sessionId，跨用例必须清掉，
  // 否则上一个用例的事件会串到下一个用例的同名会话。
  clearSessionCache()
  dataDir = await mkdtemp(join(tmpdir(), 'wl-graph-data-'))
  taskDir = await mkdtemp(join(tmpdir(), 'wl-graph-task-'))
  await mkdir(join(taskDir, 'nested'), { recursive: true })
  await writeFile(join(taskDir, 'prd.md'), '# prd\n')
  repository = createRepository({ dataDir })
  derived = new DerivedRuns()
  await repository.ensureLayout()
  await repository.create('我的图')
  const task = followTask()
  index = { tasks: [task], byName: new Map([[task.name, task]]) }
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
  await rm(taskDir, { recursive: true, force: true })
})

describe('graph/list', () => {
  it('文件图照旧，派生图追加在后面（带 source / workspace）', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/list', {})
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { workflows: unknown[] } }).value
    expect(value.workflows).toHaveLength(2)
    expect(value.workflows[0]).toMatchObject({ name: '我的图' })
    expect(value.workflows[1]).toMatchObject({
      name: '演示任务',
      source: 'specrune',
      workspace: taskDir,
      runState: true,
      status: 'in_progress',
      // 没有实例、也没有触发证据：只画 execute 的第一步（2.1）。
      nodeCount: 1,
    })
    // 没有实例会话：running 不给（界面两个按钮都禁用）。
    expect((value.workflows[1] as { running?: boolean }).running).toBeUndefined()
  })

  it('带 session：没有实例时也按会话触发集合算步数（P1-6）', async () => {
    const steps = [
      { id: '1.0', title: '创建任务' },
      { id: '1.4', title: '激活任务' },
      { id: '2.1', title: '实现' },
      { id: '2.2', title: '审查' },
    ]
    const task = { ...followTask(), steps }
    index = { tasks: [task], byName: new Map([[task.name, task]]) }
    const call = (command?: string, name = 'bash'): unknown => ({
      type: 'tool/call',
      data: { name, arguments: command === undefined ? '{}' : JSON.stringify({ command }) },
    })
    const deps = makeDeps({
      sessionQuery: () => ({
        readSession: async () => [
          call('specrune task create --title 演示任务'),
          call('specrune task start 12-01-demo'),
          call(undefined, 'specrune_implement'),
          call(undefined, 'specrune_check'),
        ],
        traceSession: async () => ({ descendants: [] }),
      }),
    })
    const result = await dispatchGraph(deps, 'graph/list', { session: 'session-a' })
    expect(result.ok).toBe(true)
    const value = (
      result as { ok: true; value: { workflows: { name: string; nodeCount: number }[] } }
    ).value
    // 列表不逐任务读会话：没有实例时按 phase 回退（1 步），精确步数在打开图建实例后给出。
    expect(value.workflows.find((row) => row.name === '演示任务')?.nodeCount).toBe(1)
  })

  it('graph/list 无实例 + 有投影：nodeCount 用投影的步骤数（需求 3）', async () => {
    const dataDir2 = await mkdtemp(join(tmpdir(), 'wl-projection-list-'))
    try {
      const task = followTask()
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await saveProjection(dataDir2, {
        task: task.fact,
        cursor: { seq: 1, time: 1000 },
        steps: [],
        document: {
          nodes: [
            { id: '1.0', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'a' } },
            { id: '2.1', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'b' } },
            { id: '2.2', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'c' } },
          ],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
        savedAt: new Date().toISOString(),
      })
      const deps = makeDeps({ dataDir: () => dataDir2 })
      const result = await dispatchGraph(deps, 'graph/list', {})
      expect(result.ok).toBe(true)
      const value = (
        result as { ok: true; value: { workflows: { name: string; nodeCount: number }[] } }
      ).value
      expect(value.workflows.find((row) => row.name === '演示任务')?.nodeCount).toBe(3)
    } finally {
      await rm(dataDir2, { recursive: true, force: true })
    }
  })

  it('派生图的步数按实际画出的图算（R1-2）', async () => {
    // fixture 的 nodeCount 故意与实例步数不同：漏掉实例分支（退回 followEntry(task)）时这条会红。
    const task = { ...followTask(), nodeCount: 9 }
    index = { tasks: [task], byName: new Map([[task.name, task]]) }
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({
        task: task.fact,
        steps: [
          { id: '1.1', title: '需求' },
          { id: '2.1', title: '实施' },
        ],
      }),
      session: 'session-a',
      cwd: taskDir,
    })
    const result = await dispatchGraph(makeDeps(), 'graph/list', {})
    expect(result.ok).toBe(true)
    const value = (
      result as { ok: true; value: { workflows: { name: string; nodeCount: number }[] } }
    ).value
    expect(value.workflows[1]).toMatchObject({ name: '演示任务', nodeCount: 2 })
  })
})

describe('graph/list：派生图的 running（暂停 / 继续按钮的启用条件）', () => {
  const ensureInstance = (): void => {
    derived.ensure({
      workflow: '演示任务',
      document: deriveDocument({ task: followTask().fact, steps: [] }),
      session: 'session-a',
      cwd: taskDir,
    })
  }
  const entryOf = async (deps: RpcDeps): Promise<{ running?: boolean }> => {
    const result = await dispatchGraph(deps, 'graph/list', {})
    const value = (
      result as {
        ok: true
        value: { workflows: { name: string; running?: boolean }[] }
      }
    ).value
    const entry = value.workflows.find((row) => row.name === '演示任务')
    if (entry === undefined) throw new Error('缺少派生图条目')
    return entry
  }

  it('实例会话在跑 → running: true', async () => {
    ensureInstance()
    expect(await entryOf(makeDeps({}, true))).toMatchObject({ running: true })
  })

  it('实例会话空闲 → running: false', async () => {
    ensureInstance()
    expect(await entryOf(makeDeps({}, false))).toMatchObject({ running: false })
  })

  it('会话查不到（或宿主没有会话服务）→ 不给 running，列表照常返回', async () => {
    ensureInstance()
    const deps = makeDeps({
      sessions: {
        async running() {
          throw new Error('会话不在')
        },
      },
    })
    expect((await entryOf(deps)).running).toBeUndefined()
  })
})

describe('graph/load', () => {
  it('派生图现场生成：只画有证据的步骤、资源、产出根目录', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument; hash: string } })
      .value
    expect(value.hash).toBe('')
    // 没有实例、也拿不到会话：只画 execute 的第一步（2.1），不补全、不预绘。
    expect(value.document.nodes.map((node) => node.id)).toEqual(['2.1', 'task-prd'])
    expect(value.document.settings?.outputRoot).toBe('.')
    expect(value.document.edges.map((edge) => edge.id)).toEqual(['task-prd->2.1'])
  })

  it('跟随实例已存在：graph/load 优先用实例 document（旧投影不压过实例，J/R3-6）', async () => {
    const task = followTask()
    // 先写一份 1 步旧投影：实例优先时它不该生效。
    const { saveProjection } = await import('../../src/host/projections.ts')
    await saveProjection(makeDeps().dataDir(), {
      task: task.fact,
      cursor: { seq: 0, time: Date.now() },
      steps: [{ id: '2.1', title: '实现' }],
      document: deriveDocument({ task: task.fact, steps: [{ id: '2.1', title: '实现' }] }),
      savedAt: new Date().toISOString(),
    })
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: [{ id: '1.1', title: '需求' }] }),
      session: 'session-a',
      cwd: taskDir,
    })
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    // 实例的图（ensure 算好的）优先于投影/phase——保证历史图打开不缺步骤。
    expect(value.document.nodes.map((node) => node.id)).toEqual(['1.1', 'task-prd'])
  })

  it('无投影时 graph/load 现场生成（读会话一次），不写投影（viewer 不污染历史，R1-1）', async () => {
    const steps = [
      { id: '1.0', title: '创建任务' },
      { id: '1.4', title: '激活任务' },
      { id: '2.1', title: '实现' },
      { id: '2.2', title: '审查' },
    ]
    const task = { ...followTask(), steps }
    index = { tasks: [task], byName: new Map([[task.name, task]]) }
    // 任务 F 的真实信号：create / start / implement / check，没有 --step。
    const call = (command?: string, name = 'bash'): unknown => ({
      type: 'tool/call',
      data: {
        name,
        arguments: command === undefined ? '{}' : JSON.stringify({ command }),
      },
    })
    const deps = makeDeps({
      sessionQuery: () => ({
        readSession: async () => [
          call('specrune task create --title 演示任务'),
          call('specrune task start 12-01-demo'),
          call(undefined, 'specrune_implement'),
          call(undefined, 'specrune_check'),
        ],
        traceSession: async () => ({ descendants: [] }),
      }),
    })
    const result = await dispatchGraph(deps, 'graph/load', {
      name: '演示任务',
      session: 'session-a',
    })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    // 没有投影（ensure 还没跑）：现场读会话生成一次（触发集合 1.0/1.4/2.1/2.2）；
    // 不能只 phase 回退（会「完全缺步骤」）。**不写投影**：投影只由 owner 的 ensure 写。
    expect(value.document.nodes.map((node) => node.id)).toEqual([
      '1.0',
      '1.4',
      '2.1',
      '2.2',
      'task-prd',
    ])
  })

  it('旧投影重算用投影里记录的 owner 会话，不是打开图的那个会话（R1-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-owner-'))
    try {
      const task = followTask()
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 旧投影：无 version、steps 无 at，但记了 owner 会话。
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main' }],
          document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
          session: 'owner',
          savedAt: new Date().toISOString(),
        }),
      )
      // owner 会话做过这个任务（带事件时间）；viewer 会话没有它的事件。
      const call = (command: string, time: number): unknown => ({
        type: 'tool/call',
        time,
        data: { name: 'bash', arguments: JSON.stringify({ command }) },
      })
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          readSession: async (id: string) =>
            id === 'owner'
              ? [
                  call('specrune task create "演示任务" --slug 12-01-demo', 1000),
                  call('specrune context --mode phase --step 2.1', 2000),
                ]
              : [],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const result = await ensureDerived(deps as never, task.fact, 'viewer', { owner: false })
      // 用 owner 会话重算：2.1 带 at；用 viewer 会退成 phase 单步（或空）。

      expect(result?.steps.map((step) => step.id)).toContain('2.1')
      expect(result?.steps.find((step) => step.id === '2.1')?.at).toBe(2000)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 按投影把派生实例建回来（重启后内存是空的）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-'))
    try {
      const task = followTask()
      // 手写一份投影（版本 2 + 记了会话），内存实例是空的——模拟重启。
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main', signal: true }],
          document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
          session: 'session-a',
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      expect(fresh.list('session-a', false)).toHaveLength(0)
      const deps = makeDeps({ dataDir: () => dir })
      const restored = await dispatchRun({ ...deps, derived: fresh }, 'run/list', {
        session: 'session-a',
      })
      expect(restored.ok).toBe(true)
      const value = (restored as { ok: true; value: { instances: { workflow: string }[] } }).value
      expect(value.instances.map((row) => row.workflow)).toEqual([task.name])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('恢复实例归属投影记录的 owner 会话，不是打开列表的会话（R2）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-owner-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
          session: 'owner-a',
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 'viewer' })
      // 归属是 owner：`follow/control` 的暂停按 `sessionOf` 停会话，停错人就是事故。
      expect(fresh.sessionOf(task.name)).toBe('owner-a')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影（无 session）恢复成无主实例：列表仍可见、暂停被拒（R2）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-orphan-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      // 旧投影：没有 session、没有 version。
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '1.0',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.0', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', {
        session: 'viewer',
      })
      expect(listed.ok).toBe(true)
      // 无主实例：归属为空（不会停错会话），但列表照样看得到。
      expect(fresh.sessionOf(task.name)).toBeUndefined()
      expect(fresh.restoredOf(task.name)).toBe(true)
      const value = (listed as { ok: true; value: { instances: { workflow: string }[] } }).value
      expect(value.instances.map((row) => row.workflow)).toEqual([task.name])
      // 暂停被拒：不会去停「打开列表的会话」。
      const paused = await dispatchFollow({ ...deps, derived: fresh }, 'follow/control', {
        workflow: task.name,
        action: 'pause',
        session: 'viewer',
      })
      expect(paused.ok).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('claimSession（图没变时 ensureDerived 只走这条）清掉 restored（R12）', async () => {
    const task = followTask()
    const document = deriveDocument({ task: task.fact, steps: task.steps })
    // 恢复出的旧实例（无主、标 restored）。
    derived.ensure({ workflow: task.name, document, restored: true })
    expect(derived.restoredOf(task.name)).toBe(true)
    // owner 认领（`ensureDerived` 在图没变时只走这条）：也要清标记。
    derived.claimSession(task.name, 'owner-a')
    expect(derived.sessionOf(task.name)).toBe('owner-a')
    expect(derived.restoredOf(task.name)).toBe(false)
  })

  it('run/latest 建实例时记下打开图的会话：暂停不回退请求里的会话（R13）', async () => {
    const deps = makeDeps()
    const loaded = await dispatchRun(deps, 'run/latest', {
      workflow: '演示任务',
      session: 'viewer',
      targets: [],
    })
    expect(loaded.ok).toBe(true)
    // 归属是打开图的会话（不是无主实例）。
    expect(deps.derived.sessionOf('演示任务')).toBe('viewer')
    // 用别的会话请求暂停：要停 viewer（归属），不能回退成请求里的 other。
    const paused = await dispatchFollow(deps, 'follow/control', {
      workflow: '演示任务',
      action: 'pause',
      session: 'other',
    })
    expect(paused.ok).toBe(true)
    expect((deps.sessions as unknown as { stops: string[] }).stops).toEqual(['viewer'])
  })

  it('重建时保留投影 steps 的 via / inferred：子代理与推断标记不丢（R1-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-marks-'))
    try {
      const task = followTask()
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      const scoped: FollowTask = {
        ...task,
        fact: {
          ...task.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [scoped], byName: new Map([[scoped.name, scoped]]) }
      // 图里**也有**这两个步骤（走 `mergeSteps` 的「图里有」分支，才会暴露「丢 via/inferred」）。
      const projected = deriveDocument({
        task: {
          ...scoped.fact,
          taskRef: '.specrune/tasks/12-01-demo',
          taskDir: join(taskDir, '12-01-demo'),
        },
        steps: [
          { id: '1.5', title: '完成标准' },
          { id: '2.2', title: '审查' },
        ],
      })
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: scoped.fact,
          cursor: { seq: 0, time: 1 },
          // 投影的 steps 带 via / inferred —— 重建时**不能丢**（图上要还能看出「子代理」「推断」）。
          steps: [
            { id: '1.5', title: '完成标准', inferred: true },
            { id: '2.2', title: '审查', via: 'subagent', at: 2000 },
          ],
          document: projected,
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const doc = fresh.documentOf(scoped.name)
      if (doc === undefined) throw new Error('实例应该在')
      const two = doc.nodes.find((node) => node.id === '2.2')
      const description = (two?.data as { description?: string } | undefined)?.description ?? ''
      expect(description).toContain('[子代理]')
      const five = doc.nodes.find((node) => node.id === '1.5')
      const fiveDescription =
        (five?.data as { description?: string } | undefined)?.description ?? ''
      expect(fiveDescription).toContain('（推断）')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('任务占位节点不算步骤：空步骤图恢复后仍是任务节点，不多出「task」步骤卡（R1-2）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-placeholder-'))
    try {
      const task = followTask()
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      const scoped: FollowTask = {
        ...task,
        fact: {
          ...task.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [scoped], byName: new Map([[scoped.name, scoped]]) }
      // 空步骤图：只有一个任务占位节点（id `task`）。
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: scoped.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: 'task',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: scoped.name, prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const doc = fresh.documentOf(scoped.name)
      if (doc === undefined) throw new Error('实例应该在')
      // 占位节点不算步骤：步骤表是空的，所以还是「任务节点 + 占位」的兜底，不是「task 演示」步骤卡。
      const taskNode = doc.nodes.find((node) => node.id === 'task')
      expect((taskNode?.data as { label?: string } | undefined)?.label).toBe(scoped.name)
      expect(tasksOnly(doc)).toEqual(['task'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('恢复时按当前 taskDir 重新生成图：归档后资源路径不指向旧目录（问题 4）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-archived-'))
    try {
      const base = followTask()
      // 任务已经归档：`taskDir` 是 archive 路径。
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      await writeFile(join(archivedDir, 'prd.md'), '# prd\n')
      const task: FollowTask = {
        ...base,
        fact: {
          ...base.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 投影是**归档前**写的：里面的资源路径还指向活跃目录，`taskDir` 也是旧的。
      const staleDoc = deriveDocument({
        task: {
          ...task.fact,
          taskRef: '.specrune/tasks/12-01-demo',
          taskDir: join(taskDir, '12-01-demo'),
        },
        steps: [],
      })
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: {
            ...task.fact,
            taskRef: '.specrune/tasks/12-01-demo',
            taskDir: join(taskDir, '12-01-demo'),
          },
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main', at: 1000 }],
          document: staleDoc,
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const doc = fresh.documentOf(task.name)
      if (doc === undefined) throw new Error('实例应该在')
      // 资源路径按**归档后的** taskDir 算，不是投影里记的旧路径。
      const prd = doc.nodes.find((node) => node.id === 'task-prd')
      const item = (prd?.data as { items?: { value: string }[] } | undefined)?.items?.[0]
      expect(item?.value).toContain('archive/2026-12/12-01-demo/prd.md')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 的恢复有节流：连续调用只扫一次任务索引（R14）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-throttle-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
          savedAt: new Date().toISOString(),
        }),
      )
      let scans = 0
      const deps = makeDeps({ dataDir: () => dir })
      const counted = {
        ...deps,
        follow: {
          index: async () => {
            scans += 1
            return deps.follow.index()
          },
        },
      }
      for (let round = 0; round < 5; round += 1) {
        await dispatchRun(counted, 'run/list', { session: 's' })
      }
      // 节流生效：只扫一次（没有节流时是 5 次，宿主 CPU 会被拖垮）。
      expect(scans).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('新投影（有 owner 会话）恢复后暂停仍停 owner，不被 restored 挡住（R12）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-pause-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '1.0',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.0', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          session: 'owner-a',
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 'viewer' })
      // 有 owner 的恢复实例不该被标 restored：暂停要停 owner，不能一律拒绝。
      expect(fresh.restoredOf(task.name)).toBe(false)
      const paused = await dispatchFollow({ ...deps, derived: fresh }, 'follow/control', {
        workflow: task.name,
        action: 'pause',
        session: 'viewer',
      })
      expect(paused.ok).toBe(true)
      expect((deps.sessions as unknown as { stops: string[] }).stops).toEqual(['owner-a'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('owner 真正跟随后 restored 被清掉：暂停恢复正常（R12）', () => {
    const task = followTask()
    const document = deriveDocument({ task: task.fact, steps: task.steps })
    derived.ensure({ workflow: task.name, document, restored: true })
    expect(derived.restoredOf(task.name)).toBe(true)
    // 真有人跟上了（owner 的 ensure）：标记清掉。
    derived.ensure({ workflow: task.name, document, session: 'owner-a' })
    expect(derived.restoredOf(task.name)).toBe(false)
  })

  it('恢复时按投影记的 repoRoot 校验：别的工作区同名任务不恢复（R5）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-repo-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          // 投影来自**别的工作区**（repoRoot 不同）。
          task: { ...task.fact, repoRoot: '/another/workspace' },
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(fresh.documentOf(task.name)).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('无投影的任务不出现在列表里（R3）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-none-'))
    try {
      const task = followTask()
      // index 里有两个任务，只有 `演示任务` 有投影。
      const other: FollowTask = {
        ...task,
        name: '没投影的任务',
        fact: { ...task.fact, taskRef: '.specrune/tasks/99-99-other' },
      }
      index = {
        tasks: [task, other],
        byName: new Map([
          [task.name, task],
          [other.name, other],
        ]),
      }
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '1.0',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.0', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      const value = (listed as { ok: true; value: { instances: { workflow: string }[] } }).value
      expect(value.instances.map((row) => row.workflow)).toEqual([task.name])
      expect(fresh.documentOf(other.name)).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('恢复时单个任务抛错不影响其他行：后面的任务仍恢复（R3）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-throw-'))
    try {
      const task = followTask()
      const other: FollowTask = {
        ...task,
        name: '第二个任务',
        fact: { ...task.fact, taskRef: '.specrune/tasks/99-99-second' },
      }
      index = {
        tasks: [task, other],
        byName: new Map([
          [task.name, task],
          [other.name, other],
        ]),
      }
      await mkdir(join(dir, 'projections'), { recursive: true })
      for (const [file, fact] of [
        ['12-01-demo.json', task.fact],
        ['99-99-second.json', other.fact],
      ] as const) {
        await writeFile(
          join(dir, 'projections', file),
          JSON.stringify({
            version: PROJECTION_VERSION,
            signals: SIGNALS_REV,
            task: fact,
            cursor: { seq: 0, time: 1 },
            steps: [],
            document: {
              nodes: [
                {
                  id: '1.0',
                  type: 'step',
                  position: { x: 0, y: 0 },
                  data: { label: '1.0', prompt: '' },
                },
              ],
              edges: [],
              viewport: { x: 0, y: 0, zoom: 1 },
            },
            savedAt: new Date().toISOString(),
          }),
        )
      }
      const fresh = new DerivedRuns()
      // 第一个任务 `ensure` 抛错：后面的任务必须照常恢复（catch 不能变成 return）。
      const boom = vi.spyOn(fresh, 'ensure').mockImplementationOnce(() => {
        throw new Error('boom')
      })
      try {
        const deps = makeDeps({ dataDir: () => dir })
        const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
        expect(listed.ok).toBe(true)
        expect(boom).toHaveBeenCalled()
        expect(fresh.documentOf(other.name)).toBeDefined()
      } finally {
        boom.mockRestore()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('恢复失败只跳过那一个：坏投影 / 幽灵任务不影响其他行（R3）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-skip-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      // 好投影（本任务）。
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '1.0',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.0', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      // 坏投影（JSON 解析失败）与幽灵（index 里没有的任务）。
      await writeFile(join(dir, 'projections', 'broken.json'), '{ not json')
      await writeFile(
        join(dir, 'projections', 'ghost.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: { nodes: [], edges: [] },
          savedAt: '',
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      // 好投影照常恢复，坏的不抛错。
      expect(
        fresh
          .documentOf(task.name)
          ?.nodes.filter((node) => isStep(node))
          .map((node) => node.id),
      ).toEqual(['1.0'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 恢复旧投影时用它的 document，不按打开会话重算（R1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-stale-'))
    try {
      const task = followTask()
      // 旧投影：没有 version，document 里有 2 步（历史图）。
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '1.0',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.0', prompt: '' },
              },
              {
                id: '1.1',
                type: 'step',
                position: { x: 0, y: 100 },
                data: { label: '1.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', {
        session: 'other',
      })
      expect(listed.ok).toBe(true)
      // 恢复出的实例用投影的 document（不是「打开会话」重算出来的 phase 单步）。
      const doc = fresh.documentOf(task.name)
      // 恢复会按当前 taskDir 重新生成结构（资源节点按文件存在补上），只看步骤节点。
      expect(doc?.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
      ])
      // 投影文件也没被改写（没有 version）。
      const after = JSON.parse(await readFile(join(dir, 'projections', '12-01-demo.json'), 'utf8'))
      expect(after.version).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影恢复：已完成任务按 phase 把投影的 steps 全标 done（不再是「未开始」）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-finish-'))
    try {
      const base = followTask()
      const task: FollowTask = {
        ...base,
        fact: { ...base.fact, status: 'completed', phase: 'finish' },
      }
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 旧投影：没有 version、steps 没有 at（历史数据仍完整，只是推不了甘特时间）。
      const steps = [
        { id: '1.1', title: '需求' },
        { id: '2.1', title: '实施' },
        { id: '3.4', title: '收尾' },
      ]
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps,
          document: deriveDocument({ task: task.fact, steps }),
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 'viewer' })
      const state = fresh.view(derivedId(task.name))?.state
      // 旧投影不再全 pending：已完成任务的步骤都是 done（用户看到「完成 3/3」）。
      expect(state?.nodes['1.1']?.status).toBe('done')
      expect(state?.nodes['2.1']?.status).toBe('done')
      expect(state?.nodes['3.4']?.status).toBe('done')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影恢复：进行中任务按 phase 推状态（之前的 done、当前的 running）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-progress-'))
    try {
      const task = followTask()
      const steps = [
        { id: '1.1', title: '需求' },
        { id: '2.1', title: '实施' },
        { id: '2.2', title: '审查' },
      ]
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps,
          document: deriveDocument({ task: task.fact, steps }),
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 'viewer' })
      const state = fresh.view(derivedId(task.name))?.state
      // 传 `inferred: false`：执行阶段的第一步 running，之前的 done（不是全部 done）。
      expect(state?.nodes['1.1']?.status).toBe('done')
      expect(state?.nodes['2.1']?.status).toBe('running')
      expect(state?.nodes['2.2']?.status).toBe('pending')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影恢复用当前会话的事件补时间：甘特条有真实跨度（不再是耗时 0 秒）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-times-'))
    try {
      const base = followTask()
      // 任务的 `taskDir` 用 basename `12-01-demo`：`matchesTaskRef` 靠目录名认出「会话里做过这个任务」，
      // 随机临时目录名匹配不上（跨任务的 R1-1 守卫会因此拒绝）。
      const scopedDir = join(dir, '12-01-demo')
      await mkdir(scopedDir, { recursive: true })
      // 历史实例：任务已完成（全部步骤 done，每步一段区间）。
      const task: FollowTask = {
        ...base,
        fact: { ...base.fact, taskDir: scopedDir, status: 'completed', phase: 'finish' },
      }
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 旧投影：没有 version（`readProjection` 标 `stale`），steps 只有 id / title、**没有 at**。
      const steps = [
        { id: '1.1', title: '需求' },
        { id: '2.1', title: '实施' },
        { id: '2.2', title: '审查' },
      ]
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps,
          document: deriveDocument({ task: task.fact, steps }),
          savedAt: new Date().toISOString(),
        }),
      )
      // 会话里这些步骤都跑过（带事件时间）：恢复时用重算的步骤，`at` 跟着进来（不再「耗时 0 秒」）。
      // 时间用「现在」附近的真实 epoch：甘特横轴拿实例的 createdAt 兜底，1970 的假时间会算反。
      const at = Date.now() - 3_600_000
      const callAt = (command: string, time: number): unknown => ({
        type: 'tool/call',
        time,
        data: { name: 'bash', arguments: JSON.stringify({ command }) },
      })
      const events = [
        callAt(`specrune task create "${task.name}" --slug 12-01-demo`, at - 1000),
        callAt('specrune context --mode phase --step 1.1', at),
        callAt('specrune context --mode phase --step 2.1', at + 600_000),
        callAt('specrune context --mode phase --step 2.2', at + 1_200_000),
      ]
      const fresh = new DerivedRuns()
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({ readSession: async () => events }),
      })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      const view = fresh.view(derivedId(task.name))
      if (view === undefined || view.state === null) throw new Error('实例没恢复')
      // 「耗时 0 秒」的根因是每步 startedAt === finishedAt：补上事件时间后总跨度 > 0。
      const spans = runSpans(view.state, view.summary.createdAt, Date.now())
      expect(spans.end - spans.start).toBeGreaterThan(0)
      // 每段都有宽度：首步没有上一步（`from` 回退到自己的 `at`），其余段按事件时间撑开。
      const all = [...spans.steps.values()].flat()
      expect(all.filter((span) => span.from !== span.to)).toHaveLength(all.length - 1)
      // 2.1 的段真的用它的事件时间，不是回退的 now。
      expect(spans.steps.get('2.1')).toEqual([
        { from: at, to: at + 600_000, status: 'done', round: 1 },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('savedAt 无效时回退 cursor.time（兜底第二分支，R2-2）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-cursor-'))
    try {
      const task = followTask()
      const cursorTime = Date.parse('2026-12-01T00:00:00.000Z')
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: cursorTime },
          steps: [{ id: '1.1', via: 'main' }],
          document: {
            nodes: [
              {
                id: '1.1',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          // `savedAt` 是坏的（解析不出）→ 用 `cursor.time`。
          savedAt: 'not-a-date',
        }),
      )
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          readSession: async () => [],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const fresh = new DerivedRuns()
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const view = fresh.view(derivedId(task.name))
      if (view === undefined || view.state === null) throw new Error('实例应该在')
      expect(Date.parse(view.state.updatedAt)).toBe(cursorTime)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('恢复实例的 summary 带 restored：甘特按历史快照算（R2-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-flag-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: { ...task.fact, status: 'in_progress', phase: 'execute' },
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.1', via: 'main', at: 1_000 }],
          document: {
            nodes: [
              {
                id: '1.1',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: '2026-12-03T17:16:17.395Z',
        }),
      )
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          readSession: async () => [],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const fresh = new DerivedRuns()
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const view = fresh.view(derivedId(task.name))
      // 跨层接线：summary 必须带 `restored`，`OverviewTab` 据此传 `finishedOnly`。
      expect(view?.summary.restored).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('拿不到事件时间时用投影 savedAt 兜底：不是打开 app 的时刻（R1-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-saved-'))
    try {
      const task = followTask()
      const savedAt = '2026-12-03T17:16:17.395Z'
      // `cursor.time` 故意与 `savedAt` **不同**：兜底要用 `savedAt`（投影写入时刻），
      // 两者同值时测不出优先级（check R1-2）。
      const cursorTime = Date.parse('2026-12-01T00:00:00.000Z')
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: cursorTime },
          steps: [
            { id: '1.1', via: 'main' },
            { id: '2.1', via: 'main' },
          ],
          document: {
            nodes: [
              {
                id: '1.1',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.1', prompt: '' },
              },
              {
                id: '2.1',
                type: 'step',
                position: { x: 0, y: 100 },
                data: { label: '2.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt,
        }),
      )
      // 会话是空的：认不出这个任务 → 走兜底。
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          readSession: async () => [],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const fresh = new DerivedRuns()
      await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      const view = fresh.view(derivedId(task.name))
      if (view === undefined || view.state === null) throw new Error('实例应该在')
      // 时间 = 投影写入时刻（历史），不是「现在」，也不是 `cursor.time`。
      expect(Date.parse(view.state.updatedAt)).toBe(Date.parse(savedAt))
      expect(view.summary.createdAt).toBe(Date.parse(savedAt))
      expect(Date.parse(view.state.updatedAt)).not.toBe(cursorTime)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影恢复：会话里只有别的任务的事件时，不把它的步骤时间贴上来（R1-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-other-'))
    try {
      const task = followTask()
      await mkdir(join(dir, 'projections'), { recursive: true })
      // 旧投影：v 缺失、steps 3 个、无 at。
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [
            { id: '1.1', via: 'main' },
            { id: '2.1', via: 'main' },
          ],
          document: {
            nodes: [
              {
                id: '1.1',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '1.1', prompt: '' },
              },
              {
                id: '2.1',
                type: 'step',
                position: { x: 0, y: 100 },
                data: { label: '2.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      // 会话里只有**另一个任务**的 create/start 与 --step（没有任何本任务的命令）。
      const call = (command: string, time: number): unknown => ({
        type: 'tool/call',
        time,
        data: { name: 'bash', arguments: JSON.stringify({ command }) },
      })
      const base = 1_800_000_000_000
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          readSession: async () => [
            call('specrune task create "另一个任务" --slug 12-02-other', base),
            call('specrune task start 12-02-other', base + 1_000),
            call('specrune context --mode phase --step 1.1', base + 60_000),
            call('specrune context --mode phase --step 2.1', base + 120_000),
          ],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const fresh = new DerivedRuns()
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      // 认不出本任务 → 不贴时间（回退 now），不是别的任务的 1 分钟跨度。
      const view = fresh.view(derivedId(task.name))
      if (view === undefined || view.state === null) throw new Error('实例应该在')
      const node = view.state.nodes['1.1']
      expect(node?.status).toBeDefined()
      // `apply` 回退 now：不是那个任务的 base+60s。
      expect(Date.parse(node?.finishedAt ?? '')).not.toBe(base + 60_000)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影恢复时会话里认不出任务：仍按投影的步骤建实例，不抛错', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-unknown-'))
    try {
      const task = followTask()
      const steps = [
        { id: '1.1', title: '需求' },
        { id: '2.1', title: '实施' },
        { id: '2.2', title: '审查' },
      ]
      const document = deriveDocument({ task: task.fact, steps })
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps,
          document,
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({
        dataDir: () => dir,
        // 会话里没有这个任务的任何事件（换了会话跑 / 事件已被清理）：认不出 → 用原 steps。
        sessionQuery: () => ({ readSession: async () => [] }),
      })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      // 图仍是投影的图（步骤集合不因「重算」多出或变少），时间回退 now、不抛错。
      expect(fresh.documentOf(task.name)?.nodes.map((node) => node.id)).toEqual(
        document.nodes.map((node) => node.id),
      )
      expect(Object.keys(fresh.view(derivedId(task.name))?.state?.nodes ?? {})).toHaveLength(3)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 恢复归档任务的旧命名投影（basename，R6）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-restore-legacy-'))
    try {
      // 任务的 taskRef 是**归档路径**（新 slug 会是 `archive-2026-12-12-01-demo`），
      // 投影文件却叫旧 basename `12-01-demo.json`。
      const base = followTask()
      const task: FollowTask = {
        ...base,
        fact: { ...base.fact, taskRef: '.specrune/tasks/archive/2026-12/12-01-demo' },
      }
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 归档任务的投影用的是旧 basename 文件名（不是 archive-... 新 slug）。
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [],
          document: {
            nodes: [
              {
                id: '2.1',
                type: 'step',
                position: { x: 0, y: 0 },
                data: { label: '2.1', prompt: '' },
              },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({ dataDir: () => dir })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      expect(
        fresh
          .documentOf(task.name)
          ?.nodes.filter((node) => isStep(node))
          .map((node) => node.id),
      ).toEqual(['2.1'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('graph/load 也按当前 taskDir 重建结构：归档后资源路径跟着走（R1-5）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-load-archived-'))
    try {
      const base = followTask()
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      await writeFile(join(archivedDir, 'prd.md'), '# prd\n')
      const task: FollowTask = {
        ...base,
        fact: {
          ...base.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 投影是归档前写的：资源路径指向活跃目录。
      const staleDoc = deriveDocument({
        task: {
          ...task.fact,
          taskRef: '.specrune/tasks/12-01-demo',
          taskDir: join(taskDir, '12-01-demo'),
        },
        steps: [],
      })
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: {
            ...task.fact,
            taskRef: '.specrune/tasks/12-01-demo',
            taskDir: join(taskDir, '12-01-demo'),
          },
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main', at: 1000 }],
          document: staleDoc,
          savedAt: new Date().toISOString(),
        }),
      )
      const deps = makeDeps({ dataDir: () => dir })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 's' })
      expect(result.ok).toBe(true)
      const doc = (result as { ok: true; value: { document: WorkflowDocument } }).value.document
      const prd = doc.nodes.find((node) => node.id === 'task-prd')
      const item = (prd?.data as { items?: { value: string }[] } | undefined)?.items?.[0]
      expect(item?.value).toContain('archive/2026-12/12-01-demo/prd.md')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('旧投影（版本不符）：graph/load 用它的 document 显示，不重算、不覆盖（R1-1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-proj-'))
    try {
      const task = followTask()
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 旧投影：没有 version、steps 没有 at；document 里有 3 步（历史图是完整的）。
      const stale = {
        task: task.fact,
        cursor: { seq: 0, time: 1 },
        steps: [{ id: '1.0', via: 'main' }],
        document: {
          nodes: [
            {
              id: '1.0',
              type: 'step',
              position: { x: 0, y: 0 },
              data: { label: '1.0', prompt: '' },
            },
            {
              id: '1.1',
              type: 'step',
              position: { x: 0, y: 100 },
              data: { label: '1.1', prompt: '' },
            },
          ],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
        savedAt: new Date().toISOString(),
      }
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(join(dir, 'projections', '12-01-demo.json'), JSON.stringify(stale))
      const deps = makeDeps({ dataDir: () => dir })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 'other' })
      expect(result.ok).toBe(true)
      const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
      // 用旧 document（完整图），不是「打开会话」现场生成的 phase 单步。
      expect(value.document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
      ])
      // 也不覆盖旧投影（viewer 不写）。
      const after = JSON.parse(await readFile(join(dir, 'projections', '12-01-demo.json'), 'utf8'))
      expect(after.version).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('文件图照旧读盘', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '我的图' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    expect(value.document.nodes).toEqual([])
  })

  it('两边都没有 → not_found', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '不存在' })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('not_found')
  })
})

describe('派生实例的文件读取（run/file / run/lines / run/dir / run/image / run/latest）', () => {
  /** 任务在 `.specrune/tasks/<task>` 下：资源写的是仓库根相对路径，实例 cwd 是仓库根。 */
  const nestedTask = async (ensure = true): Promise<{ workspace: string; id: string }> => {
    const workspace = await mkdtemp(join(tmpdir(), 'wl-derived-ws-'))
    const taskDir = join(workspace, '.specrune', 'tasks', '12-01-demo')
    await mkdir(taskDir, { recursive: true })
    await writeFile(join(taskDir, 'prd.md'), '# 任务 PRD\n\n正文\n')
    const fact = {
      ...followTask().fact,
      taskRef: '.specrune/tasks/12-01-demo',
      taskDir,
      repoRoot: workspace,
    }
    const task = { ...followTask(), fact, workspace }
    index = { tasks: [task], byName: new Map([[task.name, task]]) }
    if (ensure) {
      derived.ensure({
        workflow: task.name,
        document: deriveDocument({ task: fact, steps: task.steps }),
        session: 'session-a',
        cwd: workspace,
      })
    }
    return { workspace, id: derivedId(task.name) }
  }

  /** 手写一份派生文档建实例（目录 / 图片测试用）；`prepare` 在实例工作区里造文件。 */
  const ensureCustom = async (
    document: WorkflowDocument,
    prepare: (workspace: string) => Promise<void>,
  ): Promise<{ workspace: string; id: string }> => {
    const workspace = await mkdtemp(join(tmpdir(), 'wl-derived-ws-'))
    await prepare(workspace)
    derived.ensure({ workflow: '演示任务', document, session: 'session-a', cwd: workspace })
    return { workspace, id: derivedId('演示任务') }
  }

  const customDocument = (
    items: readonly { id: string; kind: 'file' | 'folder'; value: string }[],
  ): WorkflowDocument => ({
    nodes: items.map(({ id, kind, value }) => ({
      id,
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { items: [{ kind, value }] },
    })),
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { outputRoot: '.' },
  })

  it('run/file 读派生实例里的 md：仓库根相对路径解析、返回 markdown 正文', async () => {
    const { workspace, id } = await nestedTask()
    try {
      const result = await dispatchRun(makeDeps(), 'run/file', { id, node: 'task-prd', item: 0 })
      expect(result.ok).toBe(true)
      const value = (
        result as { ok: true; value: { kind: string; text?: string; display: string } }
      ).value
      expect(value.kind).toBe('markdown')
      expect(value.text).toBe('# 任务 PRD\n\n正文\n')
      expect(value.display).toBe('.specrune/tasks/12-01-demo/prd.md')
      // 读文件不落整图副本。
      expect(existsSync(join(dataDir, 'workflows', '演示任务.json'))).toBe(false)

      // 展示卡问「在不在」：派生实例直接 stat，派生实例没有各版。
      const stat = await dispatchRun(makeDeps(), 'run/stat', {
        id,
        targets: [{ node: 'task-prd', item: 0 }],
      })
      expect(stat.ok).toBe(true)
      const statValue = (
        stat as {
          ok: true
          value: { stats: { exists: boolean; size: number; versions: number }[] }
        }
      ).value
      expect(statValue.stats[0]).toMatchObject({ exists: true, versions: 0 })
      expect(statValue.stats[0]?.size).toBeGreaterThan(0)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/lines 按行读同一个文件；带 version 的请求按不存在处理（派生实例没有历史版本）', async () => {
    const { workspace, id } = await nestedTask()
    try {
      const result = await dispatchRun(makeDeps(), 'run/lines', {
        id,
        node: 'task-prd',
        item: 0,
        mode: 'tail',
        limit: 10,
      })
      expect(result.ok).toBe(true)
      const value = (result as { ok: true; value: { kind: string; lines: { text: string }[] } })
        .value
      expect(value.kind).toBe('lines')
      expect(value.lines.map((line) => line.text)).toEqual(['# 任务 PRD', '', '正文'])

      const versioned = await dispatchRun(makeDeps(), 'run/file', {
        id,
        node: 'task-prd',
        item: 0,
        version: 1,
      })
      expect(versioned.ok).toBe(false)
      expect((versioned as { ok: false; error: { code: string } }).error.code).toBe('not_found')
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/latest 命中派生实例：模板视图的「上次执行」指向它自己', async () => {
    const { workspace, id } = await nestedTask()
    try {
      const result = await dispatchRun(makeDeps(), 'run/latest', {
        workflow: '演示任务',
        targets: [{ node: 'task-prd', value: '.specrune/tasks/12-01-demo/prd.md' }],
      })
      expect(result.ok).toBe(true)
      const latest = (
        result as {
          ok: true
          value: {
            latest: ({ instance: string; item: number; size: number; mtime: number } | null)[]
          }
        }
      ).value.latest
      expect(latest[0]).toMatchObject({ instance: id, item: 0 })
      expect(latest[0]?.size).toBeGreaterThan(0)
      expect(latest[0]?.mtime).toBeGreaterThan(0)

      // 路径对不上：当没有（模板视图显示草图）。
      const missing = await dispatchRun(makeDeps(), 'run/latest', {
        workflow: '演示任务',
        targets: [{ node: 'task-prd', value: 'nope.md' }],
      })
      expect((missing as { ok: true; value: { latest: unknown[] } }).value.latest[0]).toBeNull()
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/latest 在实例还没建时现场建一个（工作流中心直接开图也能预览）', async () => {
    const { workspace, id } = await nestedTask(false)
    try {
      expect(derived.view(id)).toBeUndefined()
      const latest = await dispatchRun(makeDeps(), 'run/latest', {
        workflow: '演示任务',
        targets: [{ node: 'task-prd', value: '.specrune/tasks/12-01-demo/prd.md' }],
      })
      expect(latest.ok).toBe(true)
      const got = (
        latest as { ok: true; value: { latest: ({ instance: string; item: number } | null)[] } }
      ).value.latest
      expect(got[0]).toMatchObject({ instance: id, item: 0 })
      // 现场建的实例：触发集合都是做过的步骤 → done（不是 phase 第一步 running）。
      const view = derived.view(id)
      expect(view?.state?.nodes['2.1']?.status).toBe('done')
      expect(view?.state?.nodes['1.1']).toBeUndefined()

      // 随后的 run/file 用同一个 id 能读：实例已经在内存里。
      const file = await dispatchRun(makeDeps(), 'run/file', { id, node: 'task-prd', item: 0 })
      expect(file.ok).toBe(true)
      expect((file as { ok: true; value: { text?: string } }).value.text).toBe(
        '# 任务 PRD\n\n正文\n',
      )
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/latest 带 session：现场建实例的图含会话触发集合（重启后不是只剩第一步）', async () => {
    const steps = [
      { id: '1.0', title: '创建任务' },
      { id: '1.4', title: '激活任务' },
      { id: '2.1', title: '实现' },
      { id: '2.2', title: '审查' },
    ]
    const task = { ...followTask(), steps }
    index = { tasks: [task], byName: new Map([[task.name, task]]) }
    const call = (command?: string, name = 'bash'): unknown => ({
      type: 'tool/call',
      data: {
        name,
        arguments: command === undefined ? '{}' : JSON.stringify({ command }),
      },
    })
    const deps = makeDeps({
      sessionQuery: () => ({
        readSession: async () => [
          call('specrune task create --title 演示任务'),
          call('specrune task start 12-01-demo'),
          call(undefined, 'specrune_implement'),
          call(undefined, 'specrune_check'),
        ],
        traceSession: async () => ({ descendants: [] }),
      }),
    })
    const latest = await dispatchRun(deps, 'run/latest', {
      workflow: '演示任务',
      targets: [{ node: 'task-prd', value: '.specrune/tasks/12-01-demo/prd.md' }],
      session: 'session-a',
    })
    expect(latest.ok).toBe(true)
    const id = derivedId('演示任务')
    const view = derived.view(id)
    expect(view?.document.nodes.map((node) => node.id)).toEqual([
      '1.0',
      '1.4',
      '2.1',
      '2.2',
      'task-prd',
    ])
    // 现场建实例的初始进度：触发集合（含 2.2）全部 done。
    expect(view?.state?.nodes['2.1']?.status).toBe('done')
    expect(view?.state?.nodes['2.2']?.status).toBe('done')
  })

  it('模板视图链路：graph/load → displayTargets → run/latest → run/file 读到正文', async () => {
    const { workspace } = await nestedTask()
    try {
      const loaded = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
      expect(loaded.ok).toBe(true)
      const document = (loaded as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      const targets = displayTargets(document)
      expect(targets).toContainEqual({
        node: 'task-prd',
        item: 0,
        value: '.specrune/tasks/12-01-demo/prd.md',
      })
      const index = targets.findIndex((target) => target.node === 'task-prd')
      const latest = await dispatchRun(makeDeps(), 'run/latest', {
        workflow: '演示任务',
        targets: targets.map(({ node, value }) => ({ node, value })),
      })
      const found = (
        latest as { ok: true; value: { latest: ({ instance: string; item: number } | null)[] } }
      ).value.latest[index]
      expect(found).toMatchObject({ item: 0 })
      if (found === null || found === undefined) throw new Error('派生实例没有被 run/latest 命中')

      const file = await dispatchRun(makeDeps(), 'run/file', {
        id: found.instance,
        node: 'task-prd',
        item: found.item,
      })
      expect(file.ok).toBe(true)
      expect((file as { ok: true; value: { text?: string } }).value.text).toBe(
        '# 任务 PRD\n\n正文\n',
      )
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/dir 列派生实例资源里的文件夹', async () => {
    const document = customDocument([{ id: 'res-docs', kind: 'folder', value: 'docs' }])
    const { workspace, id } = await ensureCustom(document, async (ws) => {
      await mkdir(join(ws, 'docs'), { recursive: true })
      await writeFile(join(ws, 'docs', 'a.md'), '# a\n')
    })
    try {
      const result = await dispatchRun(makeDeps(), 'run/dir', { id, node: 'res-docs', item: 0 })
      expect(result.ok).toBe(true)
      const value = (
        result as {
          ok: true
          value: { exists: boolean; entries: { name: string; dir: boolean }[] }
        }
      ).value
      expect(value.exists).toBe(true)
      expect(value.entries.map((entry) => [entry.name, entry.dir])).toEqual([['a.md', false]])
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('run/image 读派生实例里的图片（文件自己与 md 内嵌），非图拒绝', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const document = customDocument([
      { id: 'res-pic', kind: 'file', value: 'pic.png' },
      { id: 'res-prd', kind: 'file', value: 'prd.md' },
      { id: 'res-txt', kind: 'file', value: 'notes.txt' },
    ])
    const { workspace, id } = await ensureCustom(document, async (ws) => {
      await writeFile(join(ws, 'pic.png'), bytes)
      await writeFile(join(ws, 'prd.md'), '# p\n\n![pic](pic.png)\n')
      await writeFile(join(ws, 'notes.txt'), 'notes\n')
    })
    try {
      const self = await dispatchRun(makeDeps(), 'run/image', { id, node: 'res-pic', item: 0 })
      expect(self.ok).toBe(true)
      const selfValue = (self as { ok: true; value: { mime: string; data: string } }).value
      expect(selfValue.mime).toBe('image/png')
      expect(selfValue.data).toBe(bytes.toString('base64'))

      // Markdown 里内嵌的图：FileViewer 的 `useRunImages` 走这条。
      const embedded = await dispatchRun(makeDeps(), 'run/image', {
        id,
        node: 'res-prd',
        item: 0,
        src: 'pic.png',
      })
      expect(embedded.ok).toBe(true)
      expect((embedded as { ok: true; value: { mime: string } }).value.mime).toBe('image/png')

      const refused = await dispatchRun(makeDeps(), 'run/image', {
        id,
        node: 'res-txt',
        item: 0,
      })
      expect(refused.ok).toBe(false)
      expect((refused as { ok: false; error: { code: string } }).error.code).toBe('invalid_args')
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})

describe('派生图：内容只读、布局可存（防线①）', () => {
  /** 一份拖动过的派生图：位置与视口都是用户数据，节点/边/提示词不该进布局文件。 */
  const dragged = (): WorkflowDocument => ({
    nodes: [
      {
        id: '1.1',
        type: 'wfNode',
        position: { x: 12, y: 34 },
        data: { label: '1.1 需求', prompt: '做需求' },
      },
      {
        id: '2.1',
        type: 'wfNode',
        position: { x: 56, y: 78 },
        data: { label: '2.1 实施', prompt: '做实施' },
      },
      {
        id: 'task-prd',
        type: 'wfResource',
        position: { x: 520, y: 90 },
        data: {
          items: [{ kind: 'file', value: '.specrune/tasks/12-01-demo/prd.md' }],
          view: { width: 320, height: 200, fit: 'cover' },
        },
      },
    ],
    edges: [],
    viewport: { x: -20, y: 10, zoom: 1.4 },
  })

  const layoutPath = (): string => join(dataDir, 'layouts', '演示任务.json')

  it('graph/save 写 layouts/<图名>.json 并返回 ok，不写整图副本', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: dragged(),
      baseHash: '',
    })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { hash: string } }).value
    expect(value.hash).toBe('')

    expect(existsSync(layoutPath())).toBe(true)
    const saved: unknown = JSON.parse(await readFile(layoutPath(), 'utf8'))
    expect(saved).toEqual({
      nodes: {
        '1.1': { x: 12, y: 34 },
        '2.1': { x: 56, y: 78 },
        'task-prd': { x: 520, y: 90, view: { width: 320, height: 200, fit: 'cover' } },
      },
      viewport: { x: -20, y: 10, zoom: 1.4 },
      structure: ['1.1', '2.1'],
    })
    // 只存布局：workflows/ 下没有整图副本，文件里也没有节点内容 / 边 / 提示词。
    expect(existsSync(join(dataDir, 'workflows', '演示任务.json'))).toBe(false)
    const text = JSON.stringify(saved)
    expect(text).not.toContain('prompt')
    expect(text).not.toContain('edges')
    expect(text).not.toContain('做需求')
  })

  it('布局结构变了：不套旧位置，但资源卡的 view 仍应用', async () => {
    await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: dragged(),
      baseHash: '',
    })
    // 用结构不同的图（步骤 1.0/1.4/2.1/2.2）读布局：旧位置不应用。
    const other: WorkflowDocument = {
      nodes: [
        {
          id: '1.0',
          type: 'wfNode',
          position: { x: 80, y: 80 },
          data: { label: '1.0', prompt: 'x' },
        },
        {
          id: '1.4',
          type: 'wfNode',
          position: { x: 80, y: 212 },
          data: { label: '1.4', prompt: 'x' },
        },
        {
          id: '2.1',
          type: 'wfNode',
          position: { x: 80, y: 344 },
          data: { label: '2.1', prompt: 'x' },
        },
        {
          id: '2.2',
          type: 'wfNode',
          position: { x: 80, y: 476 },
          data: { label: '2.2', prompt: 'x' },
        },
        { id: 'task-prd', type: 'wfResource', position: { x: 520, y: 80 }, data: { items: [] } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const { applyLayout } = await import('../../src/host/store/layouts.ts')
    const applied = applyLayout(other, {
      nodes: {
        '2.1': { x: 56, y: 78 },
        'task-prd': { x: 520, y: 80, view: { width: 320, height: 200 } },
      },
      viewport: { x: -20, y: 10, zoom: 1.4 },
      structure: ['1.1', '2.1'],
    })
    // 结构不同：位置与视口不变；资源卡的 view 仍应用。
    expect(applied.nodes.find((node) => node.id === '2.1')?.position).toEqual({ x: 80, y: 344 })
    expect(applied.viewport).toEqual({ x: 0, y: 0, zoom: 1 })
    expect(
      (applied.nodes.find((node) => node.id === 'task-prd')?.data as { view?: unknown })?.view,
    ).toEqual({
      width: 320,
      height: 200,
    })
  })

  it('graph/load：布局结构不同（步骤集不同）时不套旧位置', async () => {
    await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: dragged(),
      baseHash: '',
    })
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    const position = (id: string): { x: number; y: number } | undefined =>
      value.document.nodes.find((node) => node.id === id)?.position
    // 图里只有 2.1（execute 第一步）与资源：1.1 没有证据、不生成。
    expect(position('1.1')).toBeUndefined()
    // 保存的布局结构是 ['1.1','2.1']，当前图是 ['2.1']：结构不同 → 用默认位置。
    expect(position('2.1')).toEqual({ x: 80, y: 80 })
    expect(position('task-prd')).toEqual({ x: 520, y: 80 })
    expect(value.document.viewport).toEqual({ x: 0, y: 0, zoom: 1 })
  })

  it('applyLayout：结构一致时套用位置与视口', async () => {
    const { applyLayout } = await import('../../src/host/store/layouts.ts')
    const doc: WorkflowDocument = {
      nodes: [
        {
          id: '1.1',
          type: 'wfNode',
          position: { x: 80, y: 80 },
          data: { label: '1.1', prompt: 'x' },
        },
        {
          id: '2.1',
          type: 'wfNode',
          position: { x: 80, y: 212 },
          data: { label: '2.1', prompt: 'x' },
        },
        { id: 'task-prd', type: 'wfResource', position: { x: 520, y: 80 }, data: { items: [] } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const applied = applyLayout(doc, {
      nodes: { '2.1': { x: 56, y: 78 }, 'task-prd': { x: 520, y: 90 } },
      viewport: { x: -20, y: 10, zoom: 1.4 },
      structure: ['1.1', '2.1'],
    })
    expect(applied.nodes.find((node) => node.id === '2.1')?.position).toEqual({ x: 56, y: 78 })
    expect(applied.nodes.find((node) => node.id === 'task-prd')?.position).toEqual({
      x: 520,
      y: 90,
    })
    expect(applied.viewport).toEqual({ x: -20, y: 10, zoom: 1.4 })
  })

  it('重启（新仓储、新派生实例）后仍从文件读回布局；新增节点用默认位置', async () => {
    const document = dragged()
    // 布局里只存 2.1 的坐标：图里也只有它，读回的就是它。
    await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: { ...document, nodes: document.nodes.slice(1, 2) },
      baseHash: '',
    })
    const restarted = makeDeps({
      repository: createRepository({ dataDir }),
      derived: new DerivedRuns(),
    })
    const result = await dispatchGraph(restarted, 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    const position = (id: string): { x: number; y: number } | undefined =>
      value.document.nodes.find((node) => node.id === id)?.position
    expect(position('2.1')).toEqual({ x: 56, y: 78 })
    // 布局里没有资源节点：保留派生图的默认位置（x=520、y=80）。
    expect(position('task-prd')).toEqual({ x: 520, y: 80 })
    expect(value.document.viewport).toEqual({ x: -20, y: 10, zoom: 1.4 })
  })

  it('graph/delete 拒绝', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/delete', { name: '演示任务' })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('blocked')
  })

  it('graph/create 撞派生图名 → conflict；改名撞派生图名 → conflict', async () => {
    const created = await dispatchGraph(makeDeps(), 'graph/create', { name: '演示任务' })
    expect(created.ok).toBe(false)
    expect((created as { ok: false; error: { code: string } }).error.code).toBe('conflict')

    const renamed = await dispatchGraph(makeDeps(), 'graph/rename', {
      name: '我的图',
      to: '演示任务',
    })
    expect(renamed.ok).toBe(false)
    expect((renamed as { ok: false; error: { code: string } }).error.code).toBe('conflict')
  })

  it('文件图照常保存、删除', async () => {
    const document: WorkflowDocument = {
      nodes: [
        {
          id: 'a',
          type: 'wfNode',
          position: { x: 0, y: 0 },
          data: { label: 'A', prompt: '做 A' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const saved = await dispatchGraph(makeDeps(), 'graph/save', {
      name: '我的图',
      document,
      baseHash: null,
    })
    expect(saved.ok).toBe(true)
    const removed = await dispatchGraph(makeDeps(), 'graph/delete', { name: '我的图' })
    expect(removed.ok).toBe(true)
  })
})

describe('run/start 拒绝派生图（防线③）', () => {
  it('派生图 → blocked，文件图照旧', async () => {
    const result = await dispatchRun(makeDeps(), 'run/start', {
      workflow: '演示任务',
      session: 'session-a',
    })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('blocked')

    const missing = await dispatchRun(makeDeps(), 'run/start', {
      workflow: '不存在',
      session: 'session-a',
    })
    expect(missing.ok).toBe(false)
    expect((missing as { ok: false; error: { code: string } }).error.code).toBe('not_found')
  })
})

describe('触发器拒绝派生图（防线④）', () => {
  it('投递前跳过并记原因', async () => {
    const recorded: { outcome?: string; reason?: string }[] = []
    const store = {
      name: () => '演示任务',
      record: async (_id: string, detail: { record: { outcome?: string; reason?: string } }) => {
        recorded.push(detail.record)
      },
      infoPath: () => '',
    } as unknown as TriggerStore
    const sessions = {
      unavailable: () => null,
      stop: async () => {},
      send: async () => {
        throw new Error('不该发出去')
      },
    } as unknown as SessionPort
    const launcher = new Launcher(
      sessions,
      store,
      {} as unknown as RunEnds,
      async (name) => name === '演示任务',
    )
    const trigger = {
      workflowId: 'wf-id',
      node: 't1',
      name: '触发',
      data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 60 } } },
    } as unknown as WorkflowTrigger
    const input: FireInput = {
      workflow: '演示任务',
      trigger,
      run: {} as TriggerRun,
      channel: 'schedule',
      at: Date.now(),
    }
    const record = await launcher.fire(input)
    expect(record.outcome).toBe('skipped')
    expect(record.reason).toBe(SKIP_FOLLOW)
    expect(recorded).toHaveLength(1)
  })

  it('isFollow 查询失败不挡普通触发器', async () => {
    const store = {
      name: () => '我的图',
      record: async () => {},
      infoPath: () => '',
    } as unknown as TriggerStore
    const launcher = new Launcher(
      {
        unavailable: () => '会话服务不在',
        stop: async () => {},
        send: async () => {},
      } as unknown as SessionPort,
      store,
      {} as unknown as RunEnds,
      async () => {
        throw new Error('扫描失败')
      },
    )
    const input: FireInput = {
      workflow: '我的图',
      trigger: {
        workflowId: 'wf-id',
        node: 't1',
        name: '触发',
        data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 60 } } },
      } as unknown as WorkflowTrigger,
      run: {} as TriggerRun,
      channel: 'schedule',
      at: Date.now(),
    }
    const record = await launcher.fire(input)
    expect(record.reason).not.toBe(SKIP_FOLLOW)
  })
})

describe('follow/control：暂停 / 继续', () => {
  it('暂停 = agent.cancel；继续 = 发一句带任务与步骤的话', async () => {
    const deps = makeDeps()
    const paused = await dispatchFollow(deps, 'follow/control', {
      action: 'pause',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect(paused.ok).toBe(true)
    expect((deps.sessions as unknown as { stops: string[] }).stops).toEqual(['session-a'])

    const resumed = await dispatchFollow(deps, 'follow/control', {
      action: 'resume',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect(resumed.ok).toBe(true)
    expect((deps.sessions as unknown as { sends: { text: string }[] }).sends[0]?.text).toBe(
      '继续。当前任务 .specrune/tasks/12-01-demo，进行到步骤 2.1（实施）。（来自工作流画布）',
    )
  })

  it('继续消息不带旧任务的步骤：本任务 task start 后没有新 step（R1-2 reopened）', async () => {
    const deps = makeDeps({
      sessionQuery: () => ({
        readSession: async () => [
          {
            type: 'tool/call',
            data: {
              name: 'bash',
              arguments: '{"command":"specrune context --mode phase --step 2.3"}',
            },
          },
          {
            type: 'tool/call',
            data: { name: 'bash', arguments: '{"command":"specrune task start 12-01-demo"}' },
          },
        ],
      }),
    })
    await dispatchFollow(deps, 'follow/control', {
      action: 'resume',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect((deps.sessions as unknown as { sends: { text: string }[] }).sends[0]?.text).toBe(
      '继续。当前任务 .specrune/tasks/12-01-demo。（来自工作流画布）',
    )
  })

  it('没有步骤时降级为一句「继续。当前任务 …」', async () => {
    const deps = makeDeps({
      sessionQuery: () => ({ readSession: async () => [] }),
    })
    await dispatchFollow(deps, 'follow/control', {
      action: 'resume',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect((deps.sessions as unknown as { sends: { text: string }[] }).sends[0]?.text).toBe(
      '继续。当前任务 .specrune/tasks/12-01-demo。（来自工作流画布）',
    )
  })

  it('任务已完成 / 已归档：暂停与继续都 blocked（完成态保护）', async () => {
    const finished = {
      ...followTask(),
      fact: { ...followTask().fact, status: 'completed', phase: 'finish' as const },
    }
    index = { tasks: [finished], byName: new Map([[finished.name, finished]]) }
    const deps = makeDeps()
    for (const action of ['pause', 'resume'] as const) {
      const result = await dispatchFollow(deps, 'follow/control', {
        action,
        workflow: '演示任务',
        session: 'session-a',
      })
      expect(result.ok).toBe(false)
      expect(
        (result as { ok: false; error: { code: string; message: string } }).error,
      ).toMatchObject({ code: 'blocked', message: '任务已完成/已归档，无需继续' })
    }
    // 不落任何动作：不停、不发。
    expect((deps.sessions as unknown as { stops: string[] }).stops).toEqual([])
    expect((deps.sessions as unknown as { sends: unknown[] }).sends).toEqual([])
  })

  it('phase === finish 也拒绝（自定义的已完成状态）', async () => {
    const finished = {
      ...followTask(),
      fact: { ...followTask().fact, status: 'done', phase: 'finish' as const },
    }
    index = { tasks: [finished], byName: new Map([[finished.name, finished]]) }
    const result = await dispatchFollow(makeDeps(), 'follow/control', {
      action: 'pause',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('blocked')
  })

  it('不是派生图 → not_found；参数不合法 → invalid_args', async () => {
    const missing = await dispatchFollow(makeDeps(), 'follow/control', {
      action: 'pause',
      workflow: '我的图',
      session: 'session-a',
    })
    expect(missing.ok).toBe(false)
    expect((missing as { ok: false; error: { code: string } }).error.code).toBe('not_found')

    const invalid = await dispatchFollow(makeDeps(), 'follow/control', {
      action: 'stop',
      workflow: '演示任务',
      session: 'session-a',
    })
    expect(invalid.ok).toBe(false)
    expect((invalid as { ok: false; error: { code: string } }).error.code).toBe('invalid_args')
  })
})

describe('派生实例只在内存里（R1-3 / R1-4 集成）', () => {
  const prepare = () => {
    const task = followTask()
    const instance = derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    return { task, instance }
  }

  it('ensure/apply 不写图副本、状态文件与 .gitignore；run/load 读内存状态', async () => {
    const { task, instance } = prepare()
    const first = followPatch(task, { phase: 'execute' }, '1.1')
    if (first === null) throw new Error('1.1 应该有状态改动')
    expect(derived.apply(task.name, first)).toBe(true)

    const view = derived.view(instance.id)
    expect(view?.state?.nodes['1.1']?.status).toBe('running')
    expect(view?.summary.current).toBe(false)
    expect(view?.summary.session).toBe('session-a')

    // 图副本、实例索引、状态文件、.gitignore 都不落盘。
    expect(existsSync(join(dataDir, 'runs'))).toBe(false)
    expect(existsSync(join(dataDir, 'instances.json'))).toBe(false)
    expect(existsSync(join(taskDir, '.workflow-lite'))).toBe(false)

    const loaded = await dispatchRun(makeDeps(), 'run/load', { id: instance.id })
    expect(loaded.ok).toBe(true)
    const listed = await dispatchRun(makeDeps(), 'run/list', { session: 'session-a' })
    const value = (listed as { ok: true; value: { instances: { id: string }[] } }).value
    expect(value.instances.map((row) => row.id)).toEqual([instance.id])

    const saved = await dispatchRun(makeDeps(), 'run/save', { id: instance.id, edits: [] })
    expect(saved.ok).toBe(false)
    expect((saved as { ok: false; error: { code: string } }).error.code).toBe('blocked')
    // 派生实例可以删（内存里；下一轮 ensure 按任务重建，P1-5）。
    const deleted = await dispatchRun(makeDeps(), 'run/delete', { id: instance.id })
    expect(deleted.ok).toBe(true)
    expect(derived.has(instance.id)).toBe(false)
  })

  it('工具路径不会落到派生实例：index.current 不被占用（R1-3）', async () => {
    const { task } = prepare()
    const runs = new RunService({ dataDir: () => dataDir })
    expect(await runs.currentOf('session-a')).toBeUndefined()
    const state = await runs.state(
      undefined,
      { id: 'session-a', cwd: taskDir },
      { status: 'running' },
    )
    expect(state.ok).toBe(false)
    expect((state as { ok: false; error: { code: string } }).error.code).toBe('not_found')
    const resume = await runs.resume(undefined, { id: 'session-a', cwd: taskDir })
    expect(resume.ok).toBe(false)
    expect((resume as { ok: false; error: { code: string } }).error.code).toBe('not_found')
    expect(derived.has(derivedId(task.name))).toBe(true)
  })

  it('apply 只更新图内节点：patch 里图外步骤不写进 state', () => {
    const { task, instance } = prepare()
    expect(
      derived.apply(task.name, {
        nodes: { '9.9': { status: 'done' }, '1.1': { status: 'running' } },
      }),
    ).toBe(true)
    const state = derived.view(instance.id)?.state
    expect(state?.nodes['9.9']).toBeUndefined()
    expect(state?.nodes['1.1']?.status).toBe('running')
  })

  it('图增长时 state 跟着补节点：新步骤从 pending 起，旧状态保留', () => {
    const task = followTask()
    const first = derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: [{ id: '1.1', title: '需求' }] }),
      session: 'session-a',
      cwd: taskDir,
    })
    derived.apply(task.name, { nodes: { '1.1': { status: 'done' } } })
    const second = derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    expect(second.id).toBe(first.id)
    const state = derived.view(first.id)?.state
    expect(state?.nodes['1.1']?.status).toBe('done')
    expect(state?.nodes['2.1']?.status).toBe('pending')
  })

  it('端到端：ensure → advance → run/list 有 done/total、run/load 有 done/running（验收 2）', async () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    const patch = followPatch({ ...task, steps: task.steps }, task.fact, '2.1')
    if (patch === null) throw new Error('2.1 应该有状态改动')
    expect(derived.apply(task.name, patch)).toBe(true)

    const listed = await dispatchRun(makeDeps(), 'run/list', { session: 'session-a' })
    expect(listed.ok).toBe(true)
    const rows = (
      listed as { ok: true; value: { instances: { id: string; done?: number; total?: number }[] } }
    ).value.instances
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ done: 1, total: 2 })

    const loaded = await dispatchRun(makeDeps(), 'run/load', { id: rows[0]?.id ?? '' })
    expect(loaded.ok).toBe(true)
    const state = (
      loaded as { ok: true; value: { state: { nodes: Record<string, { status: string }> } } }
    ).value.state
    expect(state.nodes['1.1']?.status).toBe('done')
    expect(state.nodes['2.1']?.status).toBe('running')

    // graph/list 的派生条目按实例的图给步数（不是 workflow.md 的步骤总数）。
    const graphs = await dispatchGraph(makeDeps(), 'graph/list', {})
    const entry = (
      graphs as { ok: true; value: { workflows: { name: string; nodeCount: number }[] } }
    ).value.workflows.find((row) => row.name === '演示任务')
    expect(entry).toMatchObject({ nodeCount: 2 })
  })

  it('状态形状：done 有 round/startedAt/finishedAt + 合成流水；画布/甘特/游标一致（P0-2）', async () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 隔一毫秒：done 的 startedAt（实例建立时刻）与 finishedAt（apply 时刻）要有可测的区间。
    await new Promise((resolve) => setTimeout(resolve, 5))
    const patch = followPatch({ ...task, steps: task.steps }, task.fact, '2.1')
    if (patch === null) throw new Error('2.1 应该有状态改动')
    expect(derived.apply(task.name, patch)).toBe(true)

    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    // tracked 契约：派生实例记状态但没有状态文件（P0-1）。
    expect(view.summary.tracked).toBe(true)
    expect(view.summary.statePath).toBeUndefined()
    // 状态形状：done 补齐 round / startedAt / finishedAt（与普通实例同源）。
    expect(view.state.nodes['1.1']).toMatchObject({ status: 'done', round: 1 })
    expect(view.state.nodes['1.1']?.startedAt).toBeDefined()
    expect(view.state.nodes['1.1']?.finishedAt).toBeDefined()
    // 合成流水：start → done（画布已走边 / 甘特 / 时间轴靠它）。
    const entries = view.state.log.filter((entry) => entry.node === '1.1')
    expect(entries.map((entry) => entry.event)).toEqual(['start', 'done'])
    // pending → running 只写一条 start（R1-7）。
    expect(
      view.state.log.filter((entry) => entry.node === '2.1').map((entry) => entry.event),
    ).toEqual(['start'])
    // 已走边：1.1 做过、2.1 正在做。
    expect(takenEdges(view.document, view.state)).toContain('1.1->2.1')
    // 甘特：1.1 有非零段。
    const spans = runSpans(view.state, view.summary.createdAt, Date.now())
    const span = spans.steps.get('1.1')?.[0]
    expect(span).toBeDefined()
    // 不是零长度：startedAt 与 finishedAt 之间有时长（R1-8）。
    expect(span?.to).not.toBe(span?.from)
    // 游标：最后做完的是 1.1，正在做的是 2.1（不再把 1.1 当当前步骤）。
    const cursor = runCursor(view.document, view.state)
    expect(cursor.last.at(-1)?.node).toBe('1.1')
    expect(cursor.running).toContain('2.1')
  })

  it('apply 用 patch 的 at/from 写区间：两段都有宽度，总跨度 = 首末事件差（1000ms）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 事件时间：1.1 在 1000→1500，2.1 在 1500→2000。
    expect(
      derived.apply(task.name, {
        nodes: {
          '1.1': { status: 'done', at: 1_500, from: 1_000 },
          '2.1': { status: 'done', at: 2_000, from: 1_500 },
        },
      }),
    ).toBe(true)
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    expect(view.state.nodes['1.1']).toMatchObject({
      status: 'done',
      startedAt: new Date(1_000).toISOString(),
      finishedAt: new Date(1_500).toISOString(),
    })
    const spans = runSpans(view.state, 0, 0)
    const first = spans.steps.get('1.1')?.[0]
    const second = spans.steps.get('2.1')?.[0]
    expect(first).toMatchObject({ from: 1_000, to: 1_500 })
    expect(second).toMatchObject({ from: 1_500, to: 2_000 })
    // 每段都有宽度：甘特条不再是 0 宽。
    expect(first?.to).not.toBe(first?.from)
    expect(second?.to).not.toBe(second?.from)
    // 总跨度 = 首末事件时间差。
    expect((second?.to ?? 0) - (first?.from ?? 0)).toBe(1_000)
  })

  it('patch 不带 at 时回退 now：finishedAt 是本次 apply 的时刻（行为不变）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    const before = Date.now()
    derived.apply(task.name, { nodes: { '1.1': { status: 'done' } } })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    const node = view.state.nodes['1.1']
    expect(Date.parse(node?.finishedAt ?? '')).toBeGreaterThanOrEqual(before)
    // 没有 from：startedAt 退回实例的上一状态时间（与改动前一致），区间不是零宽。
    expect(node?.startedAt).toBeDefined()
    // `updatedAt` 也回退 `now`：没有 at 时横轴右端就是这次 apply 的时刻（R1-1）。
    expect(Date.parse(view.state.updatedAt)).toBeGreaterThanOrEqual(before)
  })

  it('runSpans 的 end 不被实例创建时刻拉长：耗时 = 首末事件差（R1-1）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 两段有事件时间：1000→1500、1500→2000（与 `apply 用 patch 的 at/from` 同形）。
    derived.apply(task.name, {
      nodes: {
        '1.1': { status: 'done', at: 2000, from: 1000 },
        '2.1': { status: 'done', at: 2500, from: 2000 },
      },
    })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    // `createdAt` 用最早步骤时间（不是实例创建时刻），否则 `runSpans` 的右端会被拉到「现在」。
    expect(view.summary.createdAt).toBe(1000)
    expect(Date.parse(view.state.updatedAt)).toBe(2500)
    const spans = runSpans(view.state, view.summary.createdAt, 99_999)
    expect(spans.end).toBe(2500)
    expect(spans.end - spans.start).toBe(1500)
  })

  it('旧 startedAt 早于事件时间也要修：与甘特条不再自相矛盾（R2-2）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 第一次：事件时间 1000 → startedAt = 1000（早于后面的事件时间）。
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 1000, from: 1000 } } })
    // 第二次（状态没变 → changed 假）：事件时间 4000→5000。
    // 守卫版「旧值早于 at 就保留」会停在 1000，与甘特条的 1s 自相矛盾（R2-2）。
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 5000, from: 4000 } } })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    const node = view.state.nodes['1.1']
    expect(node?.startedAt).toBe(new Date(4000).toISOString())
    expect(node?.finishedAt).toBe(new Date(5000).toISOString())
  })

  it('running 节点不被时间修正碰：不写 finishedAt、startedAt 保持真实开始时间（R1-1）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    derived.apply(task.name, { nodes: { '1.1': { status: 'running' } } })
    const running = derived.view(derivedId(task.name))
    if (running === undefined || running.state === null) throw new Error('实例应该在')
    const started = running.state.nodes['1.1']?.startedAt
    expect(started).toBeDefined()
    // 再 apply 一次（状态没变 → changed 假），带事件时间。
    derived.apply(task.name, { nodes: { '1.1': { status: 'running', at: 2000, from: 1000 } } })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    const node = view.state.nodes['1.1']
    // 运行中的步骤没有「结束」时间；开始时间也不该被改早。
    expect(node?.finishedAt).toBeUndefined()
    expect(node?.startedAt).toBe(started)
  })

  it('多轮流水只修最后一组：历史轮次的时间不动（R1-2）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 两轮：1000→2000、4000→5000（都是 done，第二次是 unchanged 的带 at apply）。
    derived.apply(task.name, { nodes: { '1.1': { status: 'running', at: 1000, from: 1000 } } })
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 2000, from: 1000 } } })
    derived.apply(task.name, { nodes: { '1.1': { status: 'running', at: 4000, from: 4000 } } })
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 5000, from: 4000 } } })
    // 再一次 unchanged apply：只该修最后一组。
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 5000, from: 4000 } } })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    const times = view.state.log.filter((entry) => entry.node === '1.1').map((entry) => entry.at)
    // 第一轮（1000/2000）保留；不是全被改成 4000/5000。
    expect(times[0]).toBe(new Date(1000).toISOString())
    expect(times).toContain(new Date(2000).toISOString())
    expect(times.at(-1)).toBe(new Date(5000).toISOString())
  })

  it('状态没变也按事件时间修正旧实例的时间：甘特条不停在旧时刻（R2-1）', () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    // 旧实例：甘特条改动前 apply 的——没有 at，时间是当时的 now。
    derived.apply(task.name, { nodes: { '1.1': { status: 'done' } } })
    const before = derived.view(derivedId(task.name))
    if (before === undefined || before.state === null) throw new Error('实例应该在')
    const stale = before.state.nodes['1.1']?.finishedAt
    // 再 apply 一次（状态还是 done → changed 假），这次带事件时间。
    derived.apply(task.name, { nodes: { '1.1': { status: 'done', at: 2000, from: 1000 } } })
    const view = derived.view(derivedId(task.name))
    if (view === undefined || view.state === null) throw new Error('实例应该在')
    const node = view.state.nodes['1.1']
    expect(node?.startedAt).toBe(new Date(1000).toISOString())
    expect(node?.finishedAt).toBe(new Date(2000).toISOString())
    expect(node?.finishedAt).not.toBe(stale)
    // 合成流水也跟着改（甘特条按流水画段）。
    const events = view.state.log.filter((entry) => entry.node === '1.1')
    expect(events.map((entry) => entry.at)).toEqual([
      new Date(1000).toISOString(),
      new Date(2000).toISOString(),
    ])
    expect(Date.parse(view.state.updatedAt)).toBe(2000)
  })

  it('viewer 先建实例、owner 后到（图没变）：owner 会话仍会写上（R1-1）', async () => {
    const task = followTask()
    const deps = {
      follow: { index: async () => ({ tasks: [task], byName: new Map([[task.name, task]]) }) },
      derived,
      sessionQuery: () => undefined,
    }
    // viewer（工作流中心直接开图）：建实例但不认领会话。
    await ensureDerived(deps, task.fact, 'viewer', { owner: false })
    expect(derived.sessionOf(task.name)).toBeUndefined()
    // owner 后到、图没变：仍要写上会话。
    await ensureDerived(deps, task.fact, 'owner', { owner: true })
    expect(derived.sessionOf(task.name)).toBe('owner')
  })

  it('ensureDerived(owner) 写投影：cursor + document（R1-7）', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wl-projection-ensure-'))
    try {
      const task = followTask()
      const deps = {
        follow: { index: async () => ({ tasks: [task], byName: new Map([[task.name, task]]) }) },
        derived,
        dataDir: () => dataDir,
        sessionQuery: () => ({
          readSession: async () => [
            {
              type: 'tool/call',
              seq: 7,
              time: 1796000000000,
              data: {
                name: 'bash',
                arguments: JSON.stringify({ command: 'specrune task create --title 演示任务' }),
              },
            },
          ],
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const result = await ensureDerived(deps, task.fact, 'session-a', { owner: true })
      const saved = await readProjection(dataDir, task.fact.taskRef)
      expect(saved?.document).toEqual(result?.document)
      expect(saved?.cursor).toEqual({ seq: 7, time: 1796000000000 })

      // viewer 不写投影（R1-1）：先删掉再走 viewer，投影仍为空。
      await rm(dataDir, { recursive: true, force: true })
      await ensureDerived(deps, task.fact, 'viewer', { owner: false })
      expect(await readProjection(dataDir, task.fact.taskRef)).toBeNull()
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('fast path：会话没新事件时 ensureDerived 直接用投影的 document（需求 3）', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wl-projection-fast-'))
    try {
      const task = followTask()
      const sessionQuery = {
        readSession: async () => [
          {
            type: 'tool/call',
            time: 4000,
            data: {
              name: 'bash',
              arguments: JSON.stringify({ command: 'specrune task create --title 演示任务' }),
            },
          },
        ],
        traceSession: async () => ({ descendants: [] }),
      }
      const deps = {
        follow: { index: async () => ({ tasks: [task], byName: new Map([[task.name, task]]) }) },
        derived,
        dataDir: () => dataDir,
        sessionQuery: () => sessionQuery,
      }
      await saveProjection(dataDir, {
        task: task.fact,
        cursor: { seq: 1, time: 4000 },
        steps: [{ id: '2.1', title: '实现' }],
        document: {
          nodes: [
            { id: '9.9', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: '哨兵' } },
          ],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
        savedAt: new Date().toISOString(),
      })
      const result = await ensureDerived(deps, task.fact, 'session-a', { owner: true })
      // 走 fast path 才会用投影里的哨兵；慢路径会重算出真实图。
      // 哨兵 `9.9` 还在 = fast path 命中了投影（没读会话）；图结构按当前 taskDir 重建，
      // 所以投影 steps 里的步骤与存在的资源也会补进来。
      expect(result?.document.nodes.map((node) => node.id)).toContain('9.9')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('图增长时更新 updatedAt（R1-5）', async () => {
    const task = followTask()
    const first = derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: [{ id: '1.1', title: '需求' }] }),
      session: 'session-a',
      cwd: taskDir,
    })
    const before = first.state.updatedAt
    await new Promise((resolve) => setTimeout(resolve, 5))
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    expect(derived.view(first.id)?.state?.updatedAt).not.toBe(before)
  })

  it('实例 id 由图名确定性推导：重启后同一个任务还是同一个 id', () => {
    const { task, instance } = prepare()
    expect(instance.id).toBe(derivedId(task.name))
    const fresh = new DerivedRuns()
    const again = fresh.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    expect(again.id).toBe(instance.id)
  })

  it('请求没带会话：有实例时用实例记录的会话（R2-3）', async () => {
    prepare()
    const deps = makeDeps()
    await dispatchFollow(deps, 'follow/control', {
      action: 'resume',
      workflow: '演示任务',
    })
    expect((deps.sessions as unknown as { sends: { session: string }[] }).sends[0]?.session).toBe(
      'session-a',
    )
  })

  it('请求没带会话、也没有实例：blocked（R2-3）', async () => {
    const result = await dispatchFollow(makeDeps(), 'follow/control', {
      action: 'pause',
      workflow: '演示任务',
    })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('blocked')
  })

  it('暂停 / 继续落在实例记录的会话上，而不是请求里的会话（R1-6）', async () => {
    prepare()
    const deps = makeDeps()
    await dispatchFollow(deps, 'follow/control', {
      action: 'pause',
      workflow: '演示任务',
      session: 'session-b',
    })
    expect((deps.sessions as unknown as { stops: string[] }).stops).toEqual(['session-a'])

    await dispatchFollow(deps, 'follow/control', {
      action: 'resume',
      workflow: '演示任务',
      session: 'session-b',
    })
    expect((deps.sessions as unknown as { sends: { session: string }[] }).sends[0]?.session).toBe(
      'session-a',
    )
  })
})

describe('派生图：版本 / 改名 / 导出都 blocked（不报 not_found）', () => {
  /** 失败信封：返回 code 与文案。 */
  const failure = (result: unknown): { code: string; message: string } => {
    const failed = result as { ok: false; error: { code: string; message: string } }
    expect(failed.ok).toBe(false)
    return failed.error
  }

  it('graph/versionSave：派生图 blocked；文件图照常存成 v1', async () => {
    expect(
      failure(
        await dispatchGraph(makeDeps(), 'graph/versionSave', { name: '演示任务', note: '存一版' }),
      ),
    ).toMatchObject({ code: 'blocked', message: '跟随 SpecRune 任务的派生图实时生成，不存版本' })

    const saved = await dispatchGraph(makeDeps(), 'graph/versionSave', { name: '我的图', note: '' })
    expect(saved.ok).toBe(true)
    expect((saved as { ok: true; value: { version: { n: number } } }).value.version.n).toBe(1)
  })

  it('graph/versionLoad / graph/versionDelete / versionRestore / versionNote：派生图 blocked', async () => {
    for (const endpoint of [
      'graph/versionLoad',
      'graph/versionDelete',
      'graph/versionRestore',
      'graph/versionNote',
    ] as const) {
      const error = failure(await dispatchGraph(makeDeps(), endpoint, { name: '演示任务', n: 1 }))
      expect(error.code).toBe('blocked')
      expect(error.message).toBe('跟随 SpecRune 任务的派生图实时生成，不存版本')
    }
  })

  it('graph/rename：源是派生图 → blocked（名字由任务标题决定）；目标撞派生图名仍是 conflict', async () => {
    expect(
      failure(await dispatchGraph(makeDeps(), 'graph/rename', { name: '演示任务', to: '改个名' })),
    ).toMatchObject({ code: 'blocked', message: '派生图名由任务标题决定，不能改名' })

    // 目标名撞派生图：文件图改名照旧被挡（这条路径没变）。
    const conflict = failure(
      await dispatchGraph(makeDeps(), 'graph/rename', { name: '我的图', to: '演示任务' }),
    )
    expect(conflict.code).toBe('conflict')
  })

  it('pack/scan / pack/export：派生图 blocked（不报 not_found）', async () => {
    for (const endpoint of ['pack/scan', 'pack/export'] as const) {
      const error = failure(
        await dispatchPack(makeDeps(), endpoint, { name: '演示任务', versions: [1] }),
      )
      expect(error).toMatchObject({ code: 'blocked', message: '派生图不能导出为包' })
    }
  })
})

describe('派生图的设置与派发计划', () => {
  /** 失败信封：返回 code 与文案。 */
  const failure = (result: unknown): { code: string; message: string } => {
    const failed = result as { ok: false; error: { code: string; message: string } }
    expect(failed.ok).toBe(false)
    return failed.error
  }

  /** 派生图保存时提交的整图：图内容照旧是现场生成的，只有设置是用户改的。 */
  const docWith = (settings: WorkflowSettings): WorkflowDocument => ({
    ...deriveDocument({ task: followTask().fact, steps: followTask().steps }),
    settings,
  })

  const settingsFile = (): string => join(dataDir, 'derived-settings', '演示任务.json')

  it('graph/save 写 derived-settings（不写图文件）；再次 derive 设置仍在，不被派生默认值覆盖', async () => {
    const saved = await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: docWith({
        outputRoot: 'out/review',
        mode: 'subagent',
        reuse: 'fresh',
        setGoal: false,
        runState: true,
      }),
      baseHash: '',
    })
    expect(saved.ok).toBe(true)
    // 派生图仍不落盘（与布局 / 版本那几条防线一致）。
    expect(existsSync(join(dataDir, 'workflows', '演示任务.json'))).toBe(false)
    expect(JSON.parse(await readFile(settingsFile(), 'utf8'))).toMatchObject({
      outputRoot: 'out/review',
      mode: 'subagent',
      reuse: 'fresh',
      setGoal: false,
      runState: true,
    })

    // 下一次 derive（ensureDerived 重算）读设置文件、合并在派生默认值之上：用户的赢。
    const result = await ensureDerived(makeDeps(), followTask().fact, 'session-a', {
      owner: true,
    })
    expect(result?.document.settings).toMatchObject({
      outputRoot: 'out/review',
      mode: 'subagent',
      reuse: 'fresh',
      setGoal: false,
      runState: true,
    })
  })

  it('`outputRoot: "."`（明确要工作区根目录）存得下：重新打开图仍显示 `.`，不是默认根目录', async () => {
    await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: docWith({ outputRoot: '.' }),
      baseHash: '',
    })
    expect(await readDerivedSettings(dataDir, '演示任务')).toEqual({ outputRoot: '.' })

    const loaded = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(loaded.ok).toBe(true)
    const value = (loaded as { ok: true; value: { document: WorkflowDocument } }).value
    expect(value.document.settings?.outputRoot).toBe('.')
  })

  it('设置文件缺失时派生图仍用默认设置（`. / 工作区根），不因为读不到而打不开', async () => {
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()
    const loaded = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(loaded.ok).toBe(true)
    const value = (loaded as { ok: true; value: { document: WorkflowDocument } }).value
    expect(value.document.settings?.outputRoot).toBe('.')
  })

  it('实例里的图是改设置之前生成的：graph/load 仍按现值合并（不显示旧设置）', async () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      // 实例的图自带旧设置（派生默认值）。
      document: deriveDocument({ task: task.fact, steps: task.steps }),
      session: 'session-a',
      cwd: taskDir,
    })
    await saveDerivedSettings(dataDir, '演示任务', { outputRoot: 'out/new', mode: 'team' })

    const loaded = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(loaded.ok).toBe(true)
    const value = (loaded as { ok: true; value: { document: WorkflowDocument } }).value
    expect(value.document.settings).toMatchObject({ outputRoot: 'out/new', mode: 'team' })
  })

  it('plan/build 对派生图出计划（不报「图 X 不存在」）：从实例的 document 编译', async () => {
    const task = followTask()
    // 先按 `run/latest` 的同一入口建实例（画布打开派生图后就是它的常态）。
    const deps = makeDeps()
    await ensureDerived(deps, task.fact, undefined, { owner: false })
    expect(derived.documentOf(task.name)).toBeDefined()

    const result = await dispatchPlan(deps, 'plan/build', { name: task.name })
    expect(result.ok).toBe(true)
    const value = (
      result as {
        ok: true
        value: { plan: string; problems: unknown[]; payloadPaths: Record<string, string> }
      }
    ).value
    expect(value.problems).toEqual([])
    // 计划里列出了派生图的步骤与它对应的任务描述（任务描述的正文写在 tasks/*.md 里）。
    expect(value.plan).toContain('2.1')
    expect(value.payloadPaths['2.1']).toContain('2.1.md')
  })

  it('plan/build 按当前 taskDir 重建：归档任务的计划里写的是 archive 路径（R1-3）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-plan-archived-'))
    try {
      const base = followTask()
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      // 归档目录里**有** prd.md：按当前 taskDir 重建时资源节点会指向它。
      await writeFile(join(archivedDir, 'prd.md'), '# prd\n')
      const scoped: FollowTask = {
        ...base,
        fact: {
          ...base.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [scoped], byName: new Map([[scoped.name, scoped]]) }
      // 旧活跃目录里**也**写一份 prd.md：这样投影的 `document` 才会带资源节点（旧路径），
      // 「计划不含旧路径」这条负断言才有意义（否则资源节点根本不生成，断言恒真）。
      const staleDir = join(taskDir, '12-01-demo')
      await mkdir(staleDir, { recursive: true })
      await writeFile(join(staleDir, 'prd.md'), '# prd\n')
      // 投影是归档前写的：`document` 里的资源路径指向**旧活跃目录**，而那里已经没有 prd.md。
      const projected = deriveDocument({
        task: {
          ...scoped.fact,
          taskRef: '.specrune/tasks/12-01-demo',
          taskDir: join(taskDir, '12-01-demo'),
        },
        steps: [{ id: '2.1', title: '实施' }],
      })
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          // 投影记的 `task` 是**归档前**的（旧 taskRef / 旧 taskDir）——重建必须用**当前**的 `task.fact`。
          task: {
            ...scoped.fact,
            taskRef: '.specrune/tasks/12-01-demo',
            taskDir: join(taskDir, '12-01-demo'),
          },
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '2.1', title: '实施' }],
          document: projected,
          savedAt: new Date().toISOString(),
        }),
      )
      const deps = { ...makeDeps({ dataDir: () => dir }), derived: new DerivedRuns() }
      const result = await dispatchPlan(deps, 'plan/build', { name: scoped.name })
      expect(result.ok).toBe(true)
      const value = (result as { ok: true; value: { plan: string } }).value
      // 计划里有「## 资源」段，逐项列资源路径：重建后写的是 archive 路径，旧活跃路径不出现。
      expect(value.plan).toContain('archive/2026-12/12-01-demo')
      expect(value.plan).not.toContain('.specrune/tasks/12-01-demo/prd.md')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('ensureDerived 的 fast path（cursor 命中）也按当前 taskDir 重建：资源路径是 archive（R1-4）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-fast-archived-'))
    try {
      const base = followTask()
      const archivedDir = join(taskDir, 'archive', '2026-12', '12-01-demo')
      await mkdir(archivedDir, { recursive: true })
      await writeFile(join(archivedDir, 'prd.md'), '# prd\n')
      const scoped: FollowTask = {
        ...base,
        fact: {
          ...base.fact,
          taskRef: '.specrune/tasks/archive/2026-12/12-01-demo',
          taskDir: archivedDir,
        },
      }
      index = { tasks: [scoped], byName: new Map([[scoped.name, scoped]]) }
      const projected = deriveDocument({
        task: {
          ...scoped.fact,
          taskRef: '.specrune/tasks/12-01-demo',
          taskDir: join(taskDir, '12-01-demo'),
        },
        steps: [],
      })
      const cursorTime = 1_800_000_000_000
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          version: PROJECTION_VERSION,
          signals: SIGNALS_REV,
          task: scoped.fact,
          cursor: { seq: 5, time: cursorTime },
          steps: [{ id: '1.0', title: '创建', at: cursorTime }],
          document: projected,
          savedAt: new Date().toISOString(),
        }),
      )
      // 会话游标与投影一致 → 走 fast path（复用投影、不读会话）。
      const deps = {
        ...makeDeps({ dataDir: () => dir }),
        sessionQuery: () => ({
          // `readSessionCursor` 的 `seq` = 最后一个事件的 `seq`（没有就用事件数）：
          // 给 5 条才能和投影的 `cursor.seq: 5` 命中，从而走 **fast path（缓存分支）**。
          readSession: async () => ({
            session: { cwd: taskDir },
            events: Array.from({ length: 5 }, (_, index) => ({
              type: 'tool/call',
              seq: index + 1,
              time: index === 4 ? cursorTime : cursorTime - (4 - index) * 1000,
              data: { name: 'bash', arguments: JSON.stringify({ command: 'ls' }) },
            })),
          }),
          traceSession: async () => ({ descendants: [] }),
        }),
      }
      const result = await ensureDerived(deps as never, scoped.fact, 's', { owner: true })
      const doc = result?.document
      if (doc === undefined) throw new Error('应该有图')
      const prd = doc.nodes.find((node) => node.id === 'task-prd')
      const item = (prd?.data as { items?: { value: string }[] } | undefined)?.items?.[0]
      expect(item?.value).toContain('archive/2026-12/12-01-demo/prd.md')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('plan/build 对没有实例、没有投影的派生图也能出计划（按 phase 现场生成）', async () => {
    expect(derived.documentOf('演示任务')).toBeUndefined()
    expect(await readProjection(dataDir, '.specrune/tasks/12-01-demo')).toBeNull()

    const result = await dispatchPlan(makeDeps(), 'plan/build', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { plan: string; problems: unknown[] } }).value
    expect(value.problems).toEqual([])
    expect(value.plan).toContain('2.1')
  })

  it('图名不是派生图时 plan/build 仍回 not_found（不把不存在的图编出一份计划）', async () => {
    const error = failure(await dispatchPlan(makeDeps(), 'plan/build', { name: '不存在的图' }))
    expect(error.code).toBe('not_found')
    expect(error.message).toBe('图 不存在的图 不存在')
  })

  it('文件图 plan/build 行为不变（与 compileWorkflow 的结果一致）', async () => {
    const document: WorkflowDocument = {
      nodes: [
        {
          id: 'a',
          type: 'wfNode',
          position: { x: 0, y: 0 },
          data: { label: 'A', prompt: '做 A' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const saved = await dispatchGraph(makeDeps(), 'graph/save', {
      name: '我的图',
      document,
      baseHash: null,
    })
    expect(saved.ok).toBe(true)

    const result = await dispatchPlan(makeDeps(), 'plan/build', { name: '我的图' })
    const direct = await compileWorkflow(repository, dataDir, '我的图')
    expect(result).toEqual(direct.ok ? { ok: true, value: direct.result } : { ok: false })
  })
})

describe('派生图的结构告警：分支边语义与资源终态', () => {
  /** 派生图的全部校验问题（含 hint）：用真图跑 `validateDocument`。 */
  const codes = (document: WorkflowDocument): string[] =>
    reportProblems(validateDocument(document, { workflowName: '演示任务', maxNodes: 200 })).map(
      (problem) => problem.code,
    )

  const derived = (
    ids: readonly string[],
    phase: 'plan' | 'execute' | 'finish' = 'execute',
  ): WorkflowDocument =>
    deriveDocument({
      task: { ...followTask().fact, phase },
      steps: ids.map((id) => ({ id, title: id })),
    })

  it('2.1/2.2/2.3/2.4 都在：环 2.1→2.2→2.3 有带条件的出口，不报 loop_without_exit', () => {
    const document = derived(['2.1', '2.2', '2.3', '2.4'])
    const cycle = analyzeGraph(document).cycles.find((entry) => entry.nodes.includes('2.3'))
    expect(cycle?.nodes).toEqual(['2.1', '2.2', '2.3'])
    // 2.3 → 2.4 是「修复失败回滚」（fail），环才有出口。
    expect(cycle?.exits).toEqual(['2.3->2.4#fail'])
    expect(codes(document)).not.toContain('loop_without_exit')
  })

  it('缺 2.3（任务 A 的坏投影）：2.2 的出边全带条件，不报 mixed_conditional_edges', () => {
    const document = derived(['2.1', '2.2', '2.4', '3.2'])
    // pass → 3.2、fail → 2.4（2.3 没触发，2.4 挂到 fail 分支）：两条都是条件边。
    expect(
      document.edges
        .filter((edge) => edge.source === '2.2')
        .map((edge) => edge.id)
        .sort(),
    ).toEqual(['2.2->2.4#fail', '2.2->3.2#pass'])
    expect(codes(document)).not.toContain('mixed_conditional_edges')
    // 条件分支**穷尽**了（pass + fail 都有），不再报 branch_not_exhaustive。
    expect(codes(document)).not.toContain('branch_not_exhaustive')
  })

  it('任务完成（phase finish）：产物是终态成品，不报 resource_unread；进行中仍报', async () => {
    await writeFile(join(taskDir, 'review.md'), '# review\n')
    // 2.2 写 review.md、2.3 读它；缺 2.3 时没人读，而 2.2 还有下游 3.2（不是图上的终点）。
    const steps = ['2.1', '2.2', '3.2']
    expect(codes(derived(steps, 'execute'))).toContain('resource_unread')
    expect(codes(derived(steps, 'finish'))).not.toContain('resource_unread')
  })
})

describe('stale 投影重算：用当前会话补回缺的步骤', () => {
  /** 一个只认得出本任务的会话事件（`task create` + 若干 `--step`）。 */
  const events = (...steps: string[]): unknown[] => [
    {
      type: 'tool/call',
      data: {
        name: 'bash',
        arguments: JSON.stringify({ command: 'specrune task create "演示任务" --slug 12-01-demo' }),
      },
    },
    ...steps.map((id) => ({
      type: 'tool/call',
      data: {
        name: 'bash',
        arguments: JSON.stringify({ command: `specrune context --mode phase --step ${id}` }),
      },
    })),
  ]

  /** 任务目录用 `12-01-demo`：`matchesTaskRef` 靠目录名认出「这个会话做过本任务」。 */
  const scopedTask = async (dir: string): Promise<FollowTask> => {
    const scopedDir = join(dir, '12-01-demo')
    await mkdir(scopedDir, { recursive: true })
    await writeFile(join(scopedDir, 'prd.md'), '# prd\n')
    const base = followTask()
    return {
      ...base,
      fact: { ...base.fact, taskDir: scopedDir },
      steps: [
        { id: '1.0', title: '创建任务' },
        { id: '1.1', title: '需求' },
        { id: '2.1', title: '实施' },
      ],
    }
  }

  /** 一份旧格式（无 `version` → `stale`）投影：图里只有 1.0，缺 1.1 / 2.1。 */
  const writeStale = async (dir: string, task: FollowTask): Promise<void> => {
    await mkdir(join(dir, 'projections'), { recursive: true })
    await writeFile(
      join(dir, 'projections', '12-01-demo.json'),
      JSON.stringify({
        task: task.fact,
        cursor: { seq: 0, time: 1 },
        steps: [{ id: '1.0', via: 'main' }],
        document: deriveDocument({ task: task.fact, steps: [{ id: '1.0', title: '创建任务' }] }),
        savedAt: new Date().toISOString(),
      }),
    )
  }

  it('graph/load：会话认得出任务 → 用重算的步骤，补上投影缺的 1.1 / 2.1', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-load-'))
    try {
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await writeStale(dir, task)
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({ readSession: async () => events('1.1', '2.1') }),
      })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 's' })
      expect(result.ok).toBe(true)
      const document = (result as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      expect(document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
        '2.1',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('产物证据补的步骤要按任务定义的顺序插入（1.1 在 1.0 与 2.1 之间，不是排到最后）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-artifact-order-'))
    try {
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await writeFile(join(task.fact.taskDir, 'prd.md'), `# prd\n${'内容'.repeat(400)}`)
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          // 投影只有 1.0 和 2.1（缺 1.1）。
          steps: [
            { id: '1.0', via: 'main' },
            { id: '2.1', via: 'main' },
          ],
          document: deriveDocument({
            task: task.fact,
            steps: [
              { id: '1.0', title: '创建任务' },
              { id: '2.1', title: '实施' },
            ],
          }),
          savedAt: new Date().toISOString(),
        }),
      )
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({ readSession: async () => [] }),
      })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 'viewer' })
      expect(result.ok).toBe(true)
      const document = (result as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      // 顺序必须是 1.0 → 1.1 → 2.1（按任务定义），否则 1.1 会被排到最后并连错相邻链。
      expect(document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
        '2.1',
      ])
      // 相邻链：1.0→1.1、1.1→2.1 存在，且没有 1.0→2.1 的跳过边。
      const ids = new Set(document.edges.map((edge) => `${edge.source}->${edge.target}`))
      expect(ids.has('1.0->1.1')).toBe(true)
      expect(ids.has('1.1->2.1')).toBe(true)
      expect(ids.has('1.0->2.1')).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('graph/load：会话认不出、也无 owner，但任务目录已有 prd.md 实质内容 → 产物证据补 1.1', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-artifact-evidence-'))
    try {
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      // 产物证据：prd.md 有实质内容（>800 字节，非 create 骨架）。
      await writeFile(join(task.fact.taskDir, 'prd.md'), `# prd\n${'内容'.repeat(400)}`)
      await writeStale(dir, task) // 无 session 字段的老投影
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({ readSession: async () => [] }),
      })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 'viewer' })
      expect(result.ok).toBe(true)
      const document = (result as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      expect(document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('graph/load：打开会话认不出、但投影记了 owner 会话 → 用 owner 重算（补回 1.1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-owner-'))
    try {
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main' }],
          document: deriveDocument({ task: task.fact, steps: [{ id: '1.0', title: '创建任务' }] }),
          savedAt: new Date().toISOString(),
          // 投影记录了 owner 会话：打开图的是另一个会话（viewer），它没有这个任务的历史。
          session: 'owner',
        }),
      )
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({
          readSession: async (id: string) => (id === 'owner' ? events('1.1', '2.1') : []),
        }),
      })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 'viewer' })
      expect(result.ok).toBe(true)
      const document = (result as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      expect(document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual([
        '1.0',
        '1.1',
        '2.1',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('graph/load：会话认不出任务（空）→ 用投影的 steps，不报错', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-load-unknown-'))
    try {
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await writeStale(dir, task)
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({ readSession: async () => [] }),
      })
      const result = await dispatchGraph(deps, 'graph/load', { name: task.name, session: 's' })
      expect(result.ok).toBe(true)
      const document = (result as { ok: true; value: { document: WorkflowDocument } }).value
        .document
      expect(document.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual(['1.0'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 恢复：重算只认出 1 步时，与投影的步骤取并集（不能只剩一步）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-union-steps-'))
    try {
      resetRestoreThrottle()
      clearSessionCache()
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await mkdir(join(dir, 'projections'), { recursive: true })
      const six = ['1.0', '1.1', '2.1']
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: six.map((id) => ({ id, via: 'main' })),
          document: deriveDocument({
            task: task.fact,
            steps: six.map((id) => ({ id, title: id })),
          }),
          savedAt: new Date().toISOString(),
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({
        dataDir: () => dir,
        // 会话里只认得出最终一步（2.1）。
        sessionQuery: () => ({ readSession: async () => events('2.1') }),
      })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
      expect(listed.ok).toBe(true)
      expect(
        fresh
          .documentOf(task.name)
          ?.nodes.filter((node) => isStep(node))
          .map((node) => node.id),
      ).toEqual(six)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 恢复：打开会话认不出、但投影记了 owner → 用 owner 重算（补回 1.1）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stale-restore-owner-'))
    try {
      resetRestoreThrottle()
      clearSessionCache()
      const task = await scopedTask(dir)
      index = { tasks: [task], byName: new Map([[task.name, task]]) }
      await mkdir(join(dir, 'projections'), { recursive: true })
      await writeFile(
        join(dir, 'projections', '12-01-demo.json'),
        JSON.stringify({
          task: task.fact,
          cursor: { seq: 0, time: 1 },
          steps: [{ id: '1.0', via: 'main' }],
          document: deriveDocument({ task: task.fact, steps: [{ id: '1.0', title: '创建任务' }] }),
          savedAt: new Date().toISOString(),
          session: 'owner',
        }),
      )
      const fresh = new DerivedRuns()
      const deps = makeDeps({
        dataDir: () => dir,
        sessionQuery: () => ({
          readSession: async (id: string) => (id === 'owner' ? events('1.1', '2.1') : []),
        }),
      })
      const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', {
        session: 'viewer',
      })
      expect(listed.ok).toBe(true)
      expect(
        fresh
          .documentOf(task.name)
          ?.nodes.filter((node) => isStep(node))
          .map((node) => node.id),
      ).toEqual(['1.0', '1.1', '2.1'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('run/list 恢复：会话认得出任务 → 恢复出的图含投影缺的步骤；认不出 → 用投影的 steps', async () => {
    for (const [label, sessionEvents, expected] of [
      ['认得出', events('1.1', '2.1'), ['1.0', '1.1', '2.1']],
      ['认不出', [], ['1.0']],
    ] as const) {
      const dir = await mkdtemp(join(tmpdir(), 'wl-stale-restore-'))
      try {
        resetRestoreThrottle()
        clearSessionCache()
        const task = await scopedTask(dir)
        index = { tasks: [task], byName: new Map([[task.name, task]]) }
        await writeStale(dir, task)
        const fresh = new DerivedRuns()
        const deps = makeDeps({
          dataDir: () => dir,
          sessionQuery: () => ({ readSession: async () => [...sessionEvents] }),
        })
        const listed = await dispatchRun({ ...deps, derived: fresh }, 'run/list', { session: 's' })
        expect(listed.ok, label).toBe(true)
        expect(
          fresh
            .documentOf(task.name)
            ?.nodes.filter((node) => isStep(node))
            .map((node) => node.id),
          label,
        ).toEqual(expected)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  })
})
