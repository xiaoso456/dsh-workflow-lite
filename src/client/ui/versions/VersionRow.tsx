/**
 * dsh-workflow-lite — 版本列表的一行：「v3 · 说明 · 时间 · 步骤数 · 当前」。
 *
 * - 点这一行展开「切到这一版会有哪些变化」（和磁盘上现在的内容比）：箭头转过来、变化一条条浮出，
 *   下面的行滑下去让位（`VersionList` 的 useResizeFlip）；收起时下面的行滑回来；
 * - 「切换 / 编辑说明 / 删除」平时藏着，悬停或键盘移进来时浮在右端（和 `WorkflowRow` 一个做法）；
 * - 切换、删除都要再确认一次，确认卡浮在按钮旁边；编辑说明就在这一行原地换成输入框。
 *   那一版里有开着的触发卡片时，切换的确认卡上问一句：开关恢复成当时的，还是全部关掉。
 *
 * 记忆的版本也用这一行：展开的那块换成「查看这一版的文件」（`onView`），第二行写文件数和大小。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionRow
 */

import { useEffect, useRef, useState } from 'react'
import type { VersionEntry, VersionSwitches } from '../../../shared/types.ts'
import type { VersionActions, VersionDiff, Versions } from '../../app/useVersions.ts'
import type { T } from '../../i18n.ts'
import { shortTime } from '../../model/time.ts'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { EditActions } from '../kit/EditActions.tsx'
import { graphLine } from '../kit/graphLine.tsx'
import { Icon } from '../kit/Icon.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import ui from '../kit/ui.module.css'
import { Presence, useLineExit } from '../motion/exits.tsx'
import v from './versions.module.css'

/** 展开后最多列几处变化，再多只说个数。 */
const MAX_LINES = 12
/** 比了这么久还没比完，才显示「正在比较」。 */
const SLOW_MS = 180

/** 一行版本要的：工作流的版本、记忆的版本都有这几样。 */
export type RowEntry = Pick<
  VersionEntry,
  'n' | 'createdAt' | 'note' | 'autoBefore' | 'current' | 'invalid' | 'switchedOn' | 'upstream'
>

