/**
 * dsh-workflow-lite — 来源（源清单）的纯计算：清单里一条对本机是什么状态、一个来源有几条更新、来源怎么称呼。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/sources
 */

import { madeSourceId } from '../../shared/source.ts'
import type { SourceEntryView, SourceView } from '../../shared/wire/remote.ts'

/** 清单里一条对本机：没导入过、导入过且已是最新、导入过且来源有更新。 */
export type EntryStatus = 'new' | 'imported' | 'update'

export function entryStatus(entry: Pick<SourceEntryView, 'local' | 'version'>): EntryStatus {
  if (entry.local === undefined) return 'new'
  return entry.version > (entry.local.received ?? 0) ? 'update' : 'imported'
}

/** 清单按状态分组、有更新的排最前；空的组不给，组里照清单原来的先后。 */
export function entryGroups<E extends Pick<SourceEntryView, 'local' | 'version'>>(
  entries: readonly E[],
): { status: EntryStatus; entries: E[] }[] {
  return (['update', 'new', 'imported'] as const).flatMap((status) => {
    const own = entries.filter((entry) => entryStatus(entry) === status)
    return own.length === 0 ? [] : [{ status, entries: own }]
  })
}

/** 一个来源里有几条本机导入过、来源又更新了。 */
export function sourceUpdates(source: Pick<SourceView, 'entries'>): number {
  return source.entries.filter((entry) => entryStatus(entry) === 'update').length
}

/** 来源的名字：清单里没写就用地址的主机名。 */
export function sourceTitle(source: Pick<SourceView, 'name' | 'url'>, unnamed: string): string {
  if (source.name !== '') return source.name
  try {
    return new URL(source.url).host || unnamed
  } catch {
    return unnamed
  }
}

/** 来源的地址写给人看：自己做的没有网址，换成 `made` 这句话。 */
export function addressText(url: string, made: string): string {
  return madeSourceId(url) === null ? url : made
}

/** 地址的主机名（读取步骤里「连接 xxx」用）。 */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
