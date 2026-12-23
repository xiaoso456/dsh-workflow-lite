/**
 * dsh-workflow-lite — 来源页标题栏以下的部分：说明、搜索、来源里的工作流。
 *
 * 自己做的来源（给了 `onEdit`）就地能改，改一处存一处：说明点了改，搜索框左边多出加工作流的两颗按钮，
 * 清单里的每一条能改、能去掉（在模态框里填，{@link EntryDialog}）。
 * 两种来源是同一套元素，左栏换来换去时只换里面的字和多出来的几样。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceBody
 */

import { useMemo, useRef } from 'react'
import type { SourceView } from '../../../../shared/wire/remote.ts'
import type { SourceEdit } from '../../../app/useMadeSources.ts'
import { useOwnState } from '../../../app/useOwnState.ts'
import { useWorkflowCatalog } from '../../../app/useWorkflowCatalog.ts'
import type { T } from '../../../i18n.ts'
import { matchesWords, searchWords } from '../../../model/search.ts'
import { type DraftEntry, draftEntry, dropEntry, putEntry } from '../../../model/sourceDraft.ts'
import { tagCatalog } from '../../../model/workflowList.ts'
import type { WorkflowLiteRpc } from '../../../rpc.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import { useScrollFade } from '../../kit/scrollFade.ts'
import ui from '../../kit/ui.module.css'
import { useScrollReset } from '../../kit/useScrollReset.ts'
import { HubSearch } from '../HubSearch.tsx'
import hub from '../hub.module.css'
import type { EntryActions } from './EntryButton.tsx'
import { EntryDialog } from './maker/EntryDialog.tsx'
import { MadeAdders } from './maker/MadeAdders.tsx'
import { SourceDescription } from './SourceDescription.tsx'
import { SourceEntries } from './SourceEntries.tsx'
import css from './sourcePane.module.css'

export function SourceBody(props: {
  t: T
  rpc: WorkflowLiteRpc
  source: SourceView
  actions: EntryActions
  /** 改一处并写下，没写成是 `false`（原因已经提示过）；只有自己做的来源给。 */
  onEdit?: ((change: SourceEdit) => Promise<boolean>) | undefined
  onError(text: string): void
}): React.JSX.Element {
  const { t, rpc, source, onEdit } = props
  const owner = source.url
  const [query, setQuery] = useOwnState(owner, '')
  /** 在模态框里填的那一条；`new` 是新加。 */
  const [filling, setFilling] = useOwnState<DraftEntry | 'new' | null>(owner, null)
  /** 刚加的那条（滚过去给人看）。 */
  const [fresh, setFresh] = useOwnState<string | null>(owner, null)
  const catalog = useWorkflowCatalog(rpc)
  const workflows = useMemo(
    () => (catalog?.workflows ?? []).filter((entry) => entry.invalid !== true),
    [catalog],
  )
  // 只要名字：本机几个工作流在用，和这份清单无关。
  const tags = useMemo(() => tagCatalog(workflows).map(({ tag }) => ({ tag })), [workflows])
  const entries = useMemo(() => {
    const words = searchWords(query)
    return source.entries.filter((entry) =>
      matchesWords(words, [entry.name, entry.description, ...entry.tags]),
    )
  }, [source, query])
  const scroll = useRef<HTMLDivElement>(null)
  const scrollFade = useScrollFade(scroll)
  useScrollReset(scroll, owner)

  const put = async (entry: DraftEntry): Promise<boolean> =>
    (await onEdit?.((index) => putEntry(index, entry, new Date()))) === true
  const add = async (entry: DraftEntry): Promise<boolean> => {
    if (!(await put(entry))) return false
    // 正搜着别的时，新加的也要看得见。
    setQuery('')
    setFresh(entry.id)
    return true
  }

  return (
    <>
      <div className={css.tools} data-swap-tier="1">
        <SourceDescription
          t={t}
          owner={owner}
          value={source.description}
          onCommit={onEdit && ((description) => onEdit((index) => ({ ...index, description })))}
        />
        {onEdit !== undefined && (
          <MadeAdders
            t={t}
            rpc={rpc}
            workflows={workflows}
            entries={source.entries}
            onAdd={add}
            onByHand={() => setFilling('new')}
            onError={props.onError}
          />
        )}
        <div className={css.search}>
          <HubSearch
            t={t}
            value={query}
            placeholder={t('src.search')}
            testId="wl-disc-search"
            flush
            onChange={setQuery}
          />
        </div>
      </div>
      <div ref={scrollFade} className={cx(css.entries, ui.scrollFade)} data-swap-tier="2">
        <SourceEntries
          t={t}
          owner={owner}
          entries={entries}
          actions={props.actions}
          editOf={
            onEdit &&
            ((entry) => ({
              onOpen: () => setFilling(draftEntry(entry)),
              onRemove: () => void onEdit((index) => dropEntry(index, entry.id)),
            }))
          }
          fresh={fresh}
          onTag={setQuery}
        />
        {entries.length === 0 &&
          (source.entries.length === 0 && onEdit !== undefined ? (
            <div className={cx(hub.empty, ui.fade)} data-testid="wl-mk-empty">
              <span className={hub.emptyIcon}>
                <Icon name="hub" size={20} />
              </span>
              <p className={hub.emptyTitle}>{t('mk.empty')}</p>
              <p className={hub.emptyText}>{t('mk.emptyDesc')}</p>
            </div>
          ) : (
            <p className={cx(css.none, ui.fade)}>
              {t(source.entries.length === 0 ? 'disc.indexEmpty' : 'src.noMatch')}
            </p>
          ))}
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
