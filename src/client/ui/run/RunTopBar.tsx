/**
 * dsh-workflow-lite — 实例视图的顶栏：实例与工作流的下拉、总状态与进度；撤销重做、整理、检查结果
 * （和模板编辑的顶栏同一组）；打开模板、复制状态文件路径、「在看什么」与右栏开关。
 * 状态小标与下拉里「本会话的实例」那一段，工作流中心与模板编辑的顶栏也用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/run/RunTopBar
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  type InstanceSummary,
  progressOf,
  type RunState,
  type RunStatus,
} from '../../../shared/runState.ts'
import type { ValidationProblem } from '../../../shared/types.ts'
import type { RunHistory } from '../../app/useRunHistory.ts'
import type { T } from '../../i18n.ts'
import { isActive } from '../../model/runList.ts'
import { pastTime, shortTime } from '../../model/time.ts'
import { HubRunStatus } from '../chrome/HubRunStatus.tsx'
import { Issues } from '../chrome/Issues.tsx'
import { RunKindMark, runTone } from '../chrome/KindMark.tsx'
import { RUN_STATUS_TEXT, RunStatusBadge } from '../chrome/RunStatusBadge.tsx'
import { ToolsPill } from '../chrome/ToolsPill.tsx'
import top from '../chrome/topbar.module.css'
import { copyText } from '../kit/clipboard.ts'
import { cx } from '../kit/cx.ts'
import { Highlight } from '../kit/Highlight.tsx'
import { Icon } from '../kit/Icon.tsx'
import type { TopSlots } from '../kit/topSlots.ts'
import ui from '../kit/ui.module.css'
import { FadeMark } from '../motion/marks.tsx'
import { SwapIcon, SwapText } from '../motion/swapText.tsx'
import { ModePill, type ShowControlsProps } from '../show/ShowControls.tsx'
import type { RunViewProps } from './RunView.tsx'
import shared from './run.module.css'
import css from './runTopBar.module.css'

// ─────────────────────────────────────────────────────────────
// 顶栏
// ─────────────────────────────────────────────────────────────

/**
 * 实例视图顶栏里和模板编辑不同的那几块：不自己画顶栏，而是填进 `TopBar`（模板编辑与实例视图共用、不卸载）
 * 留出来的三个位置——下拉触发器里的内容、左边药丸里的状态与进度、右边的两组按钮。
 * 顶栏不换，名字下拉才能跨着两个视图保持打开。
 */