export function VersionRow(props: {
  t: T
  entry: RowEntry
  versions: Pick<VersionActions<unknown>, 'busy' | 'restore' | 'setNote' | 'remove'>
  /** 和现在内容一样的那个版本号（切换的确认卡据此说"切回来不丢"）。 */
  currentN: number | null
  /** 第二行时间后面那句（几个步骤 / 几个文件）。 */
  meta: string
  /** 点这一行展开的那块；不给就看 `onView`。 */
  detail?: React.ReactNode
  /** 点这一行打开这一版看（记忆：看那一版的文件）。 */
  onView?: () => void
  /** 切换确认卡上补的一句。 */
  restoreNote?: string
  /** 测试钩子的前缀（缺省 `wl-ver`）。 */
  testPrefix?: string
}): React.JSX.Element {
  const { t, entry, versions } = props
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const restore = useConfirm<HTMLButtonElement>()
  const remove = useConfirm<HTMLButtonElement>()
  const [switches, setSwitches] = useState<VersionSwitches>('keep')
  const switchedOn = entry.switchedOn ?? 0
  const busy = restore.open || remove.open
  const testId = `${props.testPrefix ?? 'wl-ver'}-${entry.n}`
  const view = props.detail === undefined ? props.onView : undefined

  const note =
    entry.note !== ''
      ? entry.note
      : entry.autoBefore !== undefined
        ? t('ver.autoNote').replace('{n}', String(entry.autoBefore))
        : t('ver.noNote')
  const head = (
    <>
      <span className={v.badge} data-current={entry.current}>
        v{entry.n}
      </span>
      <span className={v.text}>
        {editing ? (
          <NoteInput
            t={t}
            value={entry.note}
            onCommit={async (value) => {
              const ok = value.trim() === entry.note || (await versions.setNote(entry.n, value))
              if (ok) setEditing(false)
              return ok
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <span className={v.note} data-empty={entry.note === ''}>
            {note}
          </span>
        )}
        <span className={v.meta}>
          <span className={v.time}>{shortTime(entry.createdAt)}</span>
          <span>{entry.invalid === true ? t('ver.invalid') : props.meta}</span>
          {/* 从来源导入、更新来的版本：来源那边的第几版。 */}
          {entry.upstream !== undefined && (
            <span className={v.upstream} data-testid={`${testId}-upstream`}>
              {t('ver.upstream').replace('{n}', String(entry.upstream))}
            </span>
          )}
          {entry.current && <span className={v.currentTag}>{t('ver.current')}</span>}
        </span>
      </span>
    </>
  )

  return (
    <div className={v.row} data-opened={open} data-busy={busy} data-testid={testId}>
      {editing ? (
        <div className={v.main}>
          {head}
          {/* 占住展开箭头的位置：进出编辑态时版本号、说明都不动。 */}
          <span className={v.chevron} data-opened={open} aria-hidden="true">
            <Icon name="chevronDown" size={14} />
          </span>
        </div>
      ) : (
        <button
          type="button"
          className={v.main}
          aria-expanded={view === undefined ? open : undefined}
          disabled={view !== undefined && entry.invalid === true}
          data-testid={`${testId}-toggle`}
          onClick={() => (view === undefined ? setOpen((value) => !value) : view())}
        >
          {head}
          <span className={v.chevron} data-view={view !== undefined}>
            <Icon name={view === undefined ? 'chevronDown' : 'eye'} size={14} />
          </span>
        </button>
      )}
      {!editing && (
        <span className={v.actions}>
          <button
            ref={restore.anchorRef}
            type="button"
            className={v.action}
            data-wl-tip={entry.current ? undefined : t('ver.restore')}
            aria-label={t('ver.restore')}
            aria-expanded={restore.open}
            disabled={entry.current || entry.invalid === true || versions.busy}
            data-testid={`${testId}-restore`}
            onClick={restore.toggle}
          >
            <Icon name="restore" size={14} />
          </button>
          <button
            type="button"
            className={v.action}
            data-wl-tip={t('ver.editNote')}
            aria-label={t('ver.editNote')}
            disabled={entry.invalid === true}
            data-testid={`${testId}-note`}
            onClick={() => setEditing(true)}
          >
            <Icon name="pencil" size={14} />
          </button>
          <button
            ref={remove.anchorRef}
            type="button"
            className={v.action}
            data-danger="true"
            data-wl-tip={t('ver.delete')}
            aria-label={t('ver.delete')}
            aria-expanded={remove.open}
            disabled={versions.busy}
            data-testid={`${testId}-delete`}
            onClick={remove.toggle}
          >
            <Icon name="trash" size={14} />
          </button>
        </span>
      )}
      {restore.render({
        t,
        title: t('ver.restoreTitle').replace('{n}', String(entry.n)),
        desc: [
          props.currentN === null
            ? t('ver.restoreAuto')
            : t('ver.restoreSafe').replace('{n}', String(props.currentN)),
          props.restoreNote,
          switchedOn > 0 ? t('ver.switchesHint').replace('{n}', String(switchedOn)) : undefined,
        ]
          .filter((line) => line !== undefined)
          .join(' '),
        ...(switchedOn > 0
          ? {
              children: (
                <Segmented<VersionSwitches>
                  label={t('ver.switches')}
                  value={switches}
                  testId={`${testId}-switches`}
                  options={[
                    { value: 'keep', label: t('ver.switchesKeep') },
                    { value: 'off', label: t('ver.switchesOff') },
                  ]}
                  onChange={setSwitches}
                />
              ),
            }
          : {}),
        confirmText: t('ver.restoreConfirm'),
        testId: `${testId}-restore-confirm`,
        disabled: versions.busy,
        danger: false,
        onConfirm: () => void versions.restore(entry.n, switchedOn > 0 ? switches : undefined),
      })}
      {remove.render({
        t,
        title: t('ver.deleteTitle').replace('{n}', String(entry.n)),
        desc: t('wf.deleteConfirm'),
        confirmText: t('common.delete'),
        testId: `${testId}-delete-confirm`,
        disabled: versions.busy,
        onConfirm: () => void versions.remove(entry.n),
      })}
      {props.detail !== undefined && <Presence show={open && !editing}>{props.detail}</Presence>}
    </div>
  )
}

/** 工作流版本展开的那一块：切到这一版会有哪些变化。列表每次重读（存了、切了）都重新比一次。 */
export function DiffView(props: {
  t: T
  entry: VersionEntry
  versions: Versions
}): React.JSX.Element | null {
  const { t, entry, versions } = props
  const [diff, setDiff] = useState<VersionDiff | null | 'loading'>('loading')
  /** 比了一会儿还没比完：这时才放「正在比较」。 */
  const [slow, setSlow] = useState(false)
  const { list, diff: load } = versions

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [])

  // list 变了（存了、切了）就重新比一次；比完之前还显示上一次的结果，块的高度不先缩回去再撑开。
  useEffect(() => {
    if (entry.invalid === true) return
    let alive = true
    void load(entry.n).then((result) => {
      if (alive) setDiff(result)
    })
    return () => {
      alive = false
    }
  }, [entry.n, entry.invalid, list])

  if (entry.invalid === true) return <div className={v.diff}>{t('ver.invalid')}</div>
  // 一般很快就比完：这之前整块先不占位置，比完一次撑开到位，不先撑出一行「正在比较」再撑一次。
  if (diff === 'loading') {
    if (!slow) return null
    return (
      <div className={v.diff}>
        <span className={v.diffLoading}>{t('ver.diffLoading')}</span>
      </div>
    )
  }
  if (diff === null) return <div className={v.diff} />
  const total = diff.changes.length + (diff.settings ? 1 : 0)
  if (total === 0) {
    return (
      <div className={v.diff} data-testid={`wl-ver-${entry.n}-diff`}>
        {t('ver.diffNone')}
      </div>
    )
  }
  const shown = diff.changes.slice(0, MAX_LINES)
  return (
    <div className={v.diff} data-testid={`wl-ver-${entry.n}-diff`}>
      <p className={v.diffTitle}>{t('ver.diffTitle')}</p>
      <ul className={v.diffList}>
        {shown.map((change, index) => (
          <li
            key={`${change.object}:${change.kind}:${change.id}`}
            className={v.diffLine}
            style={{ '--i': index } as React.CSSProperties}
            data-kind={change.kind}
          >
            {graphLine(t, change, diff.base, diff.next)}
          </li>
        ))}
        {diff.settings && (
          <li
            className={v.diffLine}
            style={{ '--i': shown.length } as React.CSSProperties}
            data-kind="changed"
          >
            {t('ver.diffSettings')}
          </li>
        )}
      </ul>
      {diff.changes.length > MAX_LINES && (
        <p className={v.diffMore}>+{diff.changes.length - MAX_LINES}</p>
      )}
    </div>
  )
}

/** 原地改说明：回车或点开保存，Esc 取消。 */
function NoteInput(props: {
  t: T
  value: string
  onCommit(value: string): Promise<boolean>
  onCancel(): void
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const lineRef = useLineExit()
  const settled = useRef(false)
  useEffect(() => {
    ref.current?.select()
  }, [])
  const commit = (value: string): void => {
    if (settled.current) return
    settled.current = true
    void props.onCommit(value).then((ok) => {
      if (ok) return
      settled.current = false
      ref.current?.focus()
    })
  }
  const cancel = (): void => {
    settled.current = true
    props.onCancel()
  }

  return (
    <span className={cx(ui.editRow, v.noteField)}>
      <span ref={lineRef} className={ui.lineField}>
        <input
          ref={ref}
          className={cx(ui.lineInput, v.noteInput)}
          defaultValue={props.value}
          maxLength={500}
          placeholder={props.t('ver.notePlaceholder')}
          aria-label={props.t('ver.editNote')}
          data-testid="wl-ver-note-input"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing)
              commit(event.currentTarget.value)
            if (event.key === 'Escape') {
              event.stopPropagation()
              cancel()
            }
          }}
          onBlur={(event) => commit(event.currentTarget.value)}
        />
      </span>
      <EditActions
        t={props.t}
        onConfirm={() => commit(ref.current?.value ?? '')}
        onCancel={cancel}
      />
    </span>
  )
}
