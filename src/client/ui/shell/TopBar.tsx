/**
 * dsh-workflow-lite — 顶栏：左边是"我在哪张工作流、存好了没有"，右边是撤销重做、整理、
 * 工作流设置、检查结果，以及「预览 / 执行」组。
 *
 * 低频的文件操作（新建、改名、删除、重新加载）都收在工作流名字的下拉里（{@link WorkflowSwitcher}），
 * 顶栏上常驻的只有高频动作。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/TopBar
 */

import { useCallback, useLayoutEffect, useRef } from 'react'
import type { ValidationProblem } from '../../../shared/types.ts'
import { withHostProblems } from '../../app/agents.ts'
import type { Runs } from '../../app/useRuns.ts'
import type { Workflow } from '../../app/useWorkflow.ts'
import type { WorkflowTriggerMarks } from '../../app/useWorkflowTriggerMarks.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { isDirty } from '../../model/editor.ts'
import { type IssueFix, Issues } from '../chrome/Issues.tsx'
import { ToolsPill } from '../chrome/ToolsPill.tsx'
import css from '../chrome/topbar.module.css'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import type { TopSlots } from '../kit/topSlots.ts'
import ui from '../kit/ui.module.css'
import { useGlide } from '../motion/exits.tsx'
import { FadeMark } from '../motion/marks.tsx'
import { SwapText } from '../motion/swapText.tsx'
import run from '../run/run.module.css'
import { ModePill, type ShowControlsProps } from '../show/ShowControls.tsx'
import { Launch, type LaunchProps } from './Launch.tsx'
import { WorkflowSwitcher } from './WorkflowSwitcher.tsx'

export const NO_SLOTS: TopSlots = { trigger: null, left: null, mode: null, right: null }

export interface TopBarProps {
  /** 现在的内容还没存成版本（磁盘上的和任何一版都不一样，或还有没写下去的改动）：版本图标挂黄点。 */
  versionsPending: boolean
  /** 正在看的实例；`null` = 模板编辑。顶栏同一个、不卸载，只换里面的内容。 */
  runId: string | null
  /** 实例视图的三个位置的回调 ref。 */
  slotRefs: { [K in keyof TopSlots]: (el: HTMLElement | null) => void }
  t: T
  wf: Workflow
  libraryOpen: boolean
  onToggleLibrary(): void
  onTidy(): void
  onLocate(nodeId: string): void
  onPreview(): void
  /** 「执行」那一半要的东西。 */
  launch: Pick<
    LaunchProps,
    | 'blocked'
    | 'starting'
    | 'session'
    | 'rows'
    | 'canCreate'
    | 'newChoice'
    | 'agents'
    | 'onRun'
    | 'workspace'
  >
  onSettings(): void
  /** 打开这张工作流的版本。 */
  onVersions(): void
  /** 去工作流中心导出这张工作流。 */
  onExport(): void
  /** 本会话的工作流实例（下拉里「本会话的实例」那一段）。 */
  runs: Runs
  /** 哪几张工作流有触发开着（名字下拉里的小闪电）。 */
  triggerMarks: WorkflowTriggerMarks
  onOpenRun(id: string): void
  onOpenHub(): void
  onOpenWorkflow(name: string): void
  onNewWorkflow(): void
  /** 实例视图里「从磁盘重新加载」。 */
  onReloadRun(): void
  /** 模板的「编辑 / 展示」与「显示」（左边药丸后面单独一颗）；展示模式里右边改图的那组按钮收起来。 */
  canvas: ShowControlsProps
  /** 「检查」里这台机器才有的问题（预设、模型用不了），接在图本身的问题后面。 */
  hostProblems: readonly ValidationProblem[]
  /** 「检查」里的「交给模型修」。 */
  fixIssues: IssueFix
}

type SaveTone = 'loading' | 'saving' | 'error' | 'dirty' | 'saved'

const STATUS_TEXT: Record<SaveTone, LocaleKey> = {
  loading: 'status.loading',
  saving: 'status.saving',
  error: 'status.error',
  dirty: 'status.dirty',
  saved: 'status.saved',
}

