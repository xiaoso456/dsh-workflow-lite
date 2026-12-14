import { describe, expect, it } from 'vitest'
import { JSDELIVR, mirrorChoices, mirrorUrl, parseLink } from '../../src/shared/remoteLink.ts'
import {
  emptySourceIndex,
  readSourceIndex,
  resolveEntryUrl,
  SOURCE_FORMAT,
  SOURCE_KIND,
  type SourceEntry,
  sourceBase,
  sourceText,
  upsertEntry,
} from '../../src/shared/source.ts'

const entry = (id: string, extra: Partial<SourceEntry> = {}): SourceEntry => ({
  id,
  name: id,
  description: '',
  tags: [],
  version: 1,
  updatedAt: '',
  url: `${id}.wflite.zip`,
  ...extra,
})

describe('链接识别（parseLink）', () => {
  it('GitHub 仓库、目录、文件链接换成原始文件地址', () => {
    expect(parseLink('https://github.com/o/r')).toEqual({
      kind: 'repo',
      url: 'https://raw.githubusercontent.com/o/r/HEAD/wflite.json',
    })
    expect(parseLink('https://github.com/o/r.git')?.url).toBe(
      'https://raw.githubusercontent.com/o/r/HEAD/wflite.json',
    )
    expect(parseLink('https://github.com/o/r/tree/main/flows')).toEqual({
      kind: 'repo',
      url: 'https://raw.githubusercontent.com/o/r/main/flows/wflite.json',
    })
    expect(parseLink('https://github.com/o/r/blob/main/a/周报.wflite.zip')).toEqual({
      kind: 'package',
      url: 'https://raw.githubusercontent.com/o/r/main/a/%E5%91%A8%E6%8A%A5.wflite.zip',
    })
  })

  it('Gitee 走 raw 路径，其余按后缀猜', () => {
    expect(parseLink('https://gitee.com/o/r')).toEqual({
      kind: 'repo',
      url: 'https://gitee.com/o/r/raw/HEAD/wflite.json',
    })
    expect(parseLink('https://example.com/x/wflite.json')?.kind).toBe('index')
    expect(parseLink('https://example.com/x/a.wflite.zip')?.kind).toBe('package')
    expect(parseLink('https://example.com/x')?.kind).toBe('link')
  })

  it('不是 http(s)、带账号密码、带空白的不认', () => {
    expect(parseLink('ftp://example.com/a.zip')).toBeNull()
    expect(parseLink('https://u:p@example.com/a.zip')).toBeNull()
    expect(parseLink('https://example.com/a b.zip')).toBeNull()
    expect(parseLink('不是链接')).toBeNull()
    expect(parseLink('')).toBeNull()
  })
})

describe('下载镜像（mirrorUrl）', () => {
  const raw = 'https://raw.githubusercontent.com/o/r/main/flows/wflite.json'

  it('前缀镜像只给 GitHub 的地址加前缀', () => {
    expect(mirrorUrl(raw, 'https://gh-proxy.com/')).toBe(`https://gh-proxy.com/${raw}`)
    expect(mirrorUrl('https://example.com/wflite.json', 'https://gh-proxy.com/')).toBeNull()
    expect(mirrorUrl(raw, '')).toBeNull()
  })

  it('jsDelivr 换成 cdn 地址', () => {
    expect(mirrorUrl(raw, JSDELIVR)).toBe('https://cdn.jsdelivr.net/gh/o/r@main/flows/wflite.json')
    expect(mirrorUrl('https://github.com/o/r/releases/download/v1/a.zip', JSDELIVR)).toBeNull()
  })

  it('mirrorChoices：仓库链接先换成要取的文件再改写；不是 GitHub 不列，jsDelivr 不认的不列', () => {
    const choices = mirrorChoices('https://github.com/o/r/tree/main/team')
    const file = 'https://raw.githubusercontent.com/o/r/main/team/wflite.json'
    expect(choices).toEqual([
      {
        value: 'https://gh-proxy.com/',
        label: 'gh-proxy.com',
        url: `https://gh-proxy.com/${file}`,
      },
      {
        value: 'https://gh-proxy.org/',
        label: 'gh-proxy.org',
        url: `https://gh-proxy.org/${file}`,
      },
      {
        value: JSDELIVR,
        label: 'jsDelivr',
        url: 'https://cdn.jsdelivr.net/gh/o/r@main/team/wflite.json',
      },
    ])
    expect(mirrorChoices('https://example.com/wflite.json')).toEqual([])
    const release = mirrorChoices('https://github.com/o/r/releases/download/v1/a.wflite.zip')
    expect(release.map((choice) => choice.value)).not.toContain(JSDELIVR)
    expect(release).toHaveLength(2)
  })
})

describe('源清单（source.ts）', () => {
  it('读清单：校验种类、格式，丢掉坏条目', () => {
    const read = readSourceIndex({
      format: SOURCE_FORMAT,
      kind: SOURCE_KIND,
      name: '示例',
      workflows: [entry('good'), { id: '', name: 'bad' }],
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.index.workflows.map((item) => item.id)).toEqual(['good'])
    expect(readSourceIndex({ kind: 'other' }).ok).toBe(false)
    expect(
      readSourceIndex({ format: SOURCE_FORMAT + 1, kind: SOURCE_KIND, workflows: [] }).ok,
    ).toBe(false)
  })

  it('相对地址按清单所在位置解析；有查询串的跳转地址不当基准', () => {
    expect(resolveEntryUrl('https://a.com/x/wflite.json', 'b.wflite.zip')).toBe(
      'https://a.com/x/b.wflite.zip',
    )
    expect(resolveEntryUrl('https://a.com/x/wflite.json', '../y/b.zip')).toBe(
      'https://a.com/y/b.zip',
    )
    expect(resolveEntryUrl('https://a.com/x/wflite.json', 'ftp://c/b.zip')).toBeNull()
    expect(sourceBase('https://a.com/x/wflite.json', 'https://cdn.com/q/wflite.json')).toBe(
      'https://cdn.com/q/wflite.json',
    )
    expect(sourceBase('https://gitee.com/o/r/raw/HEAD/wflite.json', 'https://s.com/f?sig=1')).toBe(
      'https://gitee.com/o/r/raw/HEAD/wflite.json',
    )
  })

  it('upsertEntry 按 id 换掉旧的、新的加在后面；sourceText 能读回来', () => {
    let index = emptySourceIndex('我的')
    index = upsertEntry(index, entry('a'))
    index = upsertEntry(index, entry('b'))
    index = upsertEntry(index, entry('a', { version: 3 }))
    expect(index.workflows.map((item) => [item.id, item.version])).toEqual([
      ['a', 3],
      ['b', 1],
    ])
    const again = readSourceIndex(JSON.parse(sourceText(index)))
    expect(again.ok && again.index.workflows.length).toBe(2)
  })
})
