/**
 * dsh-workflow-lite — 版本时间线上写什么：左边的日期与时刻、没写说明时的改动摘要。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/versionTimeline
 */

import type { ChangedCards, VersionChanges } from '../../shared/types.ts'
import type { T } from '../i18n.ts'
import { clockTime, dayTime, shortDate } from './time.ts'

/** 一行左边的时间：一天里只有头一行写日期，其余只写几点几分。 */
export interface TimelineWhen {
  /** 换了一天的头一行才有。 */
  date: string | null
  /** 时间读不出来（文件坏了）是空串。 */
  time: string
}

/** 从新到旧每一行的时间怎么写。 */
export function timelineWhens(entries: readonly { createdAt: number }[]): TimelineWhen[] {
  let last: number | null = null
  return entries.map(({ createdAt }) => {
    if (createdAt <= 0) return { date: null, time: '' }
    const day = dayTime(createdAt)
    const fresh = day !== last
    last = day
    return { date: fresh ? shortDate(createdAt) : null, time: clockTime(createdAt) }
  })
}

/** 摘要里的一段：加了 / 改了 / 删了哪些。 */
export interface ChangeMark {
  kind: 'added' | 'changed' | 'removed'
  text: string
}

function names(t: T, cards: ChangedCards): string {
  const listed = cards.names.join(t('ver.nameJoin'))
  return cards.total > cards.names.length
    ? t('ver.nameMore').replace('{names}', listed).replace('{n}', String(cards.total))
    : listed
}

/** 点名写的摘要（版本行里）：加了的、改了的（连线、设置跟在后面）、删了的，各一段。 */
export function changeMarks(t: T, changes: VersionChanges): ChangeMark[] {
  const changed = [
    changes.changed === undefined ? null : names(t, changes.changed),
    changes.edges === undefined ? null : t('ver.edges').replace('{n}', String(changes.edges)),
    changes.settings === true ? t('ver.settings') : null,
    changes.layout === true ? t('ver.layout') : null,
  ].filter((part) => part !== null)
  return [
    ...(changes.added === undefined
      ? []
      : [{ kind: 'added' as const, text: names(t, changes.added) }]),
    ...(changed.length === 0
      ? []
      : [{ kind: 'changed' as const, text: changed.join(t('ver.nameJoin')) }]),
    ...(changes.removed === undefined
      ? []
      : [{ kind: 'removed' as const, text: names(t, changes.removed) }]),
  ]
}

/** 只写数目的摘要（存版本的输入框里）：「加 1、改 2 张卡片，改 1 条连线」。 */
export function changeCounts(t: T, changes: VersionChanges): string {
  const cards = (['added', 'changed', 'removed'] as const).flatMap((kind) => {
    const hit = changes[kind]
    return hit === undefined ? [] : [t(`ver.count.${kind}`).replace('{n}', String(hit.total))]
  })
  return [
    cards.length === 0
      ? null
      : t('ver.count.cards').replace('{list}', cards.join(t('ver.nameJoin'))),
    changes.edges === undefined ? null : t('ver.count.edges').replace('{n}', String(changes.edges)),
    changes.settings === true ? t('ver.count.settings') : null,
    changes.layout === true ? t('ver.count.layout') : null,
  ]
    .filter((part) => part !== null)
    .join(t('ver.count.join'))
}
