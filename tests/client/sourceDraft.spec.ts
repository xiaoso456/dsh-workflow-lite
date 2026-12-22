import { describe, expect, it } from 'vitest'

import {
  blankEntry,
  draftChanges,
  draftIndex,
  draftOf,
  isChanged,
  isEntryUrl,
  localEntry,
  missingFields,
  openedDraft,
  type SourceDraft,
  sameDraft,
  savedDraft,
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

function edited(draft: SourceDraft, id: string, change: object): SourceDraft {
  return {
    ...draft,
    entries: draft.entries.map((item) => (item.id === id ? { ...item, ...change } : item)),
  }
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

describe('和文件里的比', () => {
  const file = index(entry('a'), entry('b'), entry('c'))

  it('没动过就没有改动，原样写回', () => {
    const draft = draftOf(file)
    expect(isChanged(draftChanges(draft, file))).toBe(false)
    expect(draftIndex(draft, file, NOW)).toEqual(file)
  })

  it('数得出新加、改过、去掉和改了名称', () => {
    const draft = edited(draftOf(file), 'a', { description: '说明' })
    const next: SourceDraft = {
      name: '新名字',
      entries: [
        ...draft.entries.filter((item) => item.id !== 'b'),
        localEntry({ id: 'd', name: 'D', version: 1, tags: [] }),
      ],
    }
    expect(draftChanges(next, file)).toEqual({ added: 1, edited: 1, removed: 1, renamed: true })
    expect(draftChanges(next, null)).toEqual({ added: 3, edited: 0, removed: 0, renamed: false })
  })

  it('只改说明时保留包的校验值和大小，换了更新时间', () => {
    const [written] = draftIndex(
      edited(draftOf(file), 'a', { description: ' 说明 ' }),
      file,
      NOW,
    ).workflows
    expect(written).toEqual({ ...entry('a'), description: '说明', updatedAt: NOW.toISOString() })
  })

  it('地址或版本变了，校验值和大小不再写', () => {
    for (const change of [{ version: 3 }, { url: 'https://a.example/a.zip' }]) {
      const [written] = draftIndex(edited(draftOf(file), 'a', change), file, NOW).workflows
      expect(written).not.toHaveProperty('sha256')
      expect(written).not.toHaveProperty('bytes')
    }
  })

  it('写下的清单读回来一条不少', () => {
    const draft: SourceDraft = {
      name: ' 我的来源 ',
      entries: [localEntry({ id: undefined, name: 'A', version: 1, tags: ['x'] })],
    }
    const written = draftIndex(draft, null, NOW)
    expect(written.name).toBe('我的来源')
    expect(readSourceIndex(JSON.parse(JSON.stringify(written)))).toEqual({
      ok: true,
      index: written,
    })
  })
})

describe('打开、保存之后', () => {
  it('换到已有清单的文件夹：读它的，还没存过的接在后面', () => {
    const before: SourceDraft = {
      name: '草稿',
      entries: [
        ...draftOf(index(entry('old'))).entries,
        localEntry({ id: 'a', name: 'A', version: 9, tags: [] }),
        localEntry({ id: 'new', name: 'N', version: 1, tags: [] }),
      ],
    }
    const opened = openedDraft(index(entry('a')), before)
    expect(opened.name).toBe('我的来源')
    expect(opened.entries.map((item) => [item.id, item.version])).toEqual([
      ['a', 2],
      ['new', 1],
    ])
  })

  it('写下之后不再算改动，保存途中又填的字留着', () => {
    const draft: SourceDraft = {
      name: '我的来源',
      entries: [localEntry({ id: 'a', name: 'A', version: 1, tags: [] })],
    }
    const written = draftIndex(draft, null, NOW)
    expect(isChanged(draftChanges(savedDraft(draft, written), written))).toBe(false)
    const typed = savedDraft(edited(draft, 'a', { description: '后来写的' }), written)
    expect(typed.entries[0]?.description).toBe('后来写的')
    expect(draftChanges(typed, written).edited).toBe(1)
  })
})
