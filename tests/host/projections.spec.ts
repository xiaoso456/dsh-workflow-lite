/**
 * 投影缓存（J）：读写、坏文件回退、`graph/load` 读投影不读会话。
 */

import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveDocument } from '../../src/host/deriveGraph.ts'
import type { FollowTask } from '../../src/host/followTasks.ts'
import {
  listProjectionSlugs,
  PROJECTION_VERSION,
  projectionPath,
  projectionSlug,
  readProjection,
  SIGNALS_REV,
  saveProjection,
} from '../../src/host/projections.ts'
import { dispatchGraph } from '../../src/host/rpc/graph.ts'
import { DerivedRuns } from '../../src/host/runs/derived.ts'
import { ensureDerived } from '../../src/host/specruneTask.ts'
import { createRepository } from '../../src/host/store/repository.ts'
import { isStep } from '../../src/shared/model.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

let dataDir: string
let taskDir: string
let repository: ReturnType<typeof createRepository>
let index: { tasks: FollowTask[]; byName: Map<string, FollowTask> }

const followTask = (): FollowTask => ({
  name: '演示任务',
  fact: {
    taskRef: '.specrune/tasks/12-03-demo',
    taskDir,
    repoRoot: taskDir,
    title: '演示任务',
    status: 'in_progress',
    phase: 'execute',
    stale: false,
  },
  steps: [
    { id: '1.0', title: '创建任务' },
    { id: '1.4', title: '激活任务' },
    { id: '2.1', title: '实现' },
    { id: '2.2', title: '审查' },
  ],
  nodeCount: 4,
  updatedAt: 1,
  archived: false,
  workspace: taskDir,
})

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wl-projection-data-'))
  taskDir = await mkdtemp(join(tmpdir(), 'wl-projection-task-'))
  repository = createRepository({ dataDir, validate: () => [] })
  const task = followTask()
  index = { tasks: [task], byName: new Map([[task.name, task]]) }
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
  await rm(taskDir, { recursive: true, force: true })
})

const projection = () => {
  const task = followTask().fact
  return {
    task,
    cursor: { seq: 42, time: 1796000000000 },
    steps: [{ id: '1.0', title: '创建任务' }],
    document: deriveDocument({
      task,
      steps: [
        { id: '1.0', title: '创建任务' },
        { id: '2.1', title: '实现' },
        { id: '2.2', title: '审查' },
      ],
    }),
    savedAt: '2026-12-03T00:00:00.000Z',
  }
}

const makeDeps = (readSession: () => Promise<unknown>) => ({
  repository,
  dataDir: () => dataDir,
  limits: () => ({ maxNodes: 200, saveDebounceMs: 400 }),
  runs: {} as never,
  derived: new DerivedRuns(),
  triggers: {} as never,
  sessions: {} as never,
  follow: { index: async () => index },
  sessionQuery: () => ({ readSession: vi.fn(readSession) }),
  config: {} as never,
  pack: {} as never,
})