export function RunTopBar(
  props: RunViewProps & {
    summary: InstanceSummary | undefined
    state: RunState | null
    /** 顶栏上改整体状态：挑好就调用，和右栏「整体」那一排同一条路（改进草稿，底部草稿栏给反馈）。 */
    onSetStatus(to: RunStatus): void
    /** 右栏开关右边「在看什么」的切换（顶栏最右）。 */
    nav: React.ReactNode
    onTogglePanel(): void
    /** 图和状态排成一条的撤销 / 重做。 */
    history: RunHistory
    /** 这张图的检查结果（和模板同一套规则）；图还没读回来是 `null`。 */
    problems: readonly ValidationProblem[] | null
    onTidy(): void
    onLocate(nodeId: string): void
    slots: TopSlots
    /** 「编辑 / 展示」与「显示」（左边药丸后面单独一颗）；展示模式里右边改图的那组按钮收成只剩「检查」。 */
    canvas: ShowControlsProps
  },
): React.JSX.Element {
  const { t, summary, state, slots } = props
  const [copied, setCopied] = useState(false)
  const progress = state === null ? null : progressOf(state)
  const showing = props.canvas.mode === 'show'
  return (
    <>
      {slots.trigger !== null &&
        createPortal(
          <>
            <span className={css.switchKind}>{t('run.kind')}</span>
            <span className={css.switchName}>{summary?.workflow ?? '…'}</span>
            <span className={css.switchTime}>{shortTime(summary?.createdAt)}</span>
            <span className={top.chev} data-glide="">
              <Icon name="chevronDown" size={14} />
            </span>
          </>,
          slots.trigger,
        )}
      {slots.left !== null &&
        summary !== undefined &&
        createPortal(
          <>
            {state !== null && summary.statePath !== undefined ? (
              <HubRunStatus
                t={t}
                status={state.status}
                confirm={false}
                onChange={(to) => props.onSetStatus(to)}
              />
            ) : (
              <RunStatusBadge
                t={t}
                status={state?.status}
                problem={state === null ? summary.stateProblem : undefined}
                untracked={summary.statePath === undefined}
              />
            )}
            {progress !== null && (
              <span className={shared.progress} data-testid="wl-run-progress">
                <SwapText pop text={`${progress.done}/${progress.total}`} />
              </span>
            )}
          </>,
          slots.left,
        )}
      {slots.mode !== null &&
        summary !== undefined &&
        createPortal(<ModePill t={t} {...props.canvas} />, slots.mode)}
      {slots.right !== null &&
        summary !== undefined &&
        createPortal(
          <div className={top.right}>
            <ToolsPill
              showing={showing}
              testId="wl-run-tools"
              issues={
                props.problems === null ? null : (
                  <Issues
                    t={t}
                    problems={props.problems}
                    noneBody="issues.noneBodyRun"
                    onLocate={props.onLocate}
                  />
                )
              }
            >
              <button
                type="button"
                className={cx(ui.btn, ui.icon)}
                data-wl-tip={`${t('tool.undo')}  Ctrl+Z`}
                aria-label={t('tool.undo')}
                data-testid="wl-undo"
                disabled={!props.history.canUndo}
                onClick={props.history.undo}
              >
                <Icon name="undo" size={16} />
              </button>
              <button
                type="button"
                className={cx(ui.btn, ui.icon)}
                data-wl-tip={`${t('tool.redo')}  Ctrl+Shift+Z`}
                aria-label={t('tool.redo')}
                data-testid="wl-redo"
                disabled={!props.history.canRedo}
                onClick={props.history.redo}
              >
                <Icon name="redo" size={16} />
              </button>
              <span className={ui.divider} />
              <button
                type="button"
                className={cx(ui.btn, ui.icon)}
                data-wl-tip={`${t('tool.tidy')}  L`}
                aria-label={t('tool.tidy')}
                data-testid="wl-tidy"
                onClick={props.onTidy}
              >
                <Icon name="tidy" size={16} />
              </button>
            </ToolsPill>
            <div className={cx(ui.panel, top.pill, top.tools)}>
              <button
                type="button"
                className={cx(ui.btn, ui.small, css.action)}
                disabled={!props.workflows.some((entry) => entry.name === summary.workflow)}
                data-wl-tip={
                  props.workflows.some((entry) => entry.name === summary.workflow)
                    ? t('run.openTemplate')
                    : t('run.templateGone')
                }
                aria-label={t('run.openTemplate')}
                data-testid="wl-run-open-template"
                onClick={() => props.onOpenTemplate(summary.workflow)}
              >
                <Icon name="pencil" size={14} />
                <span className={css.actionText}>{t('run.openTemplate')}</span>
              </button>
              {summary.statePath !== undefined && (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, css.action)}
                  data-wl-tip={`${t('run.copyPath')}  ${summary.statePath}`}
                  aria-label={t('run.copyPath')}
                  onClick={() =>
                    void copyText(summary.statePath ?? '').then((ok) => {
                      setCopied(ok)
                      window.setTimeout(() => setCopied(false), 1400)
                    })
                  }
                >
                  <SwapIcon name={copied ? 'check' : 'copy'} size={14} />
                  <span className={css.actionText}>
                    <SwapText
                      text={copied ? t('common.copied') : t('run.copyPath')}
                      reserve={[t('common.copied'), t('run.copyPath')]}
                    />
                  </span>
                </button>
              )}
              {!props.narrow && (
                <>
                  <span className={ui.divider} />
                  <button
                    type="button"
                    className={cx(ui.btn, ui.icon, ui.fillOn)}
                    data-wl-tip={t('run.panelToggle')}
                    aria-label={t('run.panelToggle')}
                    aria-pressed={props.panelOpen}
                    data-on={props.panelOpen}
                    data-testid="wl-run-panel-toggle"
                    onClick={props.onTogglePanel}
                  >
                    <FadeMark on={props.panelOpen}>
                      <Icon name="panel" size={17} />
                    </FadeMark>
                  </button>
                  {props.nav}
                </>
              )}
            </div>
          </div>,
          slots.right,
        )}
    </>
  )
}

