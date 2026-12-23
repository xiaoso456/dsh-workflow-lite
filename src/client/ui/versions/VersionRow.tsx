/**
 * dsh-workflow-lite — 版本时间线的一行：日期时刻、版本号、说明（没写就是改了哪几张卡片）、行尾几个步骤。
 *
 * - 点这一行原地展开「切到这一版会有哪些变化」（和磁盘上现在的内容比），下面的行滑下去让位
 *   （`VersionList` 的 useResizeFlip）；收起时下面的行滑回来；
 * - 「切换 / 编辑说明 / 删除」平时藏着，悬停或键盘移进来时换下行尾的步骤数；
 * - 切换、删除都要再确认一次，确认卡浮在按钮旁边；编辑说明就在这一行原地换成输入框。
 *   那一版里有开着的触发卡片时，切换的确认卡上问一句：开关恢复成当时的，还是全部关掉。
 *
 * 记忆的版本也用这一行：点了看那一版的文件（`onView`），行尾写文件数和大小。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionRow
 */

import { useEffect, useRef } from 'react'
import type { VersionEntry, VersionSwitches } from '../../../shared/types.ts'
import { useOwnState } from '../../app/useOwnState.ts'
import type { VersionActions } from '../../app/useVersions.ts'
import type { T } from '../../i18n.ts'
import type { TimelineWhen } from '../../model/versionTimeline.ts'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { EditActions } from '../kit/EditActions.tsx'
import { Icon } from '../kit/Icon.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import ui from '../kit/ui.module.css'
import type { Approach } from '../kit/useApproach.ts'
import { Presence, useLineExit } from '../motion/exits.tsx'
import { SwapBlock } from '../motion/swapText.tsx'
import { type LineEnd, TimelineCells, TimelineItem, VersionNote } from './VersionTimeline.tsx'
import v from './versions.module.css'

/** 一行版本要的：工作流的版本、记忆的版本都有这几样。 */
export type RowEntry = Pick<
  VersionEntry,
  | 'n'
  | 'createdAt'
  | 'note'
  | 'autoBefore'
  | 'changes'
  | 'current'
  | 'invalid'
  | 'switchedOn'
  | 'upstream'
>

/** 展开的那块由外面管着开合：内容要现读，读好了（`ready`）才撑开。 */
export interface RowDetail {
  open: boolean
  ready: boolean
  content: React.ReactNode
  onToggle(): void
  /** 快要点这一行时提前读内容。 */
  approach: Approach['handlers']
}

export function VersionRow(props: {
  t: T
  /** 哪张工作流、哪条记忆的哪一版：行按位置沿用，换了一版就从平时的样子开始，说明那一格滚着换。 */
  id: string
  entry: RowEntry
  /** 左边的日期与时刻怎么写（一天只写一次日期，要看整列才知道）。 */
  when: TimelineWhen
  /** 竖线的上半截、下半截。 */
  line: { up: LineEnd; down: LineEnd }
  versions: Pick<VersionActions<unknown>, 'busy' | 'restore' | 'setNote' | 'remove'>
  /** 和现在内容一样的那个版本号（切换的确认卡据此说"切回来不丢"）。 */
  currentN: number | null
  /** 行尾那一格（几个步骤 / 几个文件）。 */
  meta: string
  /** 点这一行展开的那块；不给就看 `onView`。 */
  detail?: RowDetail
  /** 点这一行打开这一版看（记忆：看那一版的文件）。 */
  onView?: () => void
  /** 切换确认卡上补的一句。 */
  restoreNote?: string
  /** 测试钩子的前缀（缺省 `wl-ver`）。 */
  testPrefix?: string
}): React.JSX.Element {
  const { t, entry, when, versions } = props
  const [editing, setEditing] = useOwnState(props.id, false)
  const restore = useConfirm<HTMLButtonElement>()
  const remove = useConfirm<HTMLButtonElement>()
  const [switches, setSwitches] = useOwnState<VersionSwitches>(props.id, 'keep')
  const switchedOn = entry.switchedOn ?? 0
  const testId = `${props.testPrefix ?? 'wl-ver'}-${entry.n}`
  const { detail } = props
  const open = detail?.open === true
  const broken = entry.invalid === true

  const actions = (
    <>
      {!entry.current && !broken && (
        <button
          ref={restore.anchorRef}
          type="button"
          className={cx(ui.btn, ui.small, ui.inRow, v.switch)}
          aria-label={t('ver.restore')}
          aria-expanded={restore.open}
          disabled={versions.busy}
          data-testid={`${testId}-restore`}
          onClick={restore.toggle}
        >
          {t('ver.restoreConfirm')}
        </button>
      )}
      {props.onView !== undefined && !broken && (
        <button
          type="button"
          className={v.action}
          data-wl-tip={t('ver.view')}
          aria-label={t('ver.view')}
          data-testid={`${testId}-view`}
          onClick={props.onView}
        >
          <Icon name="eye" size={14} />
        </button>
      )}
      {!broken && (
        <button
          type="button"
          className={v.action}
          data-wl-tip={t('ver.editNote')}
          aria-label={t('ver.editNote')}
          data-testid={`${testId}-note`}
          onClick={() => setEditing(true)}
        >
          <Icon name="pencil" size={14} />
        </button>
      )}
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
    </>
  )

  return (
    <TimelineItem
      {...detail?.approach}
      when={when}
      line={props.line}
      current={entry.current}
      held={open || restore.open || remove.open}
      actions={editing ? undefined : actions}
      data-testid={testId}
    >
      {editing ? (
        <TimelineCells when={when} n={entry.n}>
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
        </TimelineCells>
      ) : (
        <button
          type="button"
          className={v.main}
          aria-expanded={detail?.open}
          disabled={detail === undefined && broken}
          data-testid={`${testId}-toggle`}
          onClick={detail?.onToggle ?? props.onView}
        >
          <TimelineCells when={when} n={entry.n} end={broken ? '' : props.meta}>
            <SwapBlock id={props.id} className={v.noteLine}>
              <VersionNote t={t} entry={entry} upstreamTestId={`${testId}-upstream`} />
            </SwapBlock>
          </TimelineCells>
        </button>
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
      {detail !== undefined && (
        <Presence show={open && !editing} ready={detail.ready} className={v.detail}>
          {detail.content}
        </Presence>
      )}
    </TimelineItem>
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
