/**
 * dsh-workflow-lite — 源清单里的工作流：一条一行，按对本机是什么状态分组（「发现」页选中加来的来源时列出）。
 *
 * - 分组：有更新、没导入、已导入；只有一组时不出标题；
 * - 一行：样子见 {@link EntryFace}（点标签就按它搜），行尾一个按钮（{@link EntryButton}）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceEntries
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { type EntryStatus, entryGroups } from '../../../model/sources.ts'
import { type EntryActions, EntryButton } from './EntryButton.tsx'
import { EntryFace, EntryVersion } from './EntryFace.tsx'
import css from './sourceEntries.module.css'

const GROUP_LABEL: Record<EntryStatus, LocaleKey> = {
  update: 'src.group.update',
  new: 'src.group.new',
  imported: 'src.imported',
}

interface ListActions extends EntryActions {
  /** 点了标签：按它搜。 */
  onTag(tag: string): void
}

export function SourceEntries(
  props: ListActions & { t: T; entries: readonly SourceEntryView[]; empty: string },
): React.JSX.Element {
  const { t, entries, empty, ...actions } = props
  if (entries.length === 0) return <p className={css.empty}>{empty}</p>
  const groups = entryGroups(entries)
  let index = 0
  return (
    <div className={css.list} data-testid="wl-src-entries">
      {groups.map(({ status, entries: own }) => (
        <section key={status} className={css.group}>
          {groups.length > 1 && (
            <p className={css.groupHead} data-status={status}>
              <span className={css.groupDot} />
              {t(GROUP_LABEL[status])}
              <span className={css.groupCount}>{own.length}</span>
            </p>
          )}
          {own.map((entry) => (
            <Entry key={entry.id} t={t} entry={entry} index={index++} {...actions} />
          ))}
        </section>
      ))}
    </div>
  )
}

function Entry(
  props: ListActions & {
    t: T
    entry: SourceEntryView
    /** 第几条（依次浮出）。 */
    index: number
  },
): React.JSX.Element {
  const { t, entry, index } = props
  return (
    <div
      className={css.entry}
      data-enter
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
      data-testid={`wl-src-entry-${entry.id}`}
    >
      <EntryFace t={t} entry={entry} second={entry.description} onTag={props.onTag} />
      <EntryVersion t={t} entry={entry} />
      <EntryButton {...props} />
    </div>
  )
}
