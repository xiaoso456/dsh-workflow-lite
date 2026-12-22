/**
 * dsh-workflow-lite — 「发现」页右栏看一个来源。
 *
 * - 标题：来源名、地址（经镜像读的带签）、读于何时；「检查」重新读，「移除来源」浮出确认卡；
 * - 读不到时一条提醒（GitHub 的地址没连通再跟一条镜像建议），下面照样列上次读到的；
 * - 来源里的工作流能搜，每条「导入」（取包后原地出导入预览，记住来源默认勾着）、「查看更新」、「已导入」；
 *   预览时标题右边换成「返回来源」，回到这张清单（和底部「取消」一样，暂存删掉）。
 *
 * 外面按来源换一个新的（`key`），换来源、离开时取着的、预览着的暂存都删掉（{@link useImportSession}）。
 * 顶上那句结果（加好了来源、导入完、更新完）由外面管，这一栏导入完交出去。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourcePane
 */

import { useMemo, useState } from 'react'
import type { SourceEntryView, SourceView } from '../../../../shared/wire/remote.ts'
import type { ImportPlace } from '../../../app/importApply.ts'
import { type ReadFailure, readFailure } from '../../../app/readFailure.ts'
import { type Inspected, useImportSession } from '../../../app/useImportSession.ts'
import type { T } from '../../../i18n.ts'
import { canSuggestMirror } from '../../../model/mirror.ts'
import { matchesWords, searchWords } from '../../../model/search.ts'
import { sourceTitle } from '../../../model/sources.ts'
import { shortTime } from '../../../model/time.ts'
import type { WorkflowLiteRpc } from '../../../rpc.ts'
import { Callout } from '../../kit/Callout.tsx'
import { useConfirm } from '../../kit/Confirm.tsx'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import { useScrollFade } from '../../kit/scrollFade.ts'
import ui from '../../kit/ui.module.css'
import { HubSearch } from '../HubSearch.tsx'
import hub from '../hub.module.css'
import { ImportPreview } from '../import/ImportPreview.tsx'
import pack from '../pack.module.css'
import { MirrorHint } from '../remote/MirrorHint.tsx'
import { MirrorTag } from '../remote/MirrorTag.tsx'
import { ReadFailureNotice } from '../remote/ReadFailureNotice.tsx'
import { SourceEntries } from './SourceEntries.tsx'
import { SourceMark } from './SourceMark.tsx'
import css from './sourcePane.module.css'

