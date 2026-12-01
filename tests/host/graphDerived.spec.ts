/**
 * 派生图的 RPC 面：list 追加、load 现场生成、save/delete 拒绝、run/start 拒绝、触发器拒绝、
 * 暂停 / 继续。
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deriveDocument } from '../../src/host/deriveGraph.ts'
import type { FollowIndex, FollowTask } from '../../src/host/followTasks.ts'
import { dispatchFollow } from '../../src/host/rpc/follow.ts'
import { dispatchGraph } from '../../src/host/rpc/graph.ts'
import { dispatchRun } from '../../src/host/rpc/run.ts'
import type { RpcDeps } from '../../src/host/rpc/shared.ts'
import { DerivedRuns, derivedId } from '../../src/host/runs/derived.ts'
import { RunService } from '../../src/host/runs/service.ts'
import { followPatch } from '../../src/host/specruneTask.ts'
import { createRepository, type Repository } from '../../src/host/store/repository.ts'
import type { WorkflowTrigger } from '../../src/host/triggers/graphs.ts'
import type { FireInput } from '../../src/host/triggers/launcher.ts'
import { Launcher, SKIP_FOLLOW } from '../../src/host/triggers/launcher.ts'
import type { RunEnds } from '../../src/host/triggers/runEnd.ts'
import type { TriggerRun } from '../../src/host/triggers/runRecords.ts'
import type { SessionPort } from '../../src/host/triggers/sessions.ts'
import type { TriggerStore } from '../../src/host/triggers/store.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

let dataDir: string
let taskDir: string
let repository: Repository
let index: FollowIndex
let derived: DerivedRuns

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

const makeDeps = (overrides: Partial<Record<string, unknown>> = {}): RpcDeps => {
  const sessions = {
    stops: [] as string[],
    sends: [] as { session: string; text: string }[],
    async stop(session: string) {
      sessions.stops.push(session)
    },
    async send(session: string, text: string) {
      sessions.sends.push({ session, text })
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
      // 没有实例：按 execute 补全到第一个执行步骤（1.1 + 2.1），不是 workflow.md 的步骤总数。
      nodeCount: 2,
    })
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

describe('graph/load', () => {
  it('派生图现场生成：按阶段补全的步骤、资源、产出根目录', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument; hash: string } })
      .value
    expect(value.hash).toBe('')
    // 没有实例、也拿不到会话：按 execute 补全到 2.1（1.1 + 2.1），不预绘 2.1 之后的步骤。
    expect(value.document.nodes.map((node) => node.id)).toEqual(['1.1', '2.1', 'task-prd'])
    expect(value.document.settings?.outputRoot).toBe('.specrune/tasks/12-01-demo')
    expect(value.document.edges.map((edge) => edge.id)).toEqual([
      '1.1->2.1',
      '1.1->task-prd',
      'task-prd->2.1',
    ])
  })

  it('跟随实例已存在：用实例里最新的图（打开图看到进度）', async () => {
    const task = followTask()
    derived.ensure({
      workflow: task.name,
      document: deriveDocument({ task: task.fact, steps: [{ id: '1.1', title: '需求' }] }),
      session: 'session-a',
      cwd: taskDir,
    })
    const result = await dispatchGraph(makeDeps(), 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const value = (result as { ok: true; value: { document: WorkflowDocument } }).value
    expect(value.document.nodes.map((node) => node.id)).toEqual(['1.1', 'task-prd'])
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

describe('派生图只读（防线①）', () => {
  it('graph/save 拒绝', async () => {
    const result = await dispatchGraph(makeDeps(), 'graph/save', {
      name: '演示任务',
      document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
      baseHash: '',
    })
    expect(result.ok).toBe(false)
    expect((result as { ok: false; error: { code: string } }).error.code).toBe('blocked')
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
    const deleted = await dispatchRun(makeDeps(), 'run/delete', { id: instance.id })
    expect(deleted.ok).toBe(false)
    expect((deleted as { ok: false; error: { code: string } }).error.code).toBe('blocked')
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
