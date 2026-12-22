import { describe, expect, it } from 'vitest'
import { readFailure } from '../../src/client/app/readFailure.ts'
import { canReceive, incomingFrom, linkHint } from '../../src/client/model/incoming.ts'
import { arrangeList } from '../../src/client/model/listView.ts'
import {
  canSuggestMirror,
  fastestMirror,
  mirrorPick,
  mirrorValue,
  secondsText,
} from '../../src/client/model/mirror.ts'
import { originMark } from '../../src/client/model/origins.ts'
import { matchesWords, searchWords } from '../../src/client/model/search.ts'
import {
  arrangeSources,
  SOURCE_LIST,
  SOURCE_VIEW,
  type SourceListView,
  shownSource,
  sourceSearchText,
} from '../../src/client/model/sourceList.ts'
import {
  entryGroups,
  entryStatus,
  sourceTitle,
  sourceUpdates,
} from '../../src/client/model/sources.ts'
import { updateRows } from '../../src/client/model/updateRows.ts'
import { unreachableUrl, WorkflowLiteRpcError } from '../../src/client/rpc.ts'
import type {
  OriginView,
  SourceEntryView,
  SourceView,
  UpdatePreview,
} from '../../src/shared/wire/remote.ts'

const transfer = (data: Record<string, string>, files: File[] = []) => ({
  files,
  getData: (type: string) => data[type] ?? '',
})

describe('拖进来、粘贴进来的东西（incomingFrom）', () => {
  it('有文件先取文件，否则取 uri-list 第一条，再看纯文字像不像链接', () => {
    const file = new File(['x'], 'a.wflite.zip')
    expect(incomingFrom(transfer({ 'text/plain': 'https://a.test/x' }, [file]))).toEqual({ file })
    expect(
      incomingFrom(
        transfer({ 'text/uri-list': '# 注释\nhttps://a.test/wflite.json\nhttps://b.test' }),
      ),
    ).toEqual({ link: 'https://a.test/wflite.json' })
    expect(incomingFrom(transfer({ 'text/plain': ' https://github.com/o/r ' }))).toEqual({
      link: 'https://github.com/o/r',
    })
    expect(incomingFrom(transfer({ 'text/plain': '随便一句话' }))).toBeNull()
  })

  it('拖动时只看类型', () => {
    expect(canReceive(['Files'])).toBe(true)
    expect(canReceive(['text/uri-list', 'text/plain'])).toBe(true)
    expect(canReceive(['text/plain'])).toBe(false)
  })

  it('输入框里认出的种类', () => {
    expect(linkHint('')).toBeNull()
    expect(linkHint('abc')).toBe('invalid')
    expect(linkHint('https://github.com/o/r')).toBe('repo')
  })
})

describe('清单条目与来源', () => {
  it('没导入、已导入、有更新', () => {
    expect(entryStatus({ version: 2 })).toBe('new')
    expect(entryStatus({ version: 2, local: { workflow: 'a', received: 2 } })).toBe('imported')
    expect(entryStatus({ version: 3, local: { workflow: 'a', received: 2 } })).toBe('update')
    expect(entryStatus({ version: 1, local: { workflow: 'a', received: null } })).toBe('update')
    // 分组：有更新的排最前，空的组不给，组里照原来的先后。
    const fresh = [{ version: 1 }, { version: 2 }]
    const update = { version: 3, local: { workflow: 'a', received: 2 } }
    expect(entryGroups([...fresh, update])).toEqual([
      { status: 'update', entries: [update] },
      { status: 'new', entries: fresh },
    ])
    expect(
      sourceUpdates({
        entries: [{ version: 3, local: { workflow: 'a', received: 2 } }, { version: 1 }] as never,
      }),
    ).toBe(1)
  })

  it('来源名缺省用主机名', () => {
    expect(sourceTitle({ name: '', url: 'https://a.test/x/wflite.json' }, '未命名')).toBe('a.test')
    expect(sourceTitle({ name: '官方', url: 'https://a.test' }, '未命名')).toBe('官方')
  })

  it('工作流行上的标记：有更新、读不到，其余不标', () => {
    const origin = (state: OriginView['state'], latest: number | null = 3): OriginView => ({
      workflow: 'a',
      url: 'https://a.test',
      received: 2,
      latest,
      current: null,
      state,
    })
    expect(originMark(undefined)).toBeNull()
    expect(originMark(origin('update'))).toEqual({ kind: 'update', version: 3 })
    expect(originMark(origin('broken'))).toEqual({ kind: 'broken' })
    expect(originMark(origin('gone'))).toEqual({ kind: 'gone' })
    expect(originMark(origin('latest'))).toBeNull()
  })
})

