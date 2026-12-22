/**
 * dsh-workflow-lite — 「发现」页右栏看一个来源。
 *
 * - 标题：来源名、地址（经镜像读的带签）、读于何时；「检查」重新读，「移除来源」浮出确认卡；
 *   自己做的来源就地能改：标题改名，下面的说明和清单见 {@link MadeBody}，每处改动当场存下；
 *   地址写它的 `wflite.json` 在哪，「检查」换成「预览」「打开文件夹」；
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
import type { HostAccess } from '../../../app/host.ts'
import type { ImportPlace } from '../../../app/importApply.ts'
import { type ReadFailure, readFailure } from '../../../app/readFailure.ts'
import { useHasDesktop } from '../../../app/useHasDesktop.ts'
import { type Inspected, useImportSession } from '../../../app/useImportSession.ts'
import type { SourceEdit } from '../../../app/useMadeSources.ts'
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
import hub from '../hub.module.css'
import { ImportPreview } from '../import/ImportPreview.tsx'
import pack from '../pack.module.css'
import { MirrorHint } from '../remote/MirrorHint.tsx'
import { MirrorTag } from '../remote/MirrorTag.tsx'
import { ReadFailureNotice } from '../remote/ReadFailureNotice.tsx'
import { TitleEdit } from '../TitleEdit.tsx'
import type { EntryActions } from './EntryButton.tsx'
import { MadeBody } from './maker/MadeBody.tsx'
import { MadePreview } from './maker/MadePreview.tsx'
import { SourceEntries } from './SourceEntries.tsx'
import { SourceMark } from './SourceMark.tsx'
import { SourceSearch } from './SourceSearch.tsx'
import css from './sourcePane.module.css'

export function SourcePane(props: {
  t: T
  rpc: WorkflowLiteRpc
  host: HostAccess
  source: SourceView
  place: ImportPlace
  /** 正在读的来源：`'*'` = 全部。 */
  refreshing: string | null
  onRefresh(): Promise<void>
  /** 改一处并写下（只有自己做的能改）；没写成是 `false`（原因已经提示过）。 */
  onEdit(change: SourceEdit): Promise<boolean>
  /** 刚新建的：标题直接在改名。 */
  naming: boolean
  onRemove(): void
  /** 出错的一句提示（浮在底下）。 */
  onError(text: string): void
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
  const name = sourceTitle(source, t('disc.unnamed'))
  const { file } = source
  const made = file !== undefined
  const { desktop } = props.host
  const hasDesktop = useHasDesktop(desktop)
  const scrollFade = useScrollFade()
  const reveal = (path: string): void => {
    void desktop?.open(path, { reveal: true }).then((opened) => {
      if (!opened) props.onError(t('file.openFailed'))
    })
  }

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

  const actions: EntryActions = {
    busy: entryBusy,
    onImport: (entry) => void startImport(entry),
    onCancel: cancelImport,
    onUpdate: props.onUpdate,
    onShow: props.onShow,
  }

  return (
    <div className={cx(hub.wfDetail, hub.paneIn, hub.pinned)}>
      <header className={hub.wfHead}>
        <SourceMark source={source} size={17} className={hub.wfMark} />
        <div className={hub.wfHeadText}>
          {made ? (
            <TitleEdit
              t={t}
              value={source.name}
              display={name}
              maxLength={200}
              label={t('mk.rename')}
              testId="wl-disc-title"
              startEditing={props.naming}
              // 清空了等于不改：来源总有名字。
              onCommit={async (next) =>
                next === '' || props.onEdit((index) => ({ ...index, name: next }))
              }
            />
          ) : (
            <p className={hub.wfTitle} data-testid="wl-disc-title">
              {name}
            </p>
          )}
          <p className={cx(hub.wfSub, css.sub)}>
            <span
              className={css.url}
              data-wl-tip={file ?? source.url}
              data-wl-tip-overflow
              data-wl-tip-hold
            >
              {file ?? source.url}
            </span>
            <MirrorTag t={t} mirror={source.mirror} testId="wl-disc-mirror-tag" />
            {file === undefined && source.okAt !== undefined && (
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
              {made && <MadePreview t={t} source={source} />}
              {file !== undefined && hasDesktop && (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small)}
                  data-wl-tip={t('mk.openFolderTip')}
                  data-testid="wl-disc-folder"
                  onClick={() => reveal(file)}
                >
                  <Icon name="folderOpen" size={14} />
                  {t('mk.openFolder')}
                </button>
              )}
              {/* 自己做的来源就在本机，读不出来（手改坏了）时才用得着重新读。 */}
              {(file === undefined || source.error !== undefined) && (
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
              )}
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
                desc: t(file === undefined ? 'disc.removeDesc' : 'disc.removeMadeDesc'),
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
      {importing === null && made ? (
        <MadeBody
          t={t}
          rpc={rpc}
          source={source}
          entries={entries}
          query={query}
          onQuery={setQuery}
          actions={actions}
          onEdit={props.onEdit}
          onError={props.onError}
        />
      ) : importing === null ? (
        <>
          {(source.description !== '' || source.entries.length > 0) && (
            <div className={css.tools}>
              <p className={css.desc} data-wl-tip={source.description} data-wl-tip-overflow>
                {source.description}
              </p>
              {source.entries.length > 0 && (
                <SourceSearch t={t} value={query} onChange={setQuery} />
              )}
            </div>
          )}
          <div ref={scrollFade} className={cx(css.entries, ui.scrollFade)}>
            <SourceEntries
              t={t}
              entries={entries}
              empty={source.entries.length === 0 ? t('disc.indexEmpty') : t('src.noMatch')}
              onTag={setQuery}
              {...actions}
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
