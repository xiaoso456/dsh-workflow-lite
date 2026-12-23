/**
 * dsh-workflow-lite — 来源里的工作流：一条一行（{@link SourceEntry}）。
 *
 * - 加来的来源按对本机是什么状态分组（有更新、没导入、已导入），只有一组时不出标题；自己做的（给了 `editOf`）
 *   照文件里的先后、不分组；
 * - 换了来源（`owner`）整列不重挂：行按位置沿用，字原地换，多出来、少掉的行在末尾淡入淡出（{@link useSlotKeys}）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceEntries
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import { useSlotKeys } from '../../../app/useSlotKeys.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { type EntryStatus, entryGroups } from '../../../model/sources.ts'
import { useResizeFlip } from '../../motion/flip.ts'
import type { EntryActions } from './EntryButton.tsx'
import { type EntryEdit, SourceEntry } from './SourceEntry.tsx'
import css from './sourceEntries.module.css'

const GROUP_LABEL: Record<EntryStatus, LocaleKey> = {
  update: 'src.group.update',
  new: 'src.group.new',
  imported: 'src.imported',
}

export function SourceEntries(props: {
  t: T
  /** 哪个来源的。 */
  owner: string
  entries: readonly SourceEntryView[]
  actions: EntryActions
  /** 自己做的来源：每一条怎么改。 */
  editOf?: ((entry: SourceEntryView) => EntryEdit) | undefined
  /** 刚加的那条。 */
  fresh: string | null
  /** 点了标签：按它搜。 */
  onTag(tag: string): void
}): React.JSX.Element {
  const { t, entries, editOf } = props
  const made = editOf !== undefined
  const groups = made ? [{ status: 'new' as const, entries }] : entryGroups(entries)
  const listRef = useResizeFlip({ exit: true, enter: true, bySlot: true })
  const rowKey = useSlotKeys(
    props.owner,
    groups.flatMap((group) => group.entries.map((entry) => entry.id)),
  )
  // 平铺成一层：行在各组之间挪、换成分组不同的来源，都还是同一个元素。
  const rows = groups.flatMap(({ status, entries: own }) => [
    ...(groups.length > 1
      ? [
          <p key={`group:${status}`} className={css.groupHead} data-status={status}>
            <span className={css.groupDot} />
            {t(GROUP_LABEL[status])}
            <span className={css.groupCount}>{own.length}</span>
          </p>,
        ]
      : []),
    ...own.map((entry) => (
      <SourceEntry
        key={rowKey(entry.id)}
        t={t}
        entry={entry}
        second={entry.description || (made ? entry.url : '')}
        edit={editOf?.(entry)}
        fresh={props.fresh === entry.id}
        onTag={props.onTag}
        {...props.actions}
      />
    )),
  ])
  return (
    <div ref={listRef} className={css.list} data-testid="wl-src-entries">
      {rows}
    </div>
  )
}
