/**
 * dsh-workflow-lite — 实例视图底部的草稿栏：「已改 x 处 · 改动清单 · 给模型的说明 · 通知模型（开关）· 放弃 · 保存」。
 *
 * 图的改动与状态的改动攒在一起：清单里图的在前（一处一行），状态的在后（一个字段一行），每行都能单独撤回；
 * 冲突（模型同时改了同一个字段）排在最前面，让用户选。保存不了的时候按钮按住，悬停说明原因。
 * 「通知模型」默认开着；关掉就只保存。「放弃」要二次确认，确认卡浮在按钮旁边，栏里的东西不挪位。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/run/RunDraftBar
 */

import { useId, useState } from 'react'
import type { NodeStatus, RunStatus, StateEdit } from '../../../shared/runState.ts'
import type { Run } from '../../app/useRuns.ts'
import type { T } from '../../i18n.ts'
import { RUN_TEXT } from '../canvas/cards/cardParts.ts'
import { RUN_STATUS_TEXT } from '../chrome/RunStatusBadge.tsx'
import badge from '../chrome/runStatus.module.css'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { useExit } from '../motion/exits.tsx'
import shared from './run.module.css'
import css from './runDraftBar.module.css'

/** 清单里图的一行。 */
export interface DraftLine {
  key: string
  text: React.ReactNode
  onUndo(): void
}

function describe(t: T, edit: StateEdit): React.ReactNode {
  const where = edit.path.length === 1 ? t('run.overall') : edit.path[1]
  const key = edit.path[edit.path.length - 1] ?? ''
  const field = edit.path.length === 1 && key === 'next' ? t('run.nextUp') : key
  const show = (value: StateEdit['to']): string => {
    if (value === null) return t('run.empty')
    if (key === 'status' && typeof value === 'string') {
      const key =
        edit.path.length === 1 ? RUN_STATUS_TEXT[value as RunStatus] : RUN_TEXT[value as NodeStatus]
      return key === undefined ? value : t(key)
    }
    const text = Array.isArray(value) ? value.join('、') : String(value)
    return text.length > 24 ? `${text.slice(0, 24)}…` : text
  }
  return (
    <>
      <b>{where}</b> · {field}：<s>{show(edit.from)}</s> → {show(edit.to)}
    </>
  )
}

export function DraftBar(props: {
  t: T
  current: Run
  /** 图的改动（排在状态的改动前面）。 */
  graph: readonly DraftLine[]
  /** 改了几处：图一处一项，状态按对象算。 */
  count: number
  /** 保存不了的原因（图有问题、改完的状态对不上）；`null` = 能存。 */
  blocked: string | null
  /** 右栏开着没有（开着就让到右栏左边）。 */
  panel: boolean
  onSave(): void
  onDiscard(): void
}): React.JSX.Element {
  const { t, current } = props
  const [open, setOpen] = useState(false)
  const discard = useConfirm<HTMLButtonElement>()
  const notifyId = useId()
  // 保存、放弃之后往下沉、淡出（和浮上来时反过来）；动的是里面那层，外面那层带着居中的 translateX。
  const seat = useExit<HTMLDivElement>('down', { inner: true })
  return (
    <div ref={seat} className={css.draftSeat} data-panel={props.panel}>
      <div className={cx(ui.panel, css.draft, ui.rise)} data-testid="wl-run-draft">
        <Popover
          open={open}
          onClose={() => setOpen(false)}
          up
          label={t('run.changes')}
          className={css.draftList}
          trigger={
            <button
              type="button"
              className={cx(ui.btn, ui.small)}
              aria-expanded={open}
              data-testid="wl-run-draft-toggle"
              onClick={() => setOpen(!open)}
            >
              <span className={css.draftCount}>
                <span className={shared.edited} style={{ margin: 0 }} />
                {t('run.changed').replace('{n}', String(props.count))}
              </span>
              <Icon name="chevronDown" size={13} />
            </button>
          }
        >
          {current.conflicts.map((conflict) => (
            <div
              key={conflict.path.join('.')}
              className={css.conflict}
              data-testid="wl-run-conflict"
            >
              <span>
                {t('run.conflict')} <b>{conflict.path.join('.')}</b>
              </span>
              <span>
                {t('run.conflictMine')}：{String(conflict.to ?? t('run.empty'))} ·{' '}
                {t('run.conflictDisk')}：{String(conflict.disk ?? t('run.empty'))}
              </span>
              <span className={css.conflictActions}>
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, ui.primary)}
                  onClick={() => current.resolve(conflict, 'mine')}
                >
                  {t('run.keepMine')}
                </button>
                <button
                  type="button"
                  className={cx(ui.btn, ui.small)}
                  onClick={() => current.resolve(conflict, 'theirs')}
                >
                  {t('run.useDisk')}
                </button>
              </span>
            </div>
          ))}
          {props.graph.map((line) => (
            <div key={line.key} className={css.change} data-testid="wl-run-graph-change">
              <span className={css.changeText}>{line.text}</span>
              <button
                type="button"
                className={cx(ui.btn, ui.icon, ui.small)}
                aria-label={t('run.undoChange')}
                onClick={line.onUndo}
              >
                <Icon name="undo" size={13} />
              </button>
            </div>
          ))}
          {current.draft.map((edit) => (
            <div key={edit.path.join('.')} className={css.change}>
              <span className={css.changeText}>{describe(t, edit)}</span>
              <button
                type="button"
                className={cx(ui.btn, ui.icon, ui.small)}
                aria-label={t('run.undoChange')}
                onClick={() => current.undoEdit(edit.path)}
              >
                <Icon name="undo" size={13} />
              </button>
            </div>
          ))}
        </Popover>
        <input
          className={cx(ui.input, css.draftNote)}
          value={current.note}
          placeholder={t('run.notePrompt')}
          aria-label={t('run.notePrompt')}
          data-testid="wl-run-draft-note"
          onChange={(event) => current.setNote(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && props.blocked === null) props.onSave()
          }}
        />
        <label className={badge.notify} htmlFor={notifyId} data-wl-tip={t('run.notifyTip')}>
          <button
            id={notifyId}
            type="button"
            role="switch"
            aria-checked={current.notify}
            className={ui.switch}
            data-testid="wl-run-notify"
            onClick={() => current.setNotify(!current.notify)}
          >
            <span className={ui.knob} />
          </button>
          {t('run.notify')}
        </label>
        <span className={ui.divider} />
        <button
          ref={discard.anchorRef}
          type="button"
          className={cx(ui.btn, ui.small)}
          aria-expanded={discard.open}
          data-testid="wl-run-discard"
          onClick={discard.toggle}
        >
          {t('run.discard')}
        </button>
        {discard.render({
          t,
          title: t('run.discardConfirm'),
          desc: t('run.discardDesc'),
          confirmText: t('run.discard'),
          testId: 'wl-run-discard-confirm',
          onConfirm: props.onDiscard,
        })}
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.primary)}
          disabled={
            current.saving ||
            props.count === 0 ||
            current.conflicts.length > 0 ||
            props.blocked !== null
          }
          data-wl-tip={
            current.conflicts.length > 0 ? t('run.resolveFirst') : (props.blocked ?? undefined)
          }
          data-testid="wl-run-save"
          onClick={props.onSave}
        >
          <Icon name="check" size={13} />
          {t('run.save')}
        </button>
      </div>
    </div>
  )
}