describe('下载镜像下拉', () => {
  it('值和选项互相换算', () => {
    expect(mirrorPick('')).toBe('off')
    expect(mirrorPick('jsdelivr')).toBe('jsdelivr')
    expect(mirrorPick('https://gh-proxy.com/')).toBe('https://gh-proxy.com/')
    expect(mirrorPick('https://my.proxy/')).toBe('custom')
    expect(mirrorValue('off', 'https://my.proxy/')).toBe('')
    expect(mirrorValue('custom', 'https://my.proxy/')).toBe('https://my.proxy/')
    expect(mirrorValue('custom', 'jsdelivr')).toBe('https://')
  })
})

describe('没连通时的镜像建议', () => {
  it('只有没连通的失败取得到原地址', () => {
    const url = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
    expect(
      unreachableUrl(new WorkflowLiteRpcError('io_error', '连不上', { unreachable: true, url })),
    ).toBe(url)
    expect(unreachableUrl(new WorkflowLiteRpcError('io_error', '404', {}))).toBeNull()
    expect(unreachableUrl(new Error('x'))).toBeNull()
  })

  it('GitHub 的地址才建议；推荐最快的那个通的；都不通不推荐', () => {
    expect(canSuggestMirror('https://github.com/o/r')).toBe(true)
    expect(canSuggestMirror('https://example.test/wflite.json')).toBe(false)
    expect(canSuggestMirror(null)).toBe(false)
    const probe = (mirror: string, ms: number | null) => ({ mirror, label: mirror, ms })
    expect(fastestMirror([probe('a', 900), probe('b', null), probe('c', 300)])).toBe('c')
    expect(fastestMirror([probe('a', null), probe('b', null)])).toBeNull()
    expect(fastestMirror([])).toBeNull()
  })

  it('读失败的提示：GitHub 的地址没连通且给了重试才带镜像建议', () => {
    const url = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
    const retry = () => undefined
    const unreachable = new WorkflowLiteRpcError('io_error', '连不上', { unreachable: true, url })
    expect(readFailure(unreachable, retry)).toEqual({ text: '连不上', mirror: { url, retry } })
    expect(readFailure(unreachable)).toEqual({ text: '连不上' })
    const elsewhere = new WorkflowLiteRpcError('io_error', '连不上', {
      unreachable: true,
      url: 'https://example.test/x.json',
    })
    expect(readFailure(elsewhere, retry)).toEqual({ text: '连不上' })
    expect(readFailure(new Error('坏了'), retry)).toEqual({ text: '坏了' })
  })

  it('秒数一位小数，最少 0.1', () => {
    expect(secondsText(1234)).toBe('1.2')
    expect(secondsText(12)).toBe('0.1')
  })
})

describe('更新对话框的版本行（updateRows）', () => {
  const preview = (extra: Partial<UpdatePreview> = {}): UpdatePreview => ({
    token: 't',
    workflow: 'a',
    trace: { url: 'u', final: 'u', bytes: 1 },
    versions: [
      { n: 3, createdAt: 3, note: '三', upstream: 3, nodeCount: 1, fresh: true, current: false },
      { n: 2, createdAt: 2, note: '二', upstream: 2, nodeCount: 1, fresh: false, current: true },
    ],
    nothing: false,
    unsaved: false,
    current: 2,
    currentUpstream: 2,
    target: { n: 3, upstream: 3 },
    autoSave: null,
    defaultSwitch: true,
    clashes: [],
    skillsRoot: '',
    skills: [],
    memories: { kept: 0, created: 0 },
    ...extra,
  })

  it('切的时候「当前」落到目标那一版，不切留在原来的', () => {
    expect(updateRows(preview(), true).find((row) => row.current)?.n).toBe(3)
    expect(updateRows(preview(), false).find((row) => row.current)?.n).toBe(2)
  })

  it('有没存的改动：排在新加的版本下面，切的话会先存成 autoSave', () => {
    const p = preview({ unsaved: true, autoSave: 4, defaultSwitch: false })
    const stay = updateRows(p, false)
    expect(stay.map((row) => row.key)).toEqual(['v3', 'unsaved', 'v2'])
    expect(stay[1]).toMatchObject({ unsaved: true, n: null, current: true })
    const go = updateRows(p, true)
    expect(go[1]).toMatchObject({ unsaved: true, n: 4, current: false })
    expect(go.find((row) => row.current)?.n).toBe(3)
  })
})

