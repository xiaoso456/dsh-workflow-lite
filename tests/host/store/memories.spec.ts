/**
 * 记忆库（`src/host/store/memories.ts`、`memoryVersions.ts`）：建、列、改、删、看文件、版本。
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createMemory,
  deleteMemory,
  freeMemoryId,
  listMemories,
  type MemoryDeps,
  memoryDir,
  memoryFile,
  readMemoryMeta,
  updateMemory,
} from '../../../src/host/store/memories.ts'
import {
  deleteMemoryVersion,
  listMemoryVersions,
  noteMemoryVersion,
  restoreMemoryVersion,
  saveMemoryVersion,
} from '../../../src/host/store/memoryVersions.ts'
import { memoryFolder, memoryMetaFile, memoryVersionsDir } from '../../../src/host/store/paths.ts'
import type { Outcome } from '../../../src/host/store/repoResult.ts'
import { createRepository } from '../../../src/host/store/repository.ts'
import { addGlobalMemory, addStepMemory } from '../../../src/shared/presets.ts'
import { NODE_TYPE, type WorkflowDocument } from '../../../src/shared/types.ts'
import { need } from '../../support/need.ts'

let dataDir = ''
let deps: MemoryDeps

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wf-mem-'))
  deps = { dataDir, repository: createRepository({ dataDir }), now: () => 1000 }
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function ok<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
}

function failed<T>(outcome: Outcome<T>): { code: string; message: string } {
  if (outcome.ok) throw new Error('expected failure')
  return outcome.error
}

async function workflowUsing(name: string, step: string, flow: string): Promise<void> {
  const repository = deps.repository as ReturnType<typeof createRepository>
  ok(await repository.create(name))
  let document: WorkflowDocument = {
    nodes: [{ id: 'a', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: 'p' } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  const added = need(addStepMemory(document, 'a', { memory: step, type: 'step' }, { x: 0, y: 0 }))
  document = addGlobalMemory(
    added.document,
    { memory: flow, type: 'workflow' },
    { x: 0, y: 0 },
  ).document
  ok(await repository.save(name, document, { baseHash: null }))
}

async function put(id: string, path: string, text: string): Promise<void> {
  const full = join(memoryFolder(dataDir, id), path)
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, text)
}

describe('memories 与 memoryVersions', () => {
  it('create / update / delete / freeMemoryId 及类型与长度校验', async () => {
    const first = ok(await createMemory(deps, { type: 'workflow', id: 'demo' }))
    expect(first).toMatchObject({ id: 'demo', type: 'workflow', name: 'demo', createdAt: 1000 })
    expect(ok(await createMemory(deps, { type: 'step', id: 'Demo', name: '审查' })).id).toBe(
      'Demo-2',
    )
    expect(await freeMemoryId(dataDir, 'demo')).toBe('demo-3')

    expect(failed(await createMemory(deps, { type: 'other' as 'step' })).code).toBe('invalid_args')
    expect(failed(await createMemory(deps, { type: 'step', id: '../x' })).code).toBe('invalid_args')

    expect(
      ok(await updateMemory(deps, { id: 'demo', name: '改名', description: '只记坑' })),
    ).toMatchObject({
      name: '改名',
      description: '只记坑',
    })
    expect(failed(await updateMemory(deps, { id: 'demo', name: 'x'.repeat(81) })).code).toBe(
      'invalid_args',
    )

    ok(await saveMemoryVersion(dataDir, 'demo', ''))
    ok(await deleteMemory(deps, 'demo'))
    expect(await readMemoryMeta(dataDir, 'demo')).toBeNull()
    await expect(readdir(memoryVersionsDir(dataDir, 'demo'))).rejects.toThrow()
    expect(failed(await deleteMemory(deps, 'demo')).code).toBe('not_found')
  })

  it('listMemories 统计引用工作流、文件字节数并标记损坏元数据', async () => {
    ok(await createMemory(deps, { type: 'step', id: 'w-a' }))
    ok(await createMemory(deps, { type: 'workflow', id: 'w' }))
    await put('w-a', 'SKILL.md', 'abcd')
    await put('w-a', 'scripts/run.sh', 'ok')
    await workflowUsing('w', 'w-a', 'w')
    await workflowUsing('v', 'w-a', 'other')
    await mkdir(memoryFolder(dataDir, 'broken'), { recursive: true })
    await writeFile(memoryMetaFile(dataDir, 'broken'), '{oops')

    const byId = new Map((await listMemories(deps)).map((entry) => [entry.id, entry]))
    expect(byId.get('w-a')).toMatchObject({ usedBy: ['v', 'w'], files: 2, bytes: 6 })
    expect(byId.get('w')).toMatchObject({ usedBy: ['w'], files: 0 })
    expect(byId.get('broken')?.invalid).toBe(true)
    expect(await readMemoryMeta(dataDir, 'broken')).toBe('invalid')
  })

  it('memoryDir / memoryFile 支持查看当前与历史版本且阻止路径穿越', async () => {
    ok(await createMemory(deps, { type: 'step', id: 'm' }))
    await put('m', 'SKILL.md', '第一版')
    ok(await saveMemoryVersion(dataDir, 'm', ''))
    await put('m', 'SKILL.md', '第二版')

    expect(ok(await memoryDir(dataDir, { id: 'm' })).entries.map((e) => e.name)).toEqual([
      'SKILL.md',
    ])
    expect(ok(await memoryFile(dataDir, { id: 'm', sub: 'SKILL.md' }))).toMatchObject({
      text: '第二版',
    })
    expect(ok(await memoryFile(dataDir, { id: 'm', version: 1, sub: 'SKILL.md' }))).toMatchObject({
      text: '第一版',
      display: 'm · v1/SKILL.md',
    })
    expect(failed(await memoryFile(dataDir, { id: 'm', sub: '../m.json' })).code).toBe(
      'invalid_args',
    )
    expect(failed(await memoryDir(dataDir, { id: 'nope' })).code).toBe('not_found')
  })

  it('记忆版本保存（skipSame）、自动备份恢复（无临时残留）、改说明与删版', async () => {
    ok(await createMemory(deps, { type: 'step', id: 'm' }))
    await put('m', 'SKILL.md', 'a')
    await put('m', 'scripts/x.sh', 'b')
    expect(ok(await saveMemoryVersion(dataDir, 'm', '第一版', { now: () => 5 }))).toMatchObject({
      n: 1,
      files: 2,
      current: true,
    })
    expect(failed(await saveMemoryVersion(dataDir, 'm', '')).code).toBe('invalid_args')
    expect(ok(await saveMemoryVersion(dataDir, 'm', '', { skipSame: true }))).toBeNull()

    await put('m', 'SKILL.md', 'b')
    await put('m', 'extra.md', 'x')
    expect(ok(await restoreMemoryVersion(dataDir, 'm', 1)).saved).toMatchObject({
      n: 2,
      autoBefore: 1,
    })
    expect((await readdir(memoryFolder(dataDir, 'm'))).sort()).toEqual(['SKILL.md', 'scripts'])
    expect(ok(await restoreMemoryVersion(dataDir, 'm', 2)).saved).toBeNull()
    expect(await readFile(join(memoryFolder(dataDir, 'm'), 'extra.md'), 'utf8')).toBe('x')
    expect((await readdir(join(dataDir, 'memories'))).sort()).toEqual(['m', 'm.json'])

    expect(ok(await noteMemoryVersion(dataDir, 'm', 1, '好版')).note).toBe('好版')
    ok(await deleteMemoryVersion(dataDir, 'm', 1))
    expect(ok(await listMemoryVersions(dataDir, 'm')).map((v) => v.n)).toEqual([2])
  })
})