/**
 * 实例在下拉里的右端小字（紧凑行高）：创建时间（和工作流中心一样越近写得越短）、进度、状态（没有状态文件的写「未跟踪」）。
 * 同名的实例很常见，时间是认它们的主要依据，所以放在行里，不放悬停提示。
 */
function runMeta(t: T, item: InstanceSummary): string {
  return [
    pastTime(t, item.createdAt, Date.now()),
    item.total !== undefined ? `${item.done}/${item.total}` : '',
    item.status !== undefined ? t(RUN_STATUS_TEXT[item.status]) : '',
    item.statePath === undefined ? t('run.untracked') : '',
  ]
    .filter((part) => part !== '')
    .join(' · ')
}

/** 标准行高的第二行：状态（带状态色）、进度（只给还在进行的）、创建时间——和工作流中心「运行实例」页的行一样写。 */
function runSub(t: T, item: InstanceSummary): React.JSX.Element {
  const status =
    item.statePath === undefined ? t('run.untracked') : t(RUN_STATUS_TEXT[item.status ?? 'pending'])
  const rest = [
    isActive(item) && item.total !== undefined ? `${item.done}/${item.total}` : '',
    pastTime(t, item.createdAt, Date.now()),
  ].filter((part) => part !== '')
  return (
    <>
      <span className={css.subState} data-run-status={runTone(item)}>
        {status}
      </span>
      {rest.map((part) => (
        <span key={part}>· {part}</span>
      ))}
    </>
  )
}

/** 搜索实例时可以搜的几段字：工作流名、状态、进度、创建时间。 */
export function runSearchTexts(t: T, item: InstanceSummary): readonly string[] {
  return [item.workflow, runMeta(t, item)]
}

/**
 * 下拉里的一行实例：和工作流那一行同一个骨架（图标位放状态点、名字、右端小字；
 * 悬停时右端小字换成「设为当前」，同一个位置淡入淡出）。本会话的当前实例名字后面常驻一枚图钉。
 * 直接是列表的子项（选中底块、滑动、依次浮出都要求这样）。
 */
export function RunMenuRow(props: {
  t: T
  item: InstanceSummary
  /** 正在看的实例（选中）。 */
  active: boolean
  /** 本会话的当前实例。 */
  current: boolean
  /** 搜索词（已归一）。 */
  needle: string
  /** 标准行高：名字下面一行写状态、进度、时间；紧凑时都挤在行尾。 */
  standard: boolean
  onOpen(event: React.MouseEvent): void
  /** 按下就去开：手快连点时第二下常常等不到 click（那一行的 DOM 正在换）。 */
  onPress?(event: React.PointerEvent): void
  /** 设为本会话的当前实例；不绑会话（侧边栏页面）时不给，行尾也就没有这个按钮。 */
  onBind?(): void
}): React.JSX.Element {
  const { t, item } = props
  const name = (
    <>
      <span className={css.rowName}>
        <Highlight text={item.workflow} needle={props.needle} />
      </span>
      {props.current && (
        <span
          className={css.currentTag}
          data-wl-tip={t('run.current')}
          data-testid="wl-run-current"
        >
          {t('hub.current')}
        </span>
      )}
    </>
  )
  return (
    <div className={top.row} data-selected={props.active}>
      <button
        type="button"
        className={cx(ui.menuItem, top.rowMain)}
        aria-current={props.active ? 'true' : undefined}
        data-testid="wl-run-item"
        data-id={item.id}
        onClick={props.onOpen}
        onPointerDown={props.onPress}
      >
        <RunKindMark item={item} className={top.rowMark} />
        {props.standard ? (
          <span className={top.rowText}>
            <span className={top.rowLine}>{name}</span>
            <span className={top.rowSub}>{runSub(t, item)}</span>
          </span>
        ) : (
          <>
            {name}
            <span className={cx(ui.menuMeta, top.rowMeta, css.rowMeta)}>{runMeta(t, item)}</span>
          </>
        )}
      </button>
      {!props.current && props.onBind !== undefined && (
        <span className={top.rowActions}>
          <button
            type="button"
            className={top.rowAction}
            data-tone="ok"
            data-wl-tip={t('run.setCurrent')}
            aria-label={t('run.setCurrent')}
            data-testid="wl-run-bind"
            onClick={props.onBind}
          >
            <Icon name="pin" size={14} />
          </button>
        </span>
      )}
    </div>
  )
}
