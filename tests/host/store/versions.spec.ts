import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readFileText } from '../../../src/host/store/atomic.ts'
import {
  pathKind,
  versionFile,
  versionsDir,
  workflowFile,
  workflowsDir,
} from '../../../src/host/store/paths.ts'
import type { Outcome } from '../../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../../src/host/store/repository.ts'
import { parseVersion, versionText } from '../../../src/host/store/versions.ts'
import { MAX_VERSIONS } from '../../../src/shared/limits.ts'
import { isTrigger, readDocument, writeDocument } from '../../../src/shared/model.ts'
import {
  NODE_TYPE,
  type ToolError,
  TRIGGER_TYPE,
  type WorkflowDocument,
  type WorkflowNode,
} from '../../../src/shared/types.ts'

let root = ''
let repo: Repository

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-versions-'))
  repo = createRepository({ dataDir: root })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function step(id: string, prompt = '做事', x = 0): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x, y: 0 }, data: { prompt } }
}

function doc(nodes: WorkflowNode[], zoom = 1): WorkflowDocument {
  return { nodes, edges: [], viewport: { x: 0, y: 0, zoom } }
}

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok)
    throw new Error(`期望成功，却失败：${outcome.error.code} ${outcome.error.message}`)
  return outcome.result
}

function expectError<T>(outcome: Outcome<T>): ToolError['error'] {
  if (outcome.ok) throw new Error('期望失败，却成功了')
  return outcome.error
}

async function seed(name: string, document: WorkflowDocument): Promise<void> {
  await mkdir(workflowsDir(root), { recursive: true })
  await writeFile(workflowFile(root, name), writeDocument(document))
}

async function graph(name: string): Promise<WorkflowDocument | null> {
  const text = await readFileText(workflowFile(root, name))
  return text === null ? null : readDocument(text).document
}