describe('「发现」左栏怎么排（SOURCE_LIST）', () => {
  const source = (url: string, extra: Partial<SourceView> = {}): SourceView => ({
    url,
    name: '',
    description: '',
    entries: [],
    added: true,
    ...extra,
  })
  const entry = (id: string, version: number, received?: number): SourceEntryView => ({
    id,
    url: `${id}.wflite.zip`,
    updatedAt: '2026-12-01',
    name: id,
    description: '',
    tags: [],
    version,
    href: `https://a.test/${id}.wflite.zip`,
    ...(received === undefined ? {} : { local: { workflow: id, received } }),
  })
  const official = source('https://a.test/official.json', {
    name: 'Official',
    builtin: true,
    okAt: 1,
    entries: [entry('周报整理', 2, 1)],
  })
  const mine = source('https://b.test/mine.json', {
    name: 'Alpha',
    okAt: 3,
    entries: [entry('代码评审', 1), entry('发版检查', 1)],
  })
  const broken = source('https://c.test/x.json', { name: 'Beta', error: '超时' })
  const all = [official, mine, broken]
  const urls = (view: SourceListView) =>
    arrangeList(all, view, SOURCE_LIST).groups.map((group) => [
      group.key,
      group.entries.map((item) => item.name),
    ])

  it('按名称、最近读到（没读到过的在最后）、工作流数排；筛有更新、读不到，各自计数', () => {
    expect(urls({ group: 'none', sort: 'name', show: 'all' })).toEqual([
      ['', ['Alpha', 'Beta', 'Official']],
    ])
    expect(urls({ group: 'none', sort: 'recent', show: 'all' })).toEqual([
      ['', ['Alpha', 'Official', 'Beta']],
    ])
    expect(urls({ group: 'none', sort: 'count', show: 'all' })).toEqual([
      ['', ['Alpha', 'Official', 'Beta']],
    ])
    expect(urls({ group: 'none', sort: 'name', show: 'updates' })).toEqual([['', ['Official']]])
    expect(urls({ group: 'none', sort: 'name', show: 'broken' })).toEqual([['', ['Beta']]])
    expect(arrangeList(all, SOURCE_VIEW.defaults, SOURCE_LIST).counts).toEqual({
      all: 3,
      updates: 1,
      broken: 1,
    })
  })

  it('默认按位置分组：自己做的在前，从网址读的（含自带）在后', () => {
    const made = source('local:0123456789abcdef', { name: 'Made', file: 'C:/x/wflite.json' })
    expect(SOURCE_VIEW.defaults.group).toBe('place')
    const { groups } = arrangeList([...all, made], SOURCE_VIEW.defaults, SOURCE_LIST)
    expect(groups.map((group) => [group.key, group.entries.map((item) => item.name)])).toEqual([
      ['local', ['Made']],
      ['remote', ['Alpha', 'Beta', 'Official']],
    ])
  })

  it('按类型分组：自带在前，我添加的在后', () => {
    expect(urls({ group: 'kind', sort: 'name', show: 'all' })).toEqual([
      ['builtin', ['Official']],
      ['added', ['Alpha', 'Beta']],
    ])
  })

  it('搜索能搜到来源名、地址和清单里的工作流', () => {
    const text = sourceSearchText(mine, '未命名')
    expect(matchesWords(searchWords('alpha'), text)).toBe(true)
    expect(matchesWords(searchWords('b.test'), text)).toBe(true)
    expect(matchesWords(searchWords('发版'), text)).toBe(true)
    expect(matchesWords(searchWords('周报'), text)).toBe(false)
  })

  it('左栏先按搜索的字筛，再照视图选项排', () => {
    const view: SourceListView = { group: 'none', sort: 'name', show: 'all' }
    const names = (query: string) =>
      arrangeSources(all, query, view, '未命名').groups.flatMap((group) =>
        group.entries.map((item) => item.name),
      )
    expect(names('')).toEqual(['Alpha', 'Beta', 'Official'])
    expect(names('周报')).toEqual(['Official'])
    expect(names('没有这个')).toEqual([])
  })

  it('右栏看点过的那个；没点过或它没了看左栏第一个；搜空了看列表第一个', () => {
    const view: SourceListView = { group: 'none', sort: 'name', show: 'all' }
    const arranged = arrangeSources(all, '', view, '未命名')
    expect(shownSource(all, broken.url, arranged)).toBe(broken)
    expect(shownSource(all, null, arranged)).toBe(mine)
    expect(shownSource(all, 'https://gone.test/x.json', arranged)).toBe(mine)
    const nothing = arrangeSources(all, '没有这个', view, '未命名')
    expect(shownSource(all, null, nothing)).toBe(official)
    expect(shownSource([], null, arrangeSources([], '', view, '未命名'))).toBeUndefined()
  })
})
