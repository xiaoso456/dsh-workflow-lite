/**
 * dsh-workflow-lite — 工作流中心「发现」页左栏怎么排：按位置（本地、远程）/ 按类型（自带、我添加的）/ 不分组，
 * 名称 / 最近读到 / 工作流数排序，全部 / 有更新 / 读不到筛选（{@link ListSpec}）。纯计算，不碰界面。
 *
 * 默认按位置分组、按名称排：来源每次进页面都会重读一遍，按最近读到排的话检查一次顺序就跳一次。
 * 右栏看哪个来源也在这里定（{@link shownSource}）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/sourceList
 */

import type { SourceView } from '../../shared/wire/remote.ts'
import {
  type ArrangedList,
  arrangeList,
  byValue,
  fixedOrder,
  type ListSpec,
  type StoredView,
} from './listView.ts'
import { matchesWords, searchWords } from './search.ts'
import { sourceTitle, sourceUpdates } from './sources.ts'

export type SourceGroupBy = 'place' | 'kind' | 'none'
export type SourceSortBy = 'name' | 'recent' | 'count'
export type SourceShow = 'all' | 'updates' | 'broken'
/** 分组时的组键（不分组没有组键）。 */
export type SourceGroupKey = Exclude<SourceGroupBy, 'none'>

export const SOURCE_GROUPS: readonly SourceGroupBy[] = ['place', 'kind', 'none']
export const SOURCE_SORTS: readonly SourceSortBy[] = ['name', 'recent', 'count']
export const SOURCE_SHOWS: readonly SourceShow[] = ['all', 'updates', 'broken']

export interface SourceListView {
  group: SourceGroupBy
  sort: SourceSortBy
  show: SourceShow
}

export const SOURCE_VIEW: StoredView<SourceListView> = {
  key: 'workflow-lite.hubDiscover',
  defaults: { group: 'place', sort: 'name', show: 'all' },
  choices: { group: SOURCE_GROUPS, sort: SOURCE_SORTS, show: SOURCE_SHOWS },
}

/** 按位置分的两组：清单文件在本机（自己做的），还是从网址读。 */
export type SourcePlace = 'local' | 'remote'

/** 按类型分的两组。 */
export type SourceKind = 'builtin' | 'added'

/** 搜索时一个来源能被哪些字找到：名字、地址、说明，和清单里各条的名字、说明、标签。 */
export function sourceSearchText(source: SourceView, unnamed: string): string[] {
  return [
    sourceTitle(source, unnamed),
    source.file ?? source.url,
    source.description,
    ...source.entries.flatMap((entry) => [entry.name, entry.description, ...entry.tags]),
  ]
}

const byName = (a: SourceView, b: SourceView): number =>
  sourceTitle(a, '').localeCompare(sourceTitle(b, '')) || a.url.localeCompare(b.url)

export const SOURCE_LIST: ListSpec<SourceView, SourceGroupKey, SourceSortBy, SourceShow> = {
  keep: {
    all: () => true,
    updates: (source) => sourceUpdates(source) > 0,
    broken: (source) => source.error !== undefined,
  },
  sort: {
    name: byName,
    recent: byValue((source) => source.okAt, -1, byName),
    count: (a, b) => b.entries.length - a.entries.length || byName(a, b),
  },
  keys: {
    place: (source) => [source.file === undefined ? 'remote' : 'local'],
    kind: (source) => [source.builtin === true ? 'builtin' : 'added'],
  },
  order: {
    place: fixedOrder(['local', 'remote']),
    kind: fixedOrder(['builtin', 'added']),
  },
}

export type ArrangedSources = ArrangedList<SourceView, SourceGroupKey, SourceShow>

/** 左栏摆出来的：按搜索的字筛过，再照视图选项筛、排、分组。`unnamed` 是没名字的来源搜得到的称呼。 */
export function arrangeSources(
  list: readonly SourceView[],
  query: string,
  view: SourceListView,
  unnamed: string,
): ArrangedSources {
  const words = searchWords(query)
  const matched = list.filter((source) => matchesWords(words, sourceSearchText(source, unnamed)))
  return arrangeList(matched, view, SOURCE_LIST)
}

/**
 * 右栏看哪个来源：点过的那个还在就是它；没点过（或它被移除了）看左栏第一个；
 * 搜不到、筛空了也不空着，看列表里的第一个。一个来源都没有时没有。
 */
export function shownSource(
  list: readonly SourceView[],
  picked: string | null,
  arranged: ArrangedSources,
): SourceView | undefined {
  return list.find((source) => source.url === picked) ?? arranged.groups[0]?.entries[0] ?? list[0]
}
