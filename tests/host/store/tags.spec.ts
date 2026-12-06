import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { tagsFile } from '../../../src/host/store/paths.ts'
import type { Outcome } from '../../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../../src/host/store/repository.ts'
import {
  autoTagColor,
  normalizeTagColors,
  normalizeTags,
  TAG_MAX_LENGTH,
  TAGS_PER_WORKFLOW,
  tagColorOf,
} from '../../../src/shared/tags.ts'

let root = ''
let repo: Repository

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-tags-'))
  repo = createRepository({ dataDir: root })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
}

async function tagsByName(): Promise<Record<string, string[] | undefined>> {
  const list = await repo.list()
  return Object.fromEntries(list.workflows.map((entry) => [entry.name, entry.tags]))
}

describe('标签与配色持久化', () => {
  it('规范化标签列表、默认配色分布（非 slate）与颜色表校验', () => {
    expect(normalizeTags(['  周报 ', '', 'Daily', 'daily', 3, '多  个   空格'])).toEqual([
      '周报',
      'Daily',
      '多 个 空格',
    ])
    expect(normalizeTags(['x'.repeat(40)])).toEqual(['x'.repeat(TAG_MAX_LENGTH)])
    expect(normalizeTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(
      TAGS_PER_WORKFLOW,
    )

    expect(autoTagColor('Daily')).toBe(autoTagColor('daily'))
    const colors = new Set(Array.from({ length: 60 }, (_, i) => `标签${i}`).map(autoTagColor))
    expect(colors.has('slate')).toBe(false)
    expect(colors.size).toBeGreaterThanOrEqual(6)
    expect(tagColorOf({ Daily: 'slate' }, 'daily')).toBe('slate')

    expect(
      normalizeTagColors({ ' 周报 ': 'teal', 周报X: 'nope', '': 'blue', A: 'pink', a: 'green' }),
    ).toEqual({ 周报: 'teal', A: 'pink' })
  })

  it('setTags / addTags 在 tags.json 读写、不污染图文件、坏文件降级重写与改名删除同步', async () => {
    expectOk(await repo.create('甲'))
    expectOk(await repo.create('乙'))
    expect(expectOk(await repo.setTags('甲', ['写作', ' 每周 ', '写作']))).toEqual(['写作', '每周'])
    expect(await readFile(join(root, 'workflows', '甲.json'), 'utf8')).not.toContain('写作')
    expect((await repo.setTags('没有', ['x'])).ok).toBe(false)

    expectOk(await repo.remove('乙'))
    expectOk(await repo.rename('甲', '乙'))
    expect(await tagsByName()).toEqual({ 乙: ['写作', '每周'] })

    await writeFile(tagsFile(root), '{ broken')
    expect((await tagsByName()).乙).toBeUndefined()
    expectOk(await repo.addTags('乙', ['x']))
    expectOk(await repo.addTags('乙', ['X', 'y']))
    expect((await tagsByName()).乙).toEqual(['x', 'y'])
  })

  it('renameTag / deleteTag 跨工作流合并与清理', async () => {
    expectOk(await repo.create('甲'))
    expectOk(await repo.create('乙'))
    expectOk(await repo.setTags('甲', ['日报', '写作']))
    expectOk(await repo.setTags('乙', ['日报']))
    expect(expectOk(await repo.renameTag('日报', '写作'))).toEqual({ changed: 2, tag: '写作' })
    expect(await tagsByName()).toEqual({ 甲: ['写作'], 乙: ['写作'] })
    expect(expectOk(await repo.deleteTag('写作'))).toEqual({ changed: 2 })
    expect(await tagsByName()).toEqual({ 甲: undefined, 乙: undefined })
    expect((await repo.renameTag('x', '  ')).ok).toBe(false)
  })

  it('标签颜色随设、改名、无引用清除，adoptTagColors 不覆盖本机已选颜色', async () => {
    expectOk(await repo.create('甲'))
    expectOk(await repo.create('乙'))
    expectOk(await repo.setTags('甲', ['旧', '留']))
    expectOk(await repo.setTags('乙', ['新']))
    expectOk(await repo.setTagColor('旧', 'amber'))
    expectOk(await repo.renameTag('旧', '改'))
    expect(await repo.tagColors()).toEqual({ 改: 'amber' })
    expectOk(await repo.setTagColor('新', 'green'))
    expectOk(await repo.renameTag('改', '新'))
    expect(await repo.tagColors()).toEqual({ 新: 'green' })

    expectOk(await repo.adoptTagColors({ 新: 'blue', 留: 'coral', 没人用: 'teal' }))
    expect(await repo.tagColors()).toEqual({ 新: 'green', 留: 'coral' })

    expectOk(await repo.deleteTag('新'))
    expectOk(await repo.deleteTag('留'))
    expect(JSON.parse(await readFile(tagsFile(root), 'utf8'))).toEqual({ workflows: {} })
  })
})