describe('版本管理', () => {
  it('parseVersion/versionText 往返与坏输入返回 null', () => {
    const document = doc([step('a')])
    const text = versionText({ n: 2, createdAt: 5, note: '说明', autoBefore: 1, document })
    expect(parseVersion(text, 2)).toEqual({
      n: 2,
      createdAt: 5,
      note: '说明',
      autoBefore: 1,
      document,
    })
    expect(parseVersion('{', 3).document).toBeNull()
    expect(parseVersion('[]', 3).document).toBeNull()
  })

  it('saveVersion：递增编号、视口改动不另存、说明超长/缺图拒绝', async () => {
    await seed('w', doc([step('a')]))
    expect(expectOk(await repo.saveVersion('w', '  第一版\n能跑  '))).toMatchObject({
      n: 1,
      note: '第一版 能跑',
      current: true,
    })

    await seed('w', doc([step('a')], 1.5))
    expect(expectError(await repo.saveVersion('w', '')).code).toBe('invalid_args')
    expect(expectError(await repo.saveVersion('w', 'x'.repeat(501))).code).toBe('invalid_args')
    expect(expectError(await repo.saveVersion('nope', '')).code).toBe('not_found')

    await seed('w', doc([step('a'), step('b')]))
    expect(expectOk(await repo.saveVersion('w', '')).n).toBe(2)
    expect(expectOk(await repo.listVersions('w')).map((e) => [e.n, e.current])).toEqual([
      [2, true],
      [1, false],
    ])
  })

  it(`达到上限 ${MAX_VERSIONS} 个拒绝新增`, { timeout: 20_000 }, async () => {
    await seed('w', doc([step('a')]))
    await mkdir(versionsDir(root, 'w'), { recursive: true })
    for (let n = 1; n <= MAX_VERSIONS; n += 1) {
      await writeFile(
        versionFile(root, 'w', n),
        versionText({ n, createdAt: n, note: '', document: doc([step(`s${n}`)]) }),
      )
    }
    expect(expectError(await repo.saveVersion('w', '')).code).toBe('invalid_args')
  })

  it('restoreVersion：未存改动先自动存档、返回新哈希不冲突、触发器开关可选保留或全关', async () => {
    const card = (id: string, enabled: boolean): WorkflowNode => ({
      id,
      type: TRIGGER_TYPE,
      position: { x: 0, y: 0 },
      data: {
        source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } },
        ...(enabled ? { enabled: true as const } : {}),
      },
    })
    await seed('w', doc([step('a'), card('t1', true), card('t2', false)]))
    expectOk(await repo.saveVersion('w', 'v1'))
    expect(expectOk(await repo.listVersions('w'))[0]).toMatchObject({ n: 1, switchedOn: 1 })

    await seed('w', doc([step('a', '改过')]))
    const restored = expectOk(await repo.restoreVersion('w', 1))
    expect(restored.saved).toMatchObject({ n: 2, autoBefore: 1 })
    const enabled = (d: WorkflowDocument | null) =>
      d?.nodes.filter(isTrigger).map((n) => n.data.enabled === true)
    expect(enabled(await graph('w'))).toEqual([true, false])
    expectOk(await repo.save('w', doc([step('a', '接着改')]), { baseHash: restored.hash }))

    expectOk(await repo.restoreVersion('w', 1, 'off'))
    expect(enabled(await graph('w'))).toEqual([false, false])

    expect(expectError(await repo.restoreVersion('w', 9)).code).toBe('not_found')
    await writeFile(versionFile(root, 'w', 1), '{ 坏了')
    expect(expectError(await repo.restoreVersion('w', 1)).code).toBe('blocked')
  })

  it('note/read/delete 与工作流改名清理', async () => {
    await seed('w', doc([step('a')]))
    expectOk(await repo.saveVersion('w', ''))
    expect(expectOk(await repo.noteVersion('w', 1, '稳定版')).note).toBe('稳定版')
    expect(expectOk(await repo.readVersion('w', 1)).entry.note).toBe('稳定版')

    await mkdir(versionsDir(root, 'x'), { recursive: true })
    await writeFile(
      versionFile(root, 'x', 1),
      versionText({ n: 1, createdAt: 1, note: '旧的', document: doc([step('z')]) }),
    )
    expectOk(await repo.rename('w', 'x'))
    expect(await pathKind(versionsDir(root, 'w'))).toBe('missing')
    expect(expectOk(await repo.listVersions('x')).map((e) => e.note)).toEqual(['稳定版'])

    expectOk(await repo.deleteVersion('x', 1))
    expect(expectError(await repo.deleteVersion('x', 1)).code).toBe('not_found')
    expectOk(await repo.remove('x'))
    expect(await pathKind(versionsDir(root, 'x'))).toBe('missing')
  })

  it('versionTimeline：每版比前一版改了什么，坏了的跳过去比；没存的改动比最新那版', async () => {
    await seed('w', doc([step('a')]))
    expectOk(await repo.saveVersion('w', ''))
    await seed('w', doc([step('a'), step('b')]))
    expectOk(await repo.saveVersion('w', ''))
    await seed('w', doc([step('a', '改过'), step('b')]))
    expectOk(await repo.saveVersion('w', ''))
    const saved = expectOk(await repo.versionTimeline('w'))
    expect(saved.versions.map((entry) => [entry.n, entry.changes])).toEqual([
      [3, { changed: { names: ['a'], total: 1 } }],
      [2, { added: { names: ['b'], total: 1 } }],
      [1, undefined],
    ])
    expect(saved.unsaved).toBeUndefined()

    await writeFile(versionFile(root, 'w', 2), '{')
    await seed('w', doc([step('b')]))
    const broken = expectOk(await repo.versionTimeline('w'))
    expect(broken.versions[0]?.changes).toEqual({
      added: { names: ['b'], total: 1 },
      changed: { names: ['a'], total: 1 },
    })
    expect(broken.versions[1]).toMatchObject({ n: 2, invalid: true })
    expect(broken.versions[1]?.changes).toBeUndefined()
    expect(broken.unsaved).toEqual({ removed: { names: ['a'], total: 1 } })
  })
})
