/**
 * 投影缓存（J）：读写、坏文件回退、`graph/load` 读投影不读会话。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveDocument } from '../../src/host/deriveGraph.ts'
import type { FollowTask } from '../../src/host/followTasks.ts'
import {
  projectionPath,
  projectionSlug,
  readProjection,
  saveProjection,
} from '../../src/host/projections.ts'
import { dispatchGraph } from '../../src/host/rpc/graph.ts'
import { DerivedRuns } from '../../src/host/runs/derived.ts'
import { createRepository } from '../../src/host/store/repository.ts'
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
  it('slug 取 taskRef 最后一段；路径在 dataDir/projections/', () => {
    expect(projectionSlug('.specrune/tasks/12-03-demo')).toBe('12-03-demo')
    expect(projectionPath('/d', '.specrune/tasks/archive/2026-12/foo')).toBe(
      '/d/projections/foo.json',
    )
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
    expect(got).toEqual(value.document)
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
