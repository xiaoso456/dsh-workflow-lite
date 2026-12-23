/**
 * dsh-workflow-lite — 一条版本时间线（新的在上）。
 *
 * 工作流的版本（{@link VersionList}）与记忆的版本（{@link MemoryVersionList}）同一个样子（{@link VersionShell}）。
 * 编辑页的「版本」对话框与工作流中心共用。存的、比的都是磁盘上那份
 * （编辑页正开着这张时先把改动写下去，见 {@link useVersions}）。
 * 现在的内容还没存成版本时，线顶上多一行「没存的改动」：在那里写说明、存为版本；
 * 和某个版本一样时没有这一行，那一版的点是实心的，标着「当前」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionList
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { MemoryVersionEntry } from '../../../shared/memoryLib.ts'
import type { VersionEntry } from '../../../shared/types.ts'
import type { Desktop } from '../../app/desktop.ts'
import type { MemoryStore } from '../../app/memories.ts'
import type { ReadSignal } from '../../app/readCache.ts'
import { useGrowingRows } from '../../app/useGrowingRows.ts'
import { useMemoryVersions } from '../../app/useMemoryVersions.ts'
import { useOwnState } from '../../app/useOwnState.ts'
import { useSlotKeys } from '../../app/useSlotKeys.ts'
import { useVersionDiff } from '../../app/useVersionDiff.ts'
import { useVersions, type VersionNotice, type Versions } from '../../app/useVersions.ts'
import type { T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import { changeCounts, type TimelineWhen, timelineWhens } from '../../model/versionTimeline.ts'
import type { WorkflowLiteRpc } from '../../rpc.ts'
import frame from '../chrome/frame.module.css'
import { FolderDialog } from '../files/FolderDialog.tsx'
import { Callout } from '../kit/Callout.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { useApproach } from '../kit/useApproach.ts'
import { ExitSeat, Presence } from '../motion/exits.tsx'
import { useResizeFlip } from '../motion/flip.ts'
import { Checkbox } from '../motion/marks.tsx'
import { VersionDiff } from './VersionDiff.tsx'
import { type RowEntry, VersionRow } from './VersionRow.tsx'
import { lineEnds, TimelineList, TimelineNow, TimelineRest } from './VersionTimeline.tsx'
import v from './versions.module.css'

/** 工作流的版本。`memories` 给了（这张引用的记忆条数）就在存的那一栏挂「连同记忆一起存」。 */
export function VersionList(props: {
  t: T
  rpc: WorkflowLiteRpc
  name: string
  /** 改名前后不变的身份：给了，改名时列表留着、不闪加载。 */
  subject?: string
  /** 工作流的信号（修改时间、版本数）：给了，读过的那份先拿来显示（见 `primeVersions`）。 */
  signal?: string
  before?: () => Promise<boolean>
  onRestored?: () => void
  onChanged?: () => void
  /** 这张引用了几条（库里有的）记忆；0 或不给就不挂勾选。 */
  memories?: number
  onMemoriesSaved?: () => void
  /** 别处改了这张的版本（比如从来源更新）：加一就在原地重读，不重新挂上。 */
  reload?: number
}): React.JSX.Element {
  const { t } = props
  const versions = useVersions(props)
  const loaded = useRef(props.reload)
  const refreshVersions = versions.refresh
  useEffect(() => {
    if (props.reload === loaded.current) return
    loaded.current = props.reload
    void refreshVersions()
  }, [props.reload, refreshVersions])
  const [withMemories, setWithMemories] = useState(true)
  const count = props.memories ?? 0
  return (
    <VersionShell
      t={t}
      list={versions.list}
      busy={versions.busy}
      notice={versions.notice}
      onSave={(note) => versions.save(note, count > 0 && withMemories)}
      hint={versions.unsaved && changeCounts(t, versions.unsaved)}
      // 「连同记忆」勾着时，工作流本身没变也能存（记忆可能变了）：主机那边同样的工作流照样记一版。
      saveAnyway={count > 0 && withMemories}
      extra={
        count > 0 && (
          <label className={v.withMem} data-wl-tip={t('ver.withMemTip')}>
            <Checkbox
              checked={withMemories}
              data-testid="wl-ver-with-memories"
              onChange={(event) => setWithMemories(event.currentTarget.checked)}
            />
            <Icon name="memory" size={13} />
            {t('ver.withMem').replace('{n}', String(count))}
          </label>
        )
      }
      subject={props.subject ?? props.name}
      row={(row) => <WorkflowVersionRow key={row.key} t={t} row={row} versions={versions} />}
    />
  )
}