export function SourcePane(props: {
  t: T
  rpc: WorkflowLiteRpc
  source: SourceView
  place: ImportPlace
  /** 正在读的来源：`'*'` = 全部。 */
  refreshing: string | null
  onRefresh(): Promise<void>
  onRemove(): void
  /** 顶上那句结果；`null` = 收掉。 */
  notice: string | null
  onNotice(text: string | null): void
  /** 导入完了：一句结果；`reload` = 编辑页正开着它，要按磁盘重新加载。 */
  onImported(text: string, reload: boolean): void
  /** 到「工作流」页选中这一张。 */
  onShow(workflow: string): void
  /** 打开更新对话框。 */
  onUpdate(workflow: string): void
}): React.JSX.Element {
  const { t, rpc, source } = props
  const session = useImportSession({ t, rpc, ...props.place })
  const [query, setQuery] = useState('')
  /** 正在取的那条。 */
  const [entryBusy, setEntryBusy] = useState<string | null>(null)
  /** 取到了、正预览着的包。 */
  const [importing, setImporting] = useState<Inspected | null>(null)
  const [applying, setApplying] = useState(false)
  const [failure, setFailure] = useState<ReadFailure | null>(null)
  const removeConfirm = useConfirm<HTMLButtonElement>()
  const scrollFade = useScrollFade()
  const name = sourceTitle(source, t('disc.unnamed'))

  const entries = useMemo(() => {
    const words = searchWords(query)
    return source.entries.filter((entry) =>
      matchesWords(words, [entry.name, entry.description, ...entry.tags]),
    )
  }, [source, query])

  const startImport = async (entry: SourceEntryView): Promise<void> => {
    const ticket = session.begin()
    setEntryBusy(entry.id)
    setFailure(null)
    props.onNotice(null)
    try {
      const staged = await rpc.call('remote/entry', { url: source.url, entry: entry.id })
      const inspected = await session.inspect(ticket, staged.token)
      if (inspected === null) return
      setImporting(inspected)
      setEntryBusy(null)
    } catch (caught) {
      if (!ticket.live()) return
      session.stop()
      setEntryBusy(null)
      setFailure(readFailure(caught, () => startImport(entry)))
    }
  }
  /** 取到一半点了「取消」：晚到的暂存让主机删掉。 */
  const cancelImport = (): void => {
    session.stop()
    setEntryBusy(null)
  }
  const leaveImport = (): void => {
    session.stop()
    setImporting(null)
  }

  return (
    <div className={cx(hub.wfDetail, hub.paneIn, hub.pinned)}>
      <header className={hub.wfHead}>
        <SourceMark source={source} size={17} className={hub.wfMark} />
        <div className={hub.wfHeadText}>
          <p className={hub.wfTitle} data-testid="wl-disc-title">
            {name}
          </p>
          <p className={cx(hub.wfSub, css.sub)}>
            <span
              className={css.url}
              data-wl-tip={source.url}
              data-wl-tip-overflow
              data-wl-tip-hold
            >
              {source.url}
            </span>
            <MirrorTag t={t} mirror={source.mirror} testId="wl-disc-mirror-tag" />
            {source.okAt !== undefined && (
              <span>{t('disc.checked').replace('{time}', shortTime(source.okAt))}</span>
            )}
          </p>
        </div>
        <div className={hub.headActions}>
          {importing !== null ? (
            <button
              type="button"
              className={cx(ui.btn, ui.small)}
              disabled={applying}
              data-testid="wl-disc-import-back"
              onClick={leaveImport}
            >
              <Icon name="chevronLeft" size={14} />
              {t('disc.backToSource')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className={cx(ui.btn, ui.small)}
                disabled={props.refreshing !== null}
                data-wl-tip={t('disc.checkTip')}
                data-testid="wl-disc-check"
                onClick={() => void props.onRefresh()}
              >
                {props.refreshing === '*' || props.refreshing === source.url ? (
                  <span className={hub.spinner} />
                ) : (
                  <Icon name="reload" size={13} />
                )}
                {t('disc.check')}
              </button>
              <button
                ref={removeConfirm.anchorRef}
                type="button"
                className={cx(ui.btn, ui.icon, ui.small, ui.dangerQuiet)}
                aria-label={t('disc.remove')}
                aria-expanded={removeConfirm.open}
                data-wl-tip={removeConfirm.open ? undefined : t('disc.remove')}
                data-testid="wl-disc-remove"
                onClick={removeConfirm.toggle}
              >
                <Icon name="trash" size={14} />
              </button>
              {removeConfirm.render({
                t,
                title: t('disc.removeTitle').replace('{name}', name),
                desc: t('disc.removeDesc'),
                confirmText: t('disc.remove'),
                testId: 'wl-disc-remove-confirm',
                onConfirm: () => {
                  leaveImport()
                  props.onRemove()
                },
              })}
            </>
          )}
        </div>
      </header>
      {source.error !== undefined && (
        <Callout tone="warn" testId="wl-disc-broken">
          {source.okAt === undefined
            ? t('disc.neverRead').replace('{reason}', source.error)
            : t('disc.brokenDesc')
                .replace('{time}', shortTime(source.okAt))
                .replace('{reason}', source.error)}
        </Callout>
      )}
      {source.unreachable === true && canSuggestMirror(source.url) && (
        <MirrorHint
          t={t}
          rpc={rpc}
          url={source.url}
          testId="wl-disc-broken-mirror"
          onRetry={props.onRefresh}
        />
      )}
      {failure !== null && (
        <ReadFailureNotice
          t={t}
          rpc={rpc}
          failure={failure}
          testId="wl-disc-error"
          onClose={() => setFailure(null)}
        />
      )}
      {props.notice !== null && (
        <Callout
          tone="ok"
          testId="wl-disc-notice"
          closeLabel={t('common.close')}
          onClose={() => props.onNotice(null)}
        >
          {props.notice}
        </Callout>
      )}
      {importing === null ? (
        <>
          {(source.description !== '' || source.entries.length > 0) && (
            <div className={css.tools}>
              <p className={css.desc} data-wl-tip={source.description} data-wl-tip-overflow>
                {source.description}
              </p>
              {source.entries.length > 0 && (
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
              )}
            </div>
          )}
          <div ref={scrollFade} className={cx(css.entries, ui.scrollFade)}>
            <SourceEntries
              t={t}
              entries={entries}
              busy={entryBusy}
              empty={source.entries.length === 0 ? t('disc.indexEmpty') : t('src.noMatch')}
              onImport={(entry) => void startImport(entry)}
              onCancel={cancelImport}
              onUpdate={props.onUpdate}
              onShow={props.onShow}
              onTag={setQuery}
            />
          </div>
        </>
      ) : applying ? (
        <div className={css.applying}>
          <span className={hub.spinner} />
          {t('pack.importing')}
        </div>
      ) : (
        <div className={cx(pack.page, css.preview)} data-testid="wl-disc-import">
          <ImportPreview
            key={importing.preview.token}
            t={t}
            preview={importing.preview}
            taken={importing.taken}
            onCancel={leaveImport}
            onSaveCurrent={() => session.saveCurrent(importing.preview)}
            onApply={async (choice) => {
              setFailure(null)
              setApplying(true)
              try {
                const done = await session.apply(importing.preview, choice)
                setImporting(null)
                props.onImported(done.text, done.reload)
              } catch (caught) {
                setFailure(readFailure(caught))
              } finally {
                setApplying(false)
              }
            }}
          />
        </div>
      )}
    </div>
  )
}
