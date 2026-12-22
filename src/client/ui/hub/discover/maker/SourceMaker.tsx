/**
 * dsh-workflow-lite — 「发现」页右栏「制作自己的来源」：编辑一份源清单 `wflite.json`，存到本机的一个文件夹里。
 *
 * - 只写清单：每条的名称、版本、地址、说明、标签都能自己填；「从本机选」只是按本机的工作流快速填一条，
 *   包照旧在「工作流」页导出，这里不打包、不上传；
 * - 清单一行一条（{@link MakerEntry}），点一行、点「手动填」都在模态框里填（{@link EntryDialog}）；
 * - 底栏左边是存到哪（点一下换文件夹，里面已有清单就读进来接着改）和改了什么、差什么，
 *   右边「预览」看成品、「保存」写下去。
 *
 * 草稿在外面（{@link SourceDraftStore}）：切到别的来源再回来还在。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/SourceMaker
 */

import { useEffect, useId, useMemo, useState } from 'react'
import { SOURCE_FILE, sourceText } from '../../../../../shared/source.ts'
import type { SourceFolderView } from '../../../../../shared/wire/source.ts'
import type { HostAccess } from '../../../../app/host.ts'
import { useHasDesktop } from '../../../../app/useHasDesktop.ts'
import type { SourceDraftStore } from '../../../../app/useSourceDraft.ts'
import { useWorkflowCatalog } from '../../../../app/useWorkflowCatalog.ts'
import type { T } from '../../../../i18n.ts'
import {
  type DraftChanges,
  type DraftEntry,
  draftChanges,
  draftIndex,
  isChanged,
  missingFields,
} from '../../../../model/sourceDraft.ts'
import { tagCatalog } from '../../../../model/workflowList.ts'
import type { WorkflowLiteRpc } from '../../../../rpc.ts'
import { DocViewer } from '../../../files/DocViewer.tsx'
import { Callout } from '../../../kit/Callout.tsx'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import overlay from '../../../kit/overlay.module.css'
import { useScrollFade } from '../../../kit/scrollFade.ts'
import ui from '../../../kit/ui.module.css'
import { Presence } from '../../../motion/exits.tsx'
import { useResizeFlip } from '../../../motion/flip.ts'
import { HostPicker } from '../../../resources/HostPicker.tsx'
import form from '../../form.module.css'
import hub from '../../hub.module.css'
import pack from '../../pack.module.css'
import { EntryHead } from '../ImportEntry.tsx'
import { EntryDialog } from './EntryDialog.tsx'
import { LocalPicker } from './LocalPicker.tsx'
import { MakerEntry } from './MakerEntry.tsx'
import css from './sourceMaker.module.css'

