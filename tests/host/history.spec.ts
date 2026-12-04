/**
 * 产出的各版：写它的步骤一轮做完存一版、更新前先存原样、判定记在最近一版上；读某一版、上限与清理。
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  historyDir,
  historyPlan,
  trimToBudget,
  verdictLoopsBack,
} from '../../src/host/runs/history.ts'
import { RunService } from '../../src/host/runs/service.ts'
import { storageAction } from '../../src/host/runs/storage.ts'
import { createRepository, type Repository } from '../../src/host/store/repository.ts'
import type { WorkflowLiteArgs } from '../../src/host/tool/args.ts'
import { createWorkflowLiteHandler, type ToolExecView } from '../../src/host/tool/tool.ts'
import { RUN_HISTORY_VERSIONS_MAX } from '../../src/shared/wire/run.ts'

let dataDir: string
let workspace: string
let repository: Repository
let runs: RunService
let run: (args: WorkflowLiteArgs, exec?: ToolExecView) => Promise<JsonValue>

const exec = (): ToolExecView => ({ agent: { session: { header: { id: 's1', cwd: workspace } } } })

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-history-'))
  workspace = join(dataDir, 'ws')
  await mkdir(workspace)
  repository = createRepository({ dataDir })
  await repository.ensureLayout()
  runs = new RunService({ dataDir: () => dataDir })
  run = createWorkflowLiteHandler({
    repository,
    dataDir: () => dataDir,
    maxResultBytes: () => 262_144,
    runs,
  })
  await run({ action: 'create', workflow: 'loop' })
  for (const id of ['draft', 'review', 'fix', 'report']) {
    await run({
      action: 'write_node',
      workflow: 'loop',
      node: id,
      content: `做 ${id}`,
      no_output: true,
    })
  }
  await run({
    action: 'write_resource',
    workflow: 'loop',
    node: 'notes',
    resource: { items: [{ kind: 'file', value: 'notes.md' }] },
  })
  await run({ action: 'connect', workflow: 'loop', source: 'draft', target: 'review' })
  await run({
    action: 'connect',
    workflow: 'loop',
    source: 'review',
    target: 'report',
    when: 'pass',
  })
  await run({ action: 'connect', workflow: 'loop', source: 'review', target: 'fix', when: 'fail' })
  await run({ action: 'connect', workflow: 'loop', source: 'fix', target: 'review' })
  await run({ action: 'connect', workflow: 'loop', source: 'draft', target: 'notes' })
  await run({ action: 'connect', workflow: 'loop', source: 'fix', target: 'notes', update: true })
  await run({ action: 'connect', workflow: 'loop', source: 'notes', target: 'review' })
  await run({ action: 'configure', workflow: 'loop', run_state: true })
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

async function compile(): Promise<{ id: string; out: string }> {
  const result = record(await run({ action: 'compile', workflow: 'loop', goal: '写' }, exec()))
  const id = String(result.instance)
  const out = join(workspace, '.workflow-lite', 'runs', id, 'out')
  await mkdir(out, { recursive: true })
  return { id, out }
}

async function step(id: string, node: string, status: string, verdict?: string): Promise<void> {
  const result = record(
    await run(
      {
        action: 'state',
        instance: id,
        nodes: [{ id: node, status, ...(verdict === undefined ? {} : { verdict }) }],
      },
      exec(),
    ),
  )
  if (result.error !== undefined) throw new Error(JSON.stringify(result.error))
}

async function versions(id: string) {
  const listed = await runs.versions(id, 'notes', 0)
  if (!listed.ok) throw new Error(listed.error.message)
  return listed.result
}

async function text(id: string, version?: number): Promise<string | undefined> {
  const read = await runs.file(id, {
    node: 'notes',
    item: 0,
    ...(version === undefined ? {} : { version }),
  })
  if (!read.ok) throw new Error(read.error.message)
  return read.result.text
}

describe('产出历史版本', () => {
  it('每轮结束存版、记录判定与 again/revision，可按版本号回读旧版', async () => {
    const { id, out } = await compile()
    await step(id, 'draft', 'running')
    await writeFile(join(out, 'notes.md'), '第一稿')
    await step(id, 'draft', 'done')
    await step(id, 'review', 'running')
    await step(id, 'review', 'done', 'fail')

    await step(id, 'fix', 'running')
    await writeFile(join(out, 'notes.md'), '第二稿')
    await step(id, 'fix', 'done')
    await step(id, 'review', 'running')
    await step(id, 'review', 'done', 'pass')

    const { versions: list, dropped } = await versions(id)
    expect(dropped).toBe(0)
    expect(list.map(({ v, step: by, round, phase }) => [v, by, round, phase])).toEqual([
      [1, 'draft', 1, 'done'],
      [2, 'fix', 1, 'done'],
    ])
    expect(list[0]?.verdicts).toEqual([{ step: 'review', value: 'fail', again: true }])
    expect(list[1]?.verdicts).toEqual([{ step: 'review', value: 'pass', again: false }])
    expect(await text(id, 1)).toBe('第一稿')
    expect(await text(id, 2)).toBe('第二稿')
    expect((await runs.file(id, { node: 'notes', item: 0, version: 9 })).ok).toBe(false)

    // 存下的一版带上它在数据目录里的那份（「用其他程序打开」打开它），现在的文件没有。
    const first = await runs.file(id, { node: 'notes', item: 0, version: 1 })
    const stored = first.ok ? first.result.stored : undefined
    expect(stored?.startsWith(historyDir(dataDir, id))).toBe(true)
    expect(await readFile(stored as string, 'utf8')).toBe('第一稿')
    const current = await runs.file(id, { node: 'notes', item: 0 })
    expect(current.ok && current.result.stored).toBeUndefined()
    const lines = await runs.lines(
      id,
      { node: 'notes', item: 0, version: 1 },
      { mode: 'head', limit: 10 },
    )
    expect(lines.ok && lines.result.stored).toBe(stored)

    const stat = await runs.stat(id, [{ node: 'notes', item: 0 }])
    expect(stat.ok && stat.result.stats[0]).toMatchObject({
      versions: 2,
      revision: 4,
      mtime: list[1]?.mtime,
    })
  })

  it('未改动不重复存、已有前稿先存 before；失败轮次与画布标完成也存档', async () => {
    const { id, out } = await compile()
    await writeFile(join(out, 'notes.md'), '上回留下的')
    await step(id, 'draft', 'running')
    await writeFile(join(out, 'notes.md'), '写了一半')
    await step(id, 'draft', 'failed')
    await step(id, 'fix', 'running')
    await step(id, 'fix', 'done') // 未改不另存

    await step(id, 'draft', 'running')
    await writeFile(join(out, 'notes.md'), '写完了')
    const saved = await runs.save(
      id,
      's1',
      [
        { path: ['nodes', 'draft', 'status'], from: 'running', to: 'done' },
        { path: ['nodes', 'draft', 'finishedAt'], from: null, to: new Date().toISOString() },
      ],
      undefined,
      undefined,
      { notify: false },
    )
    if (!saved.ok) throw new Error(saved.error.message)

    const { versions: list } = await versions(id)
    expect(list.map(({ step: by, phase }) => [by, phase])).toEqual([
      ['draft', 'before'],
      ['draft', 'failed'],
      ['draft', 'done'],
    ])
    expect(await text(id, 1)).toBe('上回留下的')
  })

  it('超过版数保留第一版删中间；clearHistory 与 remove 彻底清理', async () => {
    const { id, out } = await compile()
    const total = RUN_HISTORY_VERSIONS_MAX + 3
    for (let n = 1; n <= total; n += 1) {
      await step(id, 'draft', 'running')
      await writeFile(join(out, 'notes.md'), `第 ${n} 稿`)
      await step(id, 'draft', 'done')
    }
    const { versions: list, dropped } = await versions(id)
    expect(list).toHaveLength(RUN_HISTORY_VERSIONS_MAX)
    expect(dropped).toBe(3)
    expect(list[0]?.v).toBe(1)
    expect(list.at(-1)?.v).toBe(total)
    expect(await readdir(historyDir(dataDir, id))).toHaveLength(RUN_HISTORY_VERSIONS_MAX + 1)

    expect((await storageAction(runs, dataDir, 'stats')).historyBytes).toBeGreaterThan(0)
    expect(await storageAction(runs, dataDir, 'clearHistory')).toMatchObject({
      cleared: RUN_HISTORY_VERSIONS_MAX + 1,
      historyBytes: 0,
    })
    expect(await text(id)).toBe(`第 ${total} 稿`)

    await runs.remove(id, false)
    await expect(readdir(historyDir(dataDir, id))).rejects.toThrow()
  }, 30_000)

  it('historyPlan、verdictLoopsBack 与 trimToBudget 纯规划/裁剪逻辑准确', async () => {
    const { id } = await compile()
    const loaded = await runs.view(id, 's1')
    if (!loaded.ok || 'unchanged' in loaded.result) throw new Error('view failed')
    const doc = loaded.result.document
    expect(
      historyPlan(doc, { fix: { status: 'pending' } }, { fix: { status: 'running', round: 2 } }),
    ).toEqual({
      captures: [{ node: 'notes', item: 0, step: 'fix', round: 2, phase: 'before', ifEmpty: true }],
      verdicts: [],
    })
    expect(
      historyPlan(
        doc,
        { review: { status: 'running', round: 1 } },
        { review: { status: 'done', round: 1, verdict: 'fail' } },
      ),
    ).toEqual({
      captures: [],
      verdicts: [{ node: 'notes', item: 0, step: 'review', value: 'fail', again: true }],
    })
    expect(verdictLoopsBack(doc, 'review', 'pass')).toBe(false)
    expect(verdictLoopsBack(doc, 'review', 'fail')).toBe(true)

    const entry = (v: number, hash: string) => ({
      v,
      step: 's',
      round: v,
      phase: 'done' as const,
      at: 0,
      size: 10,
      mtime: 0,
      hash,
      ext: '',
    })
    const index = {
      files: {
        a: { next: 5, rev: 4, dropped: 0, entries: [1, 2, 3, 4].map((v) => entry(v, `a${v}`)) },
        b: { next: 3, rev: 2, dropped: 0, entries: [1, 2].map((v) => entry(v, `b${v}`)) },
      },
    }
    trimToBudget(index, 40)
    expect(index.files.a.entries.map((e) => e.v)).toEqual([1, 4])
    expect(index.files.a.dropped).toBe(2)
    expect(index.files.b.entries).toHaveLength(2)
  })
})
