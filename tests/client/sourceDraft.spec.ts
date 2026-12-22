import { describe, expect, it } from 'vitest'

import {
  blankEntry,
  type DraftEntry,
  draftEntry,
  dropEntry,
  indexOf,
  isEntryUrl,
  localEntry,
  missingFields,
  putEntry,
  sameDraft,
  tidyEntry,
} from '../../src/client/model/sourceDraft.ts'
import {
  emptySourceIndex,
  readSourceIndex,
  type SourceEntry,
  type SourceIndex,
} from '../../src/shared/source.ts'

const NOW = new Date('2026-12-22T08:00:00.000Z')
const OLD = '2026-01-01T00:00:00.000Z'

function entry(id: string, patch: Partial<SourceEntry> = {}): SourceEntry {
  return {
    id,
    name: `流程 ${id}`,
    description: '',
    tags: [],
    version: 2,
    updatedAt: OLD,
    url: `${id}.wflite.zip`,
    sha256: 'a'.repeat(64),
    bytes: 1024,
    ...patch,
  }
}

function index(...workflows: SourceEntry[]): SourceIndex {
  return { ...emptySourceIndex('我的来源'), workflows }
}

/** 清单里的 `id` 那条改几项。 */
function edited(file: SourceIndex, id: string, change: Partial<DraftEntry>): DraftEntry {
  const saved = file.workflows.find((item) => item.id === id)
  if (saved === undefined) throw new Error(`没有 ${id}`)
  return { ...draftEntry(saved), ...change }
}

describe('填得对不对', () => {
  it('地址是完整网址或相对清单的路径；漏了 https:// 的网址不认', () => {
    for (const url of ['https://a.example/x.zip', '代码审查.wflite.zip', 'packs/a.wflite.zip']) {
      expect(isEntryUrl(url)).toBe(true)
    }
    for (const url of ['', 'github.com/me/flows/a.zip', 'file:///C:/a.zip', 'ftp://a/b.zip']) {
      expect(isEntryUrl(url)).toBe(false)
    }
  })

  it('按名称、地址说缺什么；版本从 1 起，不会缺', () => {
    const blank = blankEntry('a')
    expect(missingFields(blank)).toEqual(['name', 'url'])
    expect(blank.version).toBe(1)
    expect(missingFields({ ...blank, name: 'A', url: 'a.zip' })).toEqual([])
  })
})

describe('编辑框', () => {
  it('动没动过看各项内容；交出去时去掉头尾空白', () => {
    const start = blankEntry('a')
    expect(sameDraft(start, { ...start })).toBe(true)
    expect(sameDraft(start, { ...start, tags: ['常用'] })).toBe(false)
    expect(sameDraft(start, { ...start, url: 'a.zip' })).toBe(false)
    expect(tidyEntry({ ...start, name: ' A ', version: 2, url: ' a.zip ' })).toMatchObject({
      name: 'A',
      version: 2,
      url: 'a.zip',
    })
  })
})

describe('从本机填一条', () => {
  it('地址是导出的包的文件名，% 和 # 转义后仍指向那个文件', () => {
    const local = localEntry({ id: 'w1', name: '进度 100% #1', version: 3, tags: ['常用'] })
    expect(local).toMatchObject({ id: 'w1', version: 3, tags: ['常用'] })
    expect(local.url).toBe('进度 100%25 %231.wflite.zip')
    expect(missingFields(local)).toEqual([])
    expect(decodeURIComponent(new URL(local.url, 'https://a.example/').pathname)).toBe(
      '/进度 100% #1.wflite.zip',
    )
  })
})

describe('改清单里的一条', () => {
  const file = index(entry('a'), entry('b'), entry('c'))

  it('没动过就原样写回；换掉的留在原来的位置，新的接在最后', () => {
    expect(putEntry(file, edited(file, 'b', { description: '  ' }), NOW)).toEqual(file)
    const added = localEntry({ id: 'd', name: 'D', version: 1, tags: [] })
    const next = putEntry(putEntry(file, edited(file, 'b', { name: 'B' }), NOW), added, NOW)
    expect(next.workflows.map(({ name }) => name)).toEqual(['流程 a', 'B', '流程 c', 'D'])
    expect(next.workflows[0]).toEqual(entry('a'))
  })

  it('只改说明时保留包的校验值和大小，换了更新时间', () => {
    const [written] = putEntry(file, edited(file, 'a', { description: ' 说明 ' }), NOW).workflows
    expect(written).toEqual({ ...entry('a'), description: '说明', updatedAt: NOW.toISOString() })
  })

  it('地址或版本变了，校验值和大小不再写', () => {
    for (const change of [{ version: 3 }, { url: 'https://a.example/a.zip' }]) {
      const [written] = putEntry(file, edited(file, 'a', change), NOW).workflows
      expect(written).not.toHaveProperty('sha256')
      expect(written).not.toHaveProperty('bytes')
    }
  })

  it('去掉一条，别的不动', () => {
    expect(dropEntry(file, 'b')).toEqual(index(entry('a'), entry('c')))
  })

  it('写下的清单读回来一条不少', () => {
    const written = putEntry(
      index(),
      localEntry({ id: undefined, name: 'A', version: 1, tags: ['x'] }),
      NOW,
    )
    expect(readSourceIndex(JSON.parse(JSON.stringify(written)))).toEqual({
      ok: true,
      index: written,
    })
  })
})

describe('来源现在的清单', () => {
  it('去掉只在本机有意义的几样，就是它的 wflite.json', () => {
    const file = index(entry('a'), entry('b'))
    const entries = file.workflows.map((item) => ({
      ...item,
      href: 'https://a.example/x.zip',
      local: { workflow: '本机的', received: 2 },
    }))
    expect(indexOf({ name: file.name, description: '', entries })).toEqual(file)
  })
})