export function SourceMaker(props: {
  t: T
  rpc: WorkflowLiteRpc
  host: HostAccess
  making: SourceDraftStore
  onBack(): void
  onNotice(text: string, tone?: 'info' | 'error'): void
}): React.JSX.Element {
  const { t, rpc, host, making } = props
  const { folder, draft } = making
  const id = useId()
  const [dialog, setDialog] = useState<'preview' | 'folder' | null>(null)
  /** 在模态框里填的那一条；`new` 是新加。 */
  const [filling, setFilling] = useState<DraftEntry | 'new' | null>(null)
  /** 刚在模态框里新加的那条（滚过去给人看）。 */
  const [fresh, setFresh] = useState<string | null>(null)
  const catalog = useWorkflowCatalog(rpc)
  const hasDesktop = useHasDesktop(host.desktop)
  const listRef = useResizeFlip({ exit: true, enter: true })
  const scrollFade = useScrollFade()
  const { start } = making
  useEffect(() => start(), [start])

  const workflows = useMemo(
    () => (catalog?.workflows ?? []).filter((entry) => entry.invalid !== true),
    [catalog],
  )
  // 只要名字：本机几个工作流在用，和这份清单无关。
  const tags = useMemo(() => tagCatalog(workflows).map(({ tag }) => ({ tag })), [workflows])
  const colors = catalog?.tagColors ?? {}

  const file = folder?.index ?? null
  const changes = draftChanges(draft, file)
  const unfinished = draft.entries.filter((entry) => missingFields(entry).length > 0).length
  const lacking =
    draft.name.trim() === ''
      ? t('mk.needName')
      : unfinished > 0
        ? t('mk.unfinished').replace('{n}', String(unfinished))
        : null
  const empty = draft.entries.length === 0
  const ready =
    folder !== null &&
    folder.problem === undefined &&
    lacking === null &&
    !making.saving &&
    (file === null ? !empty : isChanged(changes))
  const problem = making.error ?? folder?.problem ?? null
  const adder = cx(ui.btn, ui.small, empty && ui.soft)
  const written = making.written
  const reveal = (path: string): void => {
    void host.desktop?.open(path, { reveal: true }).then((opened) => {
      if (!opened) props.onNotice(t('file.openFailed'), 'error')
    })
  }

  return (
    <div className={cx(hub.wfDetail, hub.paneIn, pack.page)} data-testid="wl-mk-pane">
      <EntryHead icon="library" color="teal" title={t('mk.title')} sub={t('mk.sub')}>
        <button
          type="button"
          className={cx(ui.btn, ui.small)}
          data-testid="wl-mk-back"
          onClick={props.onBack}
        >
          <Icon name="chevronLeft" size={14} />
          {t('mk.back')}
        </button>
      </EntryHead>
      <Presence show={problem !== null}>
        {problem !== null && (
          <Callout tone="error" testId="wl-mk-problem">
            {problem}
          </Callout>
        )}
      </Presence>
      <Presence show={written !== null}>
        {written !== null && (
          <Callout
            tone="ok"
            testId="wl-mk-written"
            closeLabel={t('common.close')}
            onClose={making.dismiss}
            action={
              hasDesktop
                ? {
                    label: t('mk.openFolder'),
                    testId: 'wl-mk-reveal',
                    onClick: () => reveal(written),
                  }
                : undefined
            }
          >
            {t('mk.written')}
          </Callout>
        )}
      </Presence>
      <Presence show={making.readIn !== null}>
        {making.readIn !== null && (
          <Callout testId="wl-mk-read-in" closeLabel={t('common.close')} onClose={making.dismiss}>
            {t('mk.readIn').replace('{n}', String(making.readIn))}
          </Callout>
        )}
      </Presence>
      <div ref={scrollFade} className={cx(pack.scroll, ui.scrollFade, css.scroll)}>
        <div className={form.field}>
          <label className={form.label} htmlFor={`${id}-name`}>
            {t('mk.name')}
          </label>
          <input
            id={`${id}-name`}
            className={ui.input}
            value={draft.name}
            maxLength={200}
            placeholder={t('mk.namePlaceholder')}
            spellCheck={false}
            data-testid="wl-mk-name"
            onChange={(event) => making.rename(event.currentTarget.value)}
          />
        </div>
        <section>
          <div className={css.listHead}>
            <span className={form.label}>{t('mk.workflows')}</span>
            {!empty && <span className={css.count}>{draft.entries.length}</span>}
            <span className={ui.grow} />
            <LocalPicker
              t={t}
              rpc={rpc}
              workflows={workflows}
              entries={draft.entries}
              className={adder}
              onAdd={making.put}
              onError={(text) => props.onNotice(text, 'error')}
            />
            <button
              type="button"
              className={adder}
              data-testid="wl-mk-by-hand"
              onClick={() => setFilling('new')}
            >
              <Icon name="plus" size={14} />
              {t('mk.byHand')}
            </button>
          </div>
          <div ref={listRef} className={css.list}>
            {draft.entries.map((entry) => (
              <MakerEntry
                key={entry.id}
                t={t}
                entry={entry}
                colors={colors}
                fresh={fresh === entry.id}
                onOpen={() => setFilling(entry)}
                onRemove={() => making.remove(entry.id)}
              />
            ))}
          </div>
          {empty && (
            <div className={hub.empty} data-testid="wl-mk-empty">
              <span className={hub.emptyIcon}>
                <Icon name="hub" size={20} />
              </span>
              <p className={hub.emptyTitle}>{t('mk.empty')}</p>
              <p className={hub.emptyText}>{t('mk.emptyDesc')}</p>
            </div>
          )}
        </section>
      </div>
      <div className={pack.foot}>
        <div className={css.target}>
          <span className={css.targetLabel}>{t('mk.saveTo')}</span>
          <button
            type="button"
            className={css.folder}
            disabled={folder === null}
            data-wl-tip={folder === null ? undefined : `${t('mk.changeFolder')}：${folder.folder}`}
            data-testid="wl-mk-folder"
            onClick={() => setDialog('folder')}
          >
            <span className={css.folderPath}>{folder?.folder ?? '…'}</span>
            <Icon name="pencil" size={12} />
          </button>
          <span
            className={css.status}
            data-tone={lacking === null || empty ? undefined : 'warn'}
            data-testid="wl-mk-status"
          >
            {empty && file === null
              ? ''
              : lacking !== null && !empty
                ? lacking
                : changeText(t, changes)}
          </span>
        </div>
        <button
          type="button"
          className={cx(ui.btn, ui.small)}
          disabled={empty}
          data-testid="wl-mk-preview"
          onClick={() => setDialog('preview')}
        >
          <Icon name="eye" size={14} />
          {t('mk.preview')}
        </button>
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.primary)}
          disabled={!ready}
          data-testid="wl-mk-save"
          onClick={making.save}
        >
          {t('mk.save')}
        </button>
      </div>
      {filling !== null && (
        <EntryDialog
          t={t}
          initial={filling === 'new' ? null : filling}
          catalog={tags}
          colors={colors}
          onSave={(entry) => {
            making.put(entry)
            if (filling === 'new') setFresh(entry.id)
            setFilling(null)
          }}
          onClose={() => setFilling(null)}
        />
      )}
      {dialog === 'preview' && (
        <PreviewDialog
          t={t}
          count={draft.entries.length}
          text={sourceText(draftIndex(draft, file, new Date()))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'folder' && folder !== null && (
        <HostPicker
          t={t}
          host={host}
          mode="folder"
          single
          start={pickFrom(folder)}
          onPick={(paths) => {
            setDialog(null)
            if (paths[0] !== undefined) making.chooseFolder(paths[0])
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

/** 成品：要写下的 `wflite.json` 全文。 */
function PreviewDialog(props: {
  t: T
  count: number
  text: string
  onClose(): void
}): React.JSX.Element {
  const { t, text } = props
  return (
    <DocViewer
      t={t}
      name={SOURCE_FILE}
      badge={
        <span className={overlay.sheetIcon}>
          <Icon name="file" size={16} />
        </span>
      }
      meta={t('src.entries').replace('{n}', String(props.count))}
      body={{ kind: 'text', text, format: 'plain' }}
      copyPath={text}
      copyLabel={t('mk.copy')}
      openPath={null}
      desktop={undefined}
      testId="wl-mk-doc"
      onClose={props.onClose}
    />
  )
}

/** 换文件夹从哪儿开始翻：文件夹还不在就从它的上一级。 */
function pickFrom(folder: SourceFolderView): string {
  return folder.exists ? folder.folder : folder.folder.slice(0, folder.folder.lastIndexOf('/') + 1)
}

/** 相对文件里那份改了什么，一句话。 */
function changeText(t: T, changes: DraftChanges): string {
  if (!isChanged(changes)) return t('mk.allSaved')
  const count = (key: 'mk.added' | 'mk.edited' | 'mk.removed', n: number): string[] =>
    n === 0 ? [] : [t(key).replace('{n}', String(n))]
  return [
    ...count('mk.added', changes.added),
    ...count('mk.edited', changes.edited),
    ...count('mk.removed', changes.removed),
    ...(changes.renamed ? [t('mk.renamed')] : []),
  ].join(t('pack.listJoin'))
}
