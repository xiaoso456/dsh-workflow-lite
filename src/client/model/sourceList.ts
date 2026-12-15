/**
 * dsh-workflow-lite — 工作流中心「发现」页左栏怎么排：不分组 / 按类型（自带、我添加的）分组，名称 / 最近读到 / 工作流数排序，
 * 全部 / 有更新 / 读不到筛选（{@link ListSpec}）。纯计算，不碰界面。
 *
 * 默认按名称：来源每次进页面都会重读一遍，按最近读到排的话检查一次顺序就跳一次。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/sourceList
 */

import type { SourceView } from '../../shared/wire/remote.ts'
import { byValue, fixedOrder, type ListSpec, type StoredView } from './listView.ts'
import { sourceTitle, sourceUpdates } from './sources.ts'

export type SourceGroupBy = 'kind' | 'none'
export type SourceSortBy = 'name' | 'recent' | 'count'
export type SourceShow = 'all' | 'updates' | 'broken'

export const SOURCE_GROUPS: readonly SourceGroupBy[] = ['kind', 'none']
export const SOURCE_SORTS: readonly SourceSortBy[] = ['name', 'recent', 'count']
export const SOURCE_SHOWS: readonly SourceShow[] = ['all', 'updates', 'broken']

export interface SourceListView {
  group: SourceGroupBy
  sort: SourceSortBy
  show: SourceShow
}

export const SOURCE_VIEW: StoredView<SourceListView> = {
  key: 'workflow-lite.hubDiscover',
  defaults: { group: 'none', sort: 'name', show: 'all' },
  choices: { group: SOURCE_GROUPS, sort: SOURCE_SORTS, show: SOURCE_SHOWS },
}

/** 按类型分的两组。 */
export type SourceKind = 'builtin' | 'added'

/** 搜索时一个来源能被哪些字找到：名字、地址、说明，和清单里各条的名字、说明、标签。 */
export function sourceSearchText(source: SourceView, unnamed: string): string[] {
  return [
    sourceTitle(source, unnamed),
    source.url,
    source.description,
    ...source.entries.flatMap((entry) => [entry.name, entry.description, ...entry.tags]),
  ]
}

const byName = (a: SourceView, b: SourceView): number =>
  sourceTitle(a, '').localeCompare(sourceTitle(b, '')) || a.url.localeCompare(b.url)

export const SOURCE_LIST: ListSpec<
  SourceView,
  Exclude<SourceGroupBy, 'none'>,
  SourceSortBy,
  SourceShow
> = {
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
    kind: (source) => [source.builtin === true ? 'builtin' : 'added'],
  },
  order: {
    kind: fixedOrder(['builtin', 'added']),
  },
}
