import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashOf } from '../../../src/host/store/atomic.ts'
import { DATABASE_FILE } from '../../../src/host/store/database.ts'
import { upgradeWorkflowIdentity } from '../../../src/host/store/migrations/workflowIdentity.ts'
import { assetsDir, dispatchDir, workflowFile } from '../../../src/host/store/paths.ts'
import type { Outcome } from '../../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../../src/host/store/repository.ts'
import { createTriggerGraphs } from '../../../src/host/triggers/graphs.ts'
import type { WorkflowDocument } from '../../../src/shared/types.ts'
import { need } from '../../support/need.ts'

let root: string
let repository: Repository

const document: WorkflowDocument = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

function check<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.result
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'workflow-identity-'))
  repository = createRepository({ dataDir: root })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('工作流持久 ID', () => {
  it('新增分配 UUID，保存/恢复版本/改名沿用且与同名工作流分开索引', async () => {
    check(await repository.create('旧名'))
    const id = (await repository.load('旧名')).document?.workflowId as string
    expect(id).toMatch(uuid)
    check(await repository.create(id))
    expect(repository.workflowByName(id)?.id).not.toBe(id)
    expect(repository.workflowById(id)?.name).toBe('旧名')

    await mkdir(assetsDir(root, '旧名'), { recursive: true })
    await writeFile(join(assetsDir(root, '旧名'), 'sample.txt'), '原资料')
    await mkdir(dispatchDir(root, '旧名'), { recursive: true })
    check(await repository.saveVersion('旧名', '初版'))
    check(
      await repository.save(
        '旧名',
        { ...document, workflowId: '8e26ac2c-4e4e-44b7-bbb2-aa6f081ab9ef' },
        { baseHash: null },
      ),
    )
    check(await repository.restoreVersion('旧名', 1))
    check(await repository.rename('旧名', '新名'))

    expect((await repository.load('新名')).document?.workflowId).toBe(id)
    expect(repository.workflowById(id)?.name).toBe('新名')
    await expect(lstat(dispatchDir(root, '旧名'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(assetsDir(root, '新名'), 'sample.txt'), 'utf8')).toBe('原资料')
  })

  it('导入新图分配新 ID、并入保留原 ID；版本恢复可修复损坏图的 ID', async () => {
    check(await repository.create('目标'))
    const target = need((await repository.load('目标')).document)
    check(await repository.saveVersion('目标', 'v1'))
    check(
      await repository.importWorkflow({ mode: 'new', name: '副本', versions: [], current: target }),
    )
    expect((await repository.load('副本')).document?.workflowId).not.toBe(target.workflowId)

    check(
      await repository.importWorkflow({
        mode: 'merge',
        name: '目标',
        versions: [],
        current: document,
      }),
    )
    expect((await repository.load('目标')).document?.workflowId).toBe(target.workflowId)

    await writeFile(
      workflowFile(root, '目标'),
      JSON.stringify({ workflowId: target.workflowId, nodes: '坏' }),
    )
    expect((await repository.load('目标')).loadable).toBe(false)
    check(await repository.restoreVersion('目标', 1))
    expect((await repository.load('目标')).document?.workflowId).toBe(target.workflowId)
  })

  it('拒绝跨身份保存、触发读图竞态切换、以及手工复制 ID 副本误删原资源', async () => {
    check(await repository.create('日报'))
    const removed = await repository.load('日报')
    const origId = removed.document?.workflowId as string
    check(await repository.remove('日报'))
    check(await repository.create('日报'))
    expect(
      await repository.save('日报', need(removed.document), { baseHash: removed.hash }),
    ).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    })

    const original = need(repository.workflowByName('日报'))
    const graphs = createTriggerGraphs({
      ...repository,
      async load(name) {
        check(await repository.remove(name))
        check(await repository.create(name))
        return repository.load(name)
      },
    })
    expect(await graphs.readById(original.id)).toMatchObject({ kind: 'broken' })
    expect(
      await createTriggerGraphs({ ...repository, workflowById: () => original }).readById(
        original.id,
      ),
    ).toEqual({ kind: 'missing' })

    const dir = assetsDir(root, '日报')
    await mkdir(dir, { recursive: true })
    await writeFile(workflowFile(root, '副本'), await readFile(workflowFile(root, '日报')))
    const delDup = check(await repository.remove('副本'))
    expect(delDup.changed[0]?.detail?.workflowId).toBeUndefined()
    expect((await lstat(dir)).isDirectory()).toBe(true)
    void origId
  })
})