/** 工作流的一版：点开看切到它会变什么。 */
function WorkflowVersionRow(props: {
  t: T
  row: ShellRow<VersionEntry>
  versions: Versions
}): React.JSX.Element {
  const { t, versions } = props
  const { id, entry, when, line, currentN } = props.row
  const [open, setOpen] = useOwnState(id, false)
  const approach = useApproach()
  const diff = useVersionDiff(entry, versions, open || approach.near)
  return (
    <VersionRow
      t={t}
      id={id}
      entry={entry}
      when={when}
      line={line}
      versions={versions}
      currentN={currentN}
      meta={t('ver.stepsShort').replace('{n}', String(entry.nodeCount))}
      detail={{
        open,
        ready: diff !== undefined || entry.invalid === true,
        content: <VersionDiff t={t} entry={entry} diff={diff} />,
        onToggle: () => setOpen(!open),
        approach: approach.handlers,
      }}
    />
  )
}

/** 一条记忆的版本：点一行看那一版的文件。 */
export function MemoryVersionList(props: {
  t: T
  rpc: WorkflowLiteRpc
  store: MemoryStore
  id: string
  /** 这条记忆的信号（修改时间、版本数）：给了，读过的那份先拿来显示。 */
  signal?: ReadSignal
  desktop: Desktop | undefined
}): React.JSX.Element {
  const { t, store } = props
  const versions = useMemoryVersions({ ...props, onChanged: () => void store.refresh() })
  const [viewing, setViewing] = useState<MemoryVersionEntry | null>(null)
  return (
    <>
      <VersionShell
        t={t}
        testId="wl-memver"
        className={v.memory}
        list={versions.list}
        busy={versions.busy}
        notice={versions.notice}
        onSave={versions.save}
        empty={t('ver.memEmptyText')}
        subject={props.id}
        row={({ key, id, entry, when, line, currentN }) => (
          <VersionRow
            key={key}
            t={t}
            id={id}
            entry={entry}
            when={when}
            line={line}
            versions={versions}
            currentN={currentN}
            meta={`${t('mem.files').replace('{n}', String(entry.files))} · ${formatBytes(entry.bytes)}`}
            onView={() => setViewing(entry)}
            restoreNote={t('ver.memRestoreNote')}
            testPrefix="wl-memver"
          />
        )}
      />
      {viewing !== null && (
        <FolderDialog
          t={t}
          source={store.source(props.id, viewing.n)}
          item={{ kind: 'folder', value: `${props.id} · v${viewing.n}` }}
          desktop={props.desktop}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  )
}

/** 交给调用方画的一行。 */
interface ShellRow<E> {
  /** React 的键：换了一张工作流时行按位置沿用。 */
  key: string
  /** 哪张工作流（记忆）的哪一版。 */
  id: string
  entry: E
  when: TimelineWhen
  /** 竖线的上半截、下半截。 */
  line: ReturnType<typeof lineEnds>
  currentN: number | null
}

/**
 * 一条版本时间线的样子：顶上没存的改动、版本行、空白提示、结果。
 *
 * 换了一张工作流（一条记忆）时整条不重挂：竖线、圆点原地不动，每一行里的字滚着换，多出来的行从末尾拉出来、少掉的推回去。
 * 新的那份还没读到时先留着上一份的样子（点不了），读到了再换，中间不空一下。
 */
function VersionShell<E extends RowEntry>(props: {
  t: T
  /** 测试钩子前缀（缺省 `wl-ver`）。 */
  testId?: string
  className?: string | undefined
  /** 列的是谁（工作流、记忆的身份，改名前后不变）。 */
  subject: string
  /** 还没读到是 `null`。 */
  list: E[] | null
  busy: boolean
  notice: VersionNotice | null
  onSave(note: string): Promise<boolean>
  /** 没存的改动有哪些（一句，写在说明的输入框里）。 */
  hint?: string | undefined
  /** 和某一版一样也让存（工作流连同记忆一起存时）。 */
  saveAnyway?: boolean
  /** 存的按钮左边挂的东西；有它的话，现在的内容存过了也留着存的那一行。 */
  extra?: React.ReactNode
  /** 空的时候下面那句（缺省说工作流的）。 */
  empty?: string
  row(row: ShellRow<E>): React.ReactNode
}): React.JSX.Element {
  const { t, notice } = props
  const waiting = props.list === null
  const last = useRef<{ subject: string; list: E[] } | null>(null)
  if (props.list !== null) last.current = { subject: props.subject, list: props.list }
  const { subject, list } = last.current ?? { subject: props.subject, list: null }
  const id = props.testId ?? 'wl-ver'
  const [note, setNote] = useOwnState(props.subject, '')
  const current = list?.find((entry) => entry.current) ?? null
  const blocked = props.busy || (current !== null && props.saveAnyway !== true)
  const whens = useMemo(() => timelineWhens(list ?? []), [list])
  // 某一行展开、收起：下面的行滑到新位置；多一版、少一版：从上一行背后拉出来、推回去。
  const listRef = useResizeFlip({ bySlot: true, unroll: true })
  const now = current === null || props.extra ? { unsaved: current === null } : null
  const rowKey = useSlotKeys(subject, list?.map((entry) => String(entry.n)) ?? [])
  // 版本很多时只挂看得见的，滚到哪接到哪。
  const { shown, rest } = useGrowingRows(list === null ? '' : subject, list?.length ?? 0)
  const scrollFade = useScrollFade()
  const hint =
    props.hint === undefined
      ? t('ver.notePlaceholder')
      : t('ver.noteHint').replace('{changes}', props.hint)

  const save = (): void => {
    if (blocked) return
    void props.onSave(note).then((ok) => {
      if (ok) setNote('')
    })
  }

  return (
    <div className={cx(v.root, props.className)} data-testid={id === 'wl-ver' ? 'wl-versions' : id}>
      <Presence show={notice?.tone === 'error'}>
        {notice?.tone === 'error' && (
          <Callout tone="error" testId={`${id}-notice`}>
            {notice.text}
          </Callout>
        )}
      </Presence>
      {list !== null && (
        <div ref={scrollFade} className={cx(v.scroll, ui.scrollFade)} inert={waiting}>
          <TimelineList ref={listRef}>
            {now !== null && (
              <TimelineNow
                key="now"
                label={t(now.unsaved ? 'ver.unsaved' : 'ver.now')}
                unsaved={now.unsaved}
                last={list.length === 0}
                labelTestId={`${id}-state`}
              >
                <div className={v.saveBar}>
                  <input
                    className={cx(ui.input, v.saveInput)}
                    value={note}
                    maxLength={500}
                    placeholder={hint}
                    aria-label={t('ver.notePlaceholder')}
                    data-testid={`${id}-note`}
                    onChange={(event) => setNote(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) save()
                    }}
                  />
                  {props.extra}
                  <button
                    type="button"
                    className={cx(ui.btn, ui.small, ui.primary, v.save)}
                    disabled={blocked}
                    data-testid={`${id}-save`}
                    onClick={save}
                  >
                    <Icon name="bookmark" size={14} />
                    {t('ver.save')}
                  </button>
                </div>
              </TimelineNow>
            )}
            {list.slice(0, shown).map((entry, index) =>
              props.row({
                key: rowKey(String(entry.n)),
                id: `${subject}\n${entry.n}`,
                entry,
                when: whens[index] as TimelineWhen,
                line: lineEnds(index, list.length, now),
                currentN: current?.n ?? null,
              }),
            )}
          </TimelineList>
          {shown < list.length && <TimelineRest ref={rest} rows={list.length - shown} />}
          {list.length === 0 && (
            <div className={cx(v.empty, ui.fade)}>
              <span className={v.emptyIcon}>
                <Icon name="history" size={20} />
              </span>
              <p className={v.emptyTitle}>{t('ver.empty')}</p>
              <p className={v.emptyText}>{props.empty ?? t('ver.emptyText')}</p>
            </div>
          )}
        </div>
      )}
      {notice?.tone === 'ok' && (
        <ExitSeat className={frame.toastSeat} exit="down" key={notice.seq}>
          <div className={cx(frame.toast, ui.rise)} role="status" data-testid={`${id}-notice`}>
            <Icon name="check" size={14} />
            <span>{notice.text}</span>
          </div>
        </ExitSeat>
      )}
    </div>
  )
}
