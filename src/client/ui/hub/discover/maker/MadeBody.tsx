/**
 * dsh-workflow-lite — 自己做的来源，标题栏以下的部分：说明、搜索、加工作流的两颗按钮、清单，都就地能改，
 * 改一处存一处（`onEdit`）。
 *
 * 「从本机选」只是按本机的工作流快速填一条，包照旧在「工作流」页导出；「手动填」、点清单里的一条都在模态框里填
 * （{@link EntryDialog}）。清单照文件里的先后，不分组。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MadeBody
 */

import { useMemo, useState } from 'react'
import type { SourceEntryView, SourceView } from '../../../../../shared/wire/remote.ts'
import type { SourceEdit } from '../../../../app/useMadeSources.ts'
import { useWorkflowCatalog } from '../../../../app/useWorkflowCatalog.ts'
import type { T } from '../../../../i18n.ts'
import { type DraftEntry, draftEntry, dropEntry, putEntry } from '../../../../model/sourceDraft.ts'
import { tagCatalog } from '../../../../model/workflowList.ts'
import type { WorkflowLiteRpc } from '../../../../rpc.ts'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import { useScrollFade } from '../../../kit/scrollFade.ts'
import ui from '../../../kit/ui.module.css'
import { useResizeFlip } from '../../../motion/flip.ts'
import hub from '../../hub.module.css'
import type { EntryActions } from '../EntryButton.tsx'
import { SourceSearch } from '../SourceSearch.tsx'
import row from '../sourceEntries.module.css'
import pane from '../sourcePane.module.css'
import { DescriptionEdit } from './DescriptionEdit.tsx'
import { EntryDialog } from './EntryDialog.tsx'
import { LocalPicker } from './LocalPicker.tsx'
import { MadeEntry } from './MadeEntry.tsx'
import css from './made.module.css'

export function MadeBody(props: {
  t: T
  rpc: WorkflowLiteRpc
  source: SourceView
  /** 搜到的几条。 */
  entries: readonly SourceEntryView[]
  query: string
  onQuery(query: string): void
  actions: EntryActions
  /** 改一处并写下；没写成是 `false`（原因已经提示过）。 */
  onEdit(change: SourceEdit): Promise<boolean>
  onError(text: string): void
}): React.JSX.Element {
  const { t, rpc, source, entries, onEdit } = props
  /** 在模态框里填的那一条；`new` 是新加。 */
  const [filling, setFilling] = useState<DraftEntry | 'new' | null>(null)
  /** 刚加的那条（滚过去给人看）。 */
  const [fresh, setFresh] = useState<string | null>(null)
  const catalog = useWorkflowCatalog(rpc)
  const listRef = useResizeFlip({ exit: true, enter: true })
  const scrollFade = useScrollFade()
  const workflows = useMemo(
    () => (catalog?.workflows ?? []).filter((entry) => entry.invalid !== true),
    [catalog],
  )
  // 只要名字：本机几个工作流在用，和这份清单无关。
  const tags = useMemo(() => tagCatalog(workflows).map(({ tag }) => ({ tag })), [workflows])

  const put = (entry: DraftEntry): Promise<boolean> =>
    onEdit((index) => putEntry(index, entry, new Date()))
  const add = async (entry: DraftEntry): Promise<boolean> => {
    if (!(await put(entry))) return false
    // 正搜着别的时，新加的也要看得见。
    props.onQuery('')
    setFresh(entry.id)
    return true
  }

  return (
    <>
      <div className={pane.tools}>
        <DescriptionEdit
          t={t}
          value={source.description}
          onCommit={(description) => onEdit((index) => ({ ...index, description }))}
        />
        {source.entries.length > 0 && (
          <SourceSearch t={t} value={props.query} onChange={props.onQuery} />
        )}
        <div className={css.adders}>
          <LocalPicker
            t={t}
            rpc={rpc}
            workflows={workflows}
            entries={source.entries}
            className={cx(ui.btn, ui.small, ui.soft)}
            onAdd={add}
            onError={props.onError}
          />
          <button
            type="button"
            className={cx(ui.btn, ui.small, ui.soft)}
            data-testid="wl-mk-by-hand"
            onClick={() => setFilling('new')}
          >
            <Icon name="plus" size={14} />
            {t('mk.byHand')}
          </button>
        </div>
      </div>
      <div ref={scrollFade} className={cx(pane.entries, ui.scrollFade)}>
        <div ref={listRef} className={css.list}>
          {entries.map((entry) => (
            <MadeEntry
              key={entry.id}
              t={t}
              entry={entry}
              actions={props.actions}
              fresh={fresh === entry.id}
              onOpen={() => setFilling(draftEntry(entry))}
              onRemove={() => void onEdit((index) => dropEntry(index, entry.id))}
            />
          ))}
        </div>
        {source.entries.length === 0 ? (
          <div className={hub.empty} data-testid="wl-mk-empty">
            <span className={hub.emptyIcon}>
              <Icon name="hub" size={20} />
            </span>
            <p className={hub.emptyTitle}>{t('mk.empty')}</p>
            <p className={hub.emptyText}>{t('mk.emptyDesc')}</p>
          </div>
        ) : (
          entries.length === 0 && <p className={row.empty}>{t('src.noMatch')}</p>
        )}
      </div>
      {filling !== null && (
        <EntryDialog
          t={t}
          initial={filling === 'new' ? null : filling}
          catalog={tags}
          colors={catalog?.tagColors ?? {}}
          onSave={filling === 'new' ? add : put}
          onClose={() => setFilling(null)}
        />
      )}
    </>
  )
}