describe('正式版工作流数据升级（upgradeWorkflowIdentity）', () => {
  async function publishedFixture(): Promise<void> {
    for (const dir of ['workflows', 'assets/日报', 'versions/日报']) {
      await mkdir(join(root, dir), { recursive: true })
    }
    await writeFile(
      workflowFile(root, '日报'),
      JSON.stringify({ ...document, unknown: { keep: true } }),
    )
    await writeFile(join(root, 'assets', '日报', 'notes.md'), '旧资料')
    await writeFile(
      join(root, 'versions', '日报', '1.json'),
      JSON.stringify({ format: 1, n: 1, createdAt: 10, note: '已发布', document }),
    )
    await writeFile(
      join(root, 'instances.json'),
      JSON.stringify({
        version: 1,
        instances: [
          { id: '20261112-100000-36ae', workflow: '日报', statePath: '状态路径' },
          { id: '20261112-120000-229a', workflow: '已删除' },
        ],
        current: { session: '20261112-100000-36ae' },
      }),
    )
  }

  it('并发安全升级旧图/版本/实例，保留未知字段与资料路径，中断可通过 journal 续接', async () => {
    await publishedFixture()
    await Promise.all([upgradeWorkflowIdentity(root), upgradeWorkflowIdentity(root)])
    const id = (await repository.load('日报')).document?.workflowId as string
    expect(id).toMatch(uuid)
    expect(JSON.parse(await readFile(workflowFile(root, '日报'), 'utf8')).unknown).toEqual({
      keep: true,
    })
    expect(
      JSON.parse(await readFile(join(root, 'instances.json'), 'utf8')).instances[0],
    ).toMatchObject({
      workflow: '日报',
      workflowId: id,
    })
    check(await repository.rename('日报', '每天'))
    await upgradeWorkflowIdentity(root)
    expect((await repository.load('每天')).document?.workflowId).toBe(id)

    // 重建测试 journal 恢复
    await rm(root, { recursive: true, force: true })
    root = await mkdtemp(join(tmpdir(), 'workflow-identity-j-'))
    repository = createRepository({ dataDir: root })
    await publishedFixture()
    const jId = '8e26ac2c-4e4e-44b7-bbb2-aa6f081ab9ef'
    const journal = join(root, '.migration-workflow-id.json')
    const hash = await hashOf(await readFile(workflowFile(root, '日报'), 'utf8'))
    await writeFile(journal, JSON.stringify([{ name: '日报', id: jId, hash }]))
    await writeFile(workflowFile(root, '日报'), JSON.stringify({ ...document, workflowId: jId }))
    await upgradeWorkflowIdentity(root)
    expect((await repository.load('日报')).document?.workflowId).toBe(jId)
    await expect(lstat(journal)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('全新安装不触发 sqlite 也不建迁移文件，缺失目录不报错', async () => {
    const sqlite = vi.spyOn(process, 'getBuiltinModule')
    try {
      await upgradeWorkflowIdentity(root)
      await upgradeWorkflowIdentity(join(root, '尚未建立'))
      check(await repository.create('新图'))
      await upgradeWorkflowIdentity(root)
      expect(sqlite).not.toHaveBeenCalled()
    } finally {
      sqlite.mockRestore()
    }
    const left = await readdir(root)
    expect(left).not.toContain(DATABASE_FILE)
    expect(left).not.toContain('.migration-workflow-id.json')
  })
})