describe('projections', () => {
  it('slug 用完整 taskRef 归一：归档与活跃同名不冲突（需求 2）', () => {
    expect(projectionSlug('.specrune/tasks/12-03-demo')).toBe('12-03-demo')
    expect(projectionSlug('.specrune/tasks/archive/2026-12/12-03-demo')).toBe(
      'archive-2026-12-12-03-demo',
    )
    expect(projectionPath('/d', '.specrune/tasks/archive/2026-12/foo')).toBe(
      '/d/projections/archive-2026-12-foo.json',
    )
    // 活跃与归档同名：两个不同的文件。
    expect(projectionSlug('.specrune/tasks/foo')).not.toBe(
      projectionSlug('.specrune/tasks/archive/2026-12/foo'),
    )
  })

  it('旧 basename slug 的投影仍能读（兼容旧文件）', async () => {
    const value = projection()
    // 手写一份旧命名的文件（只取最后一段），格式仍是当前版本。
    await mkdir(join(dataDir, 'projections'), { recursive: true })
    await writeFile(
      join(dataDir, 'projections', '12-03-demo.json'),
      JSON.stringify({ ...value, version: PROJECTION_VERSION, signals: SIGNALS_REV }),
      'utf8',
    )
    const read = await readProjection(dataDir, '.specrune/tasks/archive/2026-12/12-03-demo')
    expect(read?.cursor).toEqual(value.cursor)
  })

  it('旧格式投影（没有 version 字段）：document 与 steps 都保留，标 stale（时间要重算）', async () => {
    const value = projection()
    await mkdir(join(dataDir, 'projections'), { recursive: true })
    await writeFile(projectionPath(dataDir, value.task.taskRef), JSON.stringify(value), 'utf8')
    const read = await readProjection(dataDir, value.task.taskRef)
    // 整份作废会让跨会话打开归档任务退回 phase 单步（R1-1）：图与 steps 都仍可用，只是缺 `at`。
    expect(read).not.toBeNull()
    expect(read?.document).toEqual(value.document)
    expect(read?.steps).toEqual(value.steps)
    expect(read?.stale).toBe(true)
  })

  it('listProjectionSlugs：列出有投影的任务 slug（没有目录回空集）', async () => {
    expect(await listProjectionSlugs(dataDir)).toEqual(new Set())
    const value = projection()
    await saveProjection(dataDir, value)
    expect(await listProjectionSlugs(dataDir)).toEqual(
      new Set([projectionSlug(value.task.taskRef)]),
    )
  })

  it('信号版本不符（signals 缺失或过旧）也按「要重算」处理：改了识别逻辑旧缓存自动失效', async () => {
    const value = projection()
    for (const signals of [undefined, SIGNALS_REV - 1]) {
      await mkdir(join(dataDir, 'projections'), { recursive: true })
      await writeFile(
        projectionPath(dataDir, value.task.taskRef),
        JSON.stringify({
          ...value,
          version: PROJECTION_VERSION,
          ...(signals === undefined ? {} : { signals }),
        }),
        'utf8',
      )
      const read = await readProjection(dataDir, value.task.taskRef)
      expect(read?.stale, String(signals)).toBe(true)
      expect(read?.steps).toEqual(value.steps)
    }
  })

  it('旧版本（version: 2）也按「要重算」处理：steps 保留 + stale', async () => {
    const value = projection()
    await mkdir(join(dataDir, 'projections'), { recursive: true })
    await writeFile(
      projectionPath(dataDir, value.task.taskRef),
      JSON.stringify({ ...value, version: 2, signals: SIGNALS_REV }),
      'utf8',
    )
    const read = await readProjection(dataDir, value.task.taskRef)
    expect(read?.stale).toBe(true)
    expect(read?.steps).toEqual(value.steps)
  })

  it('新格式：saveProjection 写当前版本（PROJECTION_VERSION），读回 steps/document 正常（需求 1）', async () => {
    const value = projection()
    await saveProjection(dataDir, value)
    const read = await readProjection(dataDir, value.task.taskRef)
    expect(read?.version).toBe(PROJECTION_VERSION)
    expect(read?.steps).toEqual(value.steps)
    expect(read?.document).toEqual(value.document)
  })

  it('ensureDerived 对 stale 投影仍重算：steps 带 at，并把新投影写回（需求 2）', async () => {
    const value = projection()
    // 旧格式：没有 version，steps 也没有 at（甘特条改动前写的）。
    await mkdir(join(dataDir, 'projections'), { recursive: true })
    await writeFile(projectionPath(dataDir, value.task.taskRef), JSON.stringify(value), 'utf8')
    // 读出带 `stale` 标记、但 steps 仍保留——`ensureDerived` 据此走重算（而不是当没有投影）。
    const stale = await readProjection(dataDir, value.task.taskRef)
    expect(stale?.stale).toBe(true)
    expect(stale?.steps).toEqual(value.steps)
    // 会话游标与旧投影一致：没有版本校验时会被 fast path 直接复用（历史任务甘特条零宽）。
    const deps = makeDeps(async () => [
      {
        type: 'tool/call',
        seq: 41,
        time: 1000,
        data: {
          name: 'bash',
          arguments: JSON.stringify({ command: 'specrune task create --title 演示任务' }),
        },
      },
      {
        type: 'tool/call',
        seq: 42,
        time: 1796000000000,
        data: {
          name: 'bash',
          arguments: JSON.stringify({ command: 'specrune context --mode phase --step 2.1' }),
        },
      },
    ])
    const result = await ensureDerived(deps, value.task, 'session-a', { owner: true })
    expect(result?.steps.map((step) => step.id)).toEqual(['1.0', '2.1'])
    expect(result?.steps.some((step) => step.at !== undefined)).toBe(true)
    expect(result?.steps.find((step) => step.id === '2.1')?.at).toBe(1796000000000)
    // 重算后写回新投影：下次打开走 fast path。
    const saved = await readProjection(dataDir, value.task.taskRef)
    expect(saved?.version).toBe(PROJECTION_VERSION)
    expect(saved?.steps).toEqual(result?.steps)
  })

  it('saveProjection 写的是新 slug 的文件名（R1-3）', async () => {
    const value = projection()
    const archived = {
      ...value,
      task: { ...value.task, taskRef: '.specrune/tasks/archive/2026-12/12-03-demo' },
    }
    await saveProjection(dataDir, archived)
    const files = await readdir(join(dataDir, 'projections'))
    expect(files).toContain('archive-2026-12-12-03-demo.json')
    expect(files).not.toContain('12-03-demo.json')
  })

  it('save → read 往返；读不到 / 坏文件都回 null', async () => {
    const value = projection()
    await saveProjection(dataDir, value)
    const read = await readProjection(dataDir, value.task.taskRef)
    expect(read?.cursor).toEqual(value.cursor)
    expect(read?.document).toEqual(value.document)
    expect(await readProjection(dataDir, '.specrune/tasks/12-99-none')).toBeNull()

    await writeFile(projectionPath(dataDir, value.task.taskRef), '{ broken', 'utf8')
    expect(await readProjection(dataDir, value.task.taskRef)).toBeNull()
  })

  it('graph/load 读投影：有投影时 0 次 readSession，图就是投影里的图（J）', async () => {
    const value = projection()
    await saveProjection(dataDir, value)
    const readSession = vi.fn(async () => {
      throw new Error('graph/load 不该读会话')
    })
    const deps = makeDeps(readSession)
    const result = await dispatchGraph(deps, 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const got = (result as { ok: true; value: { document: WorkflowDocument } }).value.document
    // 图的结构按**当前** `taskDir` 重新生成（归档后资源路径要跟着走），
    // 所以不比整份 document：步骤节点、连线、设置一致即可。
    expect(got.nodes.filter((node) => isStep(node)).map((node) => node.id)).toEqual(
      value.document.nodes.filter((node) => isStep(node)).map((node) => node.id),
    )
    expect(got.edges.map((edge) => edge.id)).toEqual(value.document.edges.map((edge) => edge.id))
    expect(readSession).not.toHaveBeenCalled()
  })

  it('没有投影：phase 回退且同样不读会话', async () => {
    const readSession = vi.fn(async () => {
      throw new Error('graph/load 不该读会话')
    })
    const deps = makeDeps(readSession)
    const result = await dispatchGraph(deps, 'graph/load', { name: '演示任务' })
    expect(result.ok).toBe(true)
    const got = (result as { ok: true; value: { document: WorkflowDocument } }).value.document
    expect(got.nodes.map((node) => node.id)).toEqual(['2.1'])
    expect(readSession).not.toHaveBeenCalled()
  })
})
