import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { openSourceFolder, saveSourceFolder } from '../../src/host/pack/sourceFile.ts'
import type { Outcome } from '../../src/host/store/repoResult.ts'
import { emptySourceIndex, SOURCE_FILE, type SourceIndex } from '../../src/shared/source.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-source-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
}

const shown = (path: string): string => path.replace(/\\/gu, '/')

const INDEX: SourceIndex = {
  ...emptySourceIndex('我的来源'),
  workflows: [
    {
      id: 'a',
      name: '代码审查',
      description: '',
      tags: ['常用'],
      version: 1,
      updatedAt: '2026-12-22T08:00:00.000Z',
      url: '代码审查.wflite.zip',
    },
  ],
}

describe('打开文件夹', () => {
  it('不给就看主目录下的 my-workflows；还没有也不报错、不新建', async () => {
    const view = expectOk(await openSourceFolder(undefined, root))
    expect(view).toEqual({
      folder: shown(join(root, 'my-workflows')),
      exists: false,
      index: null,
    })
  })

  it('里面已有清单就读进来', async () => {
    expectOk(await saveSourceFolder(root, INDEX))
    expect(expectOk(await openSourceFolder(root))).toEqual({
      folder: shown(root),
      exists: true,
      index: INDEX,
    })
  })

  it('清单读不出来时带回原因', async () => {
    await writeFile(join(root, SOURCE_FILE), '{ 坏的')
    const view = expectOk(await openSourceFolder(root))
    expect(view.index).toBeNull()
    expect(view.problem).toContain(SOURCE_FILE)
  })

  it('相对路径、文件不收', async () => {
    await writeFile(join(root, 'a.txt'), '')
    for (const folder of ['some/where', join(root, 'a.txt')]) {
      expect((await openSourceFolder(folder)).ok).toBe(false)
    }
  })
})

describe('保存', () => {
  it('文件夹不在就新建，写下的能原样读回来', async () => {
    const folder = join(root, 'deep', 'flows')
    const saved = expectOk(await saveSourceFolder(folder, INDEX))
    expect(saved).toEqual({
      folder: shown(folder),
      file: `${shown(folder)}/${SOURCE_FILE}`,
      index: INDEX,
    })
    expect(JSON.parse(await readFile(join(folder, SOURCE_FILE), 'utf8'))).toEqual(INDEX)
  })

  it('有一条没填好就整份不写', async () => {
    const folder = join(root, 'flows')
    const bad = { ...INDEX, workflows: [...INDEX.workflows, { id: 'b', name: 'B', url: '' }] }
    expect((await saveSourceFolder(folder, bad)).ok).toBe(false)
    expect(expectOk(await openSourceFolder(folder)).exists).toBe(false)
  })

  it('原有的清单读不出来时不覆盖', async () => {
    await mkdir(root, { recursive: true })
    await writeFile(join(root, SOURCE_FILE), '{ 手改坏了')
    expect((await saveSourceFolder(root, INDEX)).ok).toBe(false)
    expect(await readFile(join(root, SOURCE_FILE), 'utf8')).toBe('{ 手改坏了')
  })
})
