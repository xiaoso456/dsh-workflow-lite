/**
 * `followTasks`：扫任务目录（活跃 + 归档）、跨工作区、registry 缺席时退回当前工作区、图名冲突。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearScanCache,
  createFollowPort,
  followEntry,
  listFollowTasks,
} from '../../src/host/followTasks.ts'

let roots: string[] = []

const repo = async (name: string): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), `wl-follow-${name}-`))
  roots.push(root)
  await mkdir(join(root, '.specrune', '.runtime', 'sessions'), { recursive: true })
  return root
}

const task = async (
  root: string,
  dir: string,
  data: { title?: string; status?: string } | null,
  archived?: string,
): Promise<void> => {
  const taskDir =
    archived === undefined
      ? join(root, '.specrune', 'tasks', dir)
      : join(root, '.specrune', 'tasks', 'archive', archived, dir)
  await mkdir(taskDir, { recursive: true })
  if (data !== null) {
    await writeFile(join(taskDir, 'task.json'), JSON.stringify(data))
  }
}

const ctxWith = (paths: string[] | undefined): Context =>
  ({
    get: (name: string) =>
      name === 'workspaceRegistry' && paths !== undefined
        ? { list: () => paths.map((path) => ({ path })) }
        : undefined,
  }) as unknown as Context

beforeEach(() => {
  clearScanCache()
  roots = []
})

afterEach(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('listFollowTasks', () => {
  it('扫活跃与归档任务，读 title/status 与 workflow.md 的步骤数', async () => {
    const root = await repo('one')
    await writeFile(
      join(root, '.specrune', 'workflow.md'),
      ['#### 1.1 需求', '#### 1.2 研究', '#### 2.1 实施'].join('\n'),
    )
    await task(root, '12-01-active', { title: '进行中的任务', status: 'in_progress' })
    await task(root, '11-30-done', { title: '归档的任务', status: 'completed' }, '2026-11')

    const index = await listFollowTasks(ctxWith([root]))
    expect(index.tasks.map((entry) => entry.name)).toEqual(['进行中的任务', '归档的任务'])
    expect(index.tasks[0]?.fact).toMatchObject({
      taskRef: '.specrune/tasks/12-01-active',
      taskDir: join(root, '.specrune', 'tasks', '12-01-active'),
      repoRoot: root,
      title: '进行中的任务',
      status: 'in_progress',
      phase: 'execute',
      stale: false,
    })
    expect(index.tasks[0]?.steps.map((step) => step.id)).toEqual(['1.1', '1.2', '2.1'])
    expect(index.tasks[0]?.nodeCount).toBe(3)
    expect(index.tasks[1]?.archived).toBe(true)
    expect(index.tasks[1]?.fact.taskRef).toBe('.specrune/tasks/archive/2026-11/11-30-done')
    expect(index.tasks[1]?.fact.phase).toBe('finish')
  })

  it('跨工作区；同标题冲突加任务目录名后缀', async () => {
    const first = await repo('a')
    const second = await repo('b')
    await task(first, '12-01-x', { title: '同名任务', status: 'planning' })
    await task(second, '12-01-y', { title: '同名任务', status: 'planning' })

    const index = await listFollowTasks(ctxWith([first, second]))
    expect(index.tasks.map((entry) => entry.name)).toEqual(['同名任务', '同名任务-12-01-y'])
    expect(index.tasks[1]?.workspace).toBe(second)
    expect(index.byName.get('同名任务-12-01-y')?.fact.taskDir).toBe(
      join(second, '.specrune', 'tasks', '12-01-y'),
    )
  })

  it('registry 缺席时只列当前工作区（fallbackCwd）', async () => {
    const root = await repo('fallback')
    await task(root, '12-01-only', { title: '只有它', status: 'planning' })
    const index = await listFollowTasks(ctxWith(undefined), root)
    expect(index.tasks.map((entry) => entry.name)).toEqual(['只有它'])

    const empty = await listFollowTasks(ctxWith(undefined), undefined)
    expect(empty.tasks).toEqual([])
  })

  it('registry 缺席且没给 fallback 时不列（不拿宿主 cwd 冒充会话工作区，R1-9）', async () => {
    const root = await repo('nofallback')
    await task(root, '12-01-x', { title: '任务', status: 'planning' })
    const port = createFollowPort(ctxWith(undefined), {})
    expect((await port.index()).tasks).toEqual([])
  })

  it('registry 缺席时调用方传的 cwd 兜底（派生图列表不整页空）', async () => {
    const root = await repo('cwd-fallback')
    await task(root, '12-01-x', { title: '任务', status: 'planning' })
    const port = createFollowPort(ctxWith(undefined), {})
    expect((await port.index(undefined, root)).tasks.map((entry) => entry.name)).toEqual(['任务'])
  })

  it('task.json 坏了仍然列出来（标题用目录名）；不是任务目录的跳过', async () => {
    const root = await repo('broken')
    await task(root, '12-01-broken', null)
    await writeFile(join(root, '.specrune', 'tasks', 'stray.txt'), 'x')
    const index = await listFollowTasks(ctxWith([root]))
    expect(index.tasks.map((entry) => entry.name)).toEqual(['12-01-broken'])
    expect(index.tasks[0]?.fact.status).toBe('')
    expect(index.tasks[0]?.fact.phase).toBe('plan')
  })

  it('文件图名先占住：派生图名避开存量文件图（R1-12）', async () => {
    const root = await repo('reserved')
    await task(root, '12-01-x', { title: '同名任务', status: 'planning' })
    const index = await listFollowTasks(ctxWith([root]), undefined, {
      reserved: ['同名任务'],
    })
    expect(index.tasks.map((entry) => entry.name)).toEqual(['同名任务-12-01-x'])
  })

  it('派生图条目带 source / workspace / runState / status / running', async () => {
    const root = await repo('entry')
    await task(root, '12-01-entry', { title: '条目', status: 'in_progress' })
    const index = await listFollowTasks(ctxWith([root]))
    const first = index.tasks[0]
    if (first === undefined) throw new Error('没有扫到任务')
    const entry = followEntry(first)
    expect(entry).toMatchObject({
      name: '条目',
      source: 'specrune',
      workspace: root,
      runState: true,
      nodeCount: 0,
      status: 'in_progress',
    })
    // 没有实例会话：不给 running（界面把暂停 / 继续都禁用）。
    expect(entry.running).toBeUndefined()
    expect(followEntry(first, 0, true).running).toBe(true)
    expect(followEntry(first, 0, false).running).toBe(false)
  })

  it('归档任务的条目带 status: completed（完成态保护看它）', async () => {
    const root = await repo('done')
    await task(root, '11-30-done', { title: '已完成', status: 'completed' }, '2026-11')
    const index = await listFollowTasks(ctxWith([root]))
    const first = index.tasks[0]
    if (first === undefined) throw new Error('没有扫到任务')
    expect(followEntry(first).status).toBe('completed')
  })
})

describe('createFollowPort', () => {
  it('目录 mtime 变化立刻重扫（新任务不靠 5 分钟 TTL）；清缓存后重扫', async () => {
    const root = await repo('port')
    await task(root, '12-01-a', { title: '先有', status: 'planning' })
    const port = createFollowPort(ctxWith([root]), { fallbackCwd: () => undefined })
    expect((await port.index()).tasks.map((entry) => entry.name)).toEqual(['先有'])
    // 等一毫秒让目录 mtime 变得可区分（文件系统毫秒精度）。
    await new Promise((resolve) => setTimeout(resolve, 5))
    await task(root, '12-01-b', { title: '后有', status: 'planning' })
    // 新任务立刻可见（R1-4：靠 `tasks` 目录 mtime 失效，不等 TTL）。
    expect((await port.index()).tasks.map((entry) => entry.name)).toEqual(['先有', '后有'])
    clearScanCache()
    expect((await port.index()).tasks.map((entry) => entry.name)).toEqual(['先有', '后有'])
  })
})