export function TopBar(props: TopBarProps): React.JSX.Element {
  const { t, wf } = props
  const { state } = wf
  const loading = state.phase === 'loading'
  // 切换工作流时「正在加载」那一小段：顶栏还是上一张的样子（只是压暗、不能点），
  // 不然图书馆按钮、右边两组按钮跟着一闪一现，名字被挤得左右晃。
  const last = useRef(state)
  if (!loading) last.current = state
  const ready = state.phase === 'ready' || (loading && last.current.phase === 'ready')
  const inRun = props.runId !== null
  const view = loading ? last.current : state
  /** 「编辑 / 展示」那颗的位置：名字药丸一变宽就被挤过去，跟着底面一起滑（见 useGlide 的 followers）。 */
  const modeSeat = useRef<HTMLDivElement | null>(null)
  const pillBox = useRef<HTMLDivElement | null>(null)
  const loadingNow = state.phase === 'loading'
  const loadingRef = useRef(loadingNow)
  loadingRef.current = loadingNow
  const heldWidth = useRef(0)
  const lastIdleWidth = useRef(0)
  // hold 传 0：换图时主线程被画布占着，宽度变化要等一两帧才被观察到；再等 260ms 才收，
  // 会先按新位置画一下、再弹回旧宽度，看起来就是跳一下又把右边那颗盖住。
  const glideTo = useGlide(
    0,
    'left',
    () => (modeSeat.current === null ? [] : [modeSeat.current]),
    (width) => {
      if (!loadingRef.current) lastIdleWidth.current = width
    },
  )
  const glide = useCallback(
    (element: HTMLDivElement | null): void => {
      pillBox.current = element
      glideTo(element)
    },
    [glideTo],
  )
  const showing = props.canvas.mode === 'show'
  const libraryOn = props.libraryOpen && !inRun && !showing

  // 换图加载中名字、状态字一变，药丸就跟着换宽窄——那会让右边那颗在画布还在读的时候被推着跳，
  // 换完再动。加载期间先钉住宽度，画布好了再放开，回到同一段 glide 里。
  useLayoutEffect(() => {
    const element = pillBox.current
    if (element === null) return
    if (!loadingNow) {
      if (heldWidth.current === 0) return
      heldWidth.current = 0
      element.style.minWidth = ''
      return
    }
    // 宽度在空闲时已经由 ResizeObserver 记好了：这里不读 offsetWidth，避免换图正忙时逼整页重排。
    if (heldWidth.current === 0) heldWidth.current = lastIdleWidth.current
    if (heldWidth.current === 0) return
    element.style.minWidth = `${heldWidth.current}px`
  }, [loadingNow])

  const tone: SaveTone =
    state.phase === 'loading'
      ? 'loading'
      : state.saving
        ? 'saving'
        : state.saveError !== null
          ? 'error'
          : isDirty(state)
            ? 'dirty'
            : 'saved'

  return (
    <div className={css.bar}>
      <div ref={glide} className={cx(css.pill, css.glide)}>
        <span className={css.surface} data-glide-surface="" aria-hidden="true" />
        <button
          type="button"
          className={cx(ui.btn, ui.icon)}
          data-wl-tip={t('hub.title')}
          aria-label={t('hub.title')}
          data-testid="wl-hub-open"
          onClick={props.onOpenHub}
        >
          <Icon name="hub" size={16} />
        </button>
        {!(ready || inRun) && <span className={ui.divider} />}
        {(ready || inRun) && (
          <>
            <button
              type="button"
              className={cx(ui.btn, ui.icon, ui.fillOn)}
              data-wl-tip={t('tool.library')}
              aria-label={t('tool.library')}
              aria-pressed={libraryOn}
              data-testid="wl-toggle-library"
              data-on={libraryOn}
              // 实例视图、展示模式里没有步骤库：按钮留在原位、点不了，名字下拉的位置才不会跟着挪。
              disabled={inRun || showing}
              onClick={props.onToggleLibrary}
            >
              <FadeMark on={libraryOn}>
                <Icon name="library" size={17} />
              </FadeMark>
            </button>
            <span className={ui.divider} />
          </>
        )}
        <WorkflowSwitcher
          t={t}
          wf={wf}
          runs={props.runs}
          triggerMarks={props.triggerMarks}
          onOpenRun={props.onOpenRun}
          onOpenWorkflow={props.onOpenWorkflow}
          onNewWorkflow={props.onNewWorkflow}
          onReloadRun={props.onReloadRun}
          {...(props.runId === null
            ? {}
            : {
                run: {
                  id: props.runId,
                  trigger: (open: boolean) => (
                    <span ref={props.slotRefs.trigger} className={run.switch} data-opened={open} />
                  ),
                },
              })}
        />
        {inRun && <span ref={props.slotRefs.left} style={{ display: 'contents' }} />}
        {!inRun && state.name !== null && state.phase !== 'broken' && (
          <button
            type="button"
            data-glide=""
            className={css.status}
            data-tone={tone}
            data-testid="wl-status"
            aria-live="polite"
            disabled={tone !== 'error'}
            data-wl-tip={state.saveError ?? undefined}
            onClick={wf.retrySave}
          >
            <span className={css.dot} />
            <SwapText text={t(STATUS_TEXT[tone])} />
            {tone === 'error' && <span className={css.retry}>· {t('common.retry')}</span>}
          </button>
        )}
      </div>

      {(inRun || ready) && (
        <div ref={modeSeat} className={css.modeSeat}>
          {inRun ? (
            <span ref={props.slotRefs.mode} style={{ display: 'contents' }} />
          ) : (
            <ModePill t={t} {...props.canvas} />
          )}
        </div>
      )}

      <span className={ui.grow} />

      {inRun && <span ref={props.slotRefs.right} style={{ display: 'contents' }} />}

      {ready && !inRun && (
        <div className={css.right} data-busy={loading || undefined} inert={loading}>
          <ToolsPill
            showing={showing}
            issues={
              // 空图的"没有步骤"不必亮红：画布中间的空态已经在说这件事。
              view.doc !== null && view.doc.nodes.length > 0 ? (
                <Issues
                  t={t}
                  problems={withHostProblems(view.problems, props.hostProblems)}
                  fix={props.fixIssues}
                  onLocate={props.onLocate}
                />
              ) : null
            }
          >
            <button
              type="button"
              className={cx(ui.btn, ui.icon)}
              data-wl-tip={`${t('tool.undo')}  Ctrl+Z`}
              aria-label={t('tool.undo')}
              data-testid="wl-undo"
              disabled={view.past.length === 0}
              onClick={wf.undo}
            >
              <Icon name="undo" size={16} />
            </button>
            <button
              type="button"
              className={cx(ui.btn, ui.icon)}
              data-wl-tip={`${t('tool.redo')}  Ctrl+Shift+Z`}
              aria-label={t('tool.redo')}
              data-testid="wl-redo"
              disabled={view.future.length === 0}
              onClick={wf.redo}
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
              disabled={view.doc === null || view.doc.nodes.length === 0}
              onClick={props.onTidy}
            >
              <Icon name="tidy" size={16} />
            </button>
            <button
              type="button"
              className={cx(ui.btn, ui.icon, css.versions)}
              data-wl-tip={
                props.versionsPending ? `${t('ver.title')} · ${t('ver.pending')}` : t('ver.title')
              }
              // 现在的内容还没存成版本时右上角挂一个黄点。
              data-pending={props.versionsPending}
              aria-label={t('ver.title')}
              data-testid="wl-versions-open"
              onClick={props.onVersions}
            >
              <Icon name="history" size={16} />
            </button>
            <button
              type="button"
              className={cx(ui.btn, ui.icon)}
              data-wl-tip={t('pack.exportOpen')}
              aria-label={t('pack.exportOpen')}
              data-testid="wl-export-open"
              disabled={view.doc === null}
              onClick={props.onExport}
            >
              <Icon name="download" size={16} />
            </button>
            <button
              type="button"
              className={cx(ui.btn, ui.icon)}
              data-wl-tip={t('tool.settings')}
              aria-label={t('tool.settings')}
              data-testid="wl-settings-open"
              onClick={props.onSettings}
            >
              <Icon name="sliders" size={16} />
            </button>
          </ToolsPill>

          <Launch
            t={t}
            empty={view.doc === null || view.doc.nodes.length === 0}
            blocked={props.launch.blocked}
            starting={props.launch.starting}
            session={props.launch.session}
            rows={props.launch.rows}
            canCreate={props.launch.canCreate}
            newChoice={props.launch.newChoice}
            agents={props.launch.agents}
            onPreview={props.onPreview}
            onRun={props.launch.onRun}
            {...(props.launch.workspace === undefined ? {} : { workspace: props.launch.workspace })}
          />
        </div>
      )}
    </div>
  )
}
