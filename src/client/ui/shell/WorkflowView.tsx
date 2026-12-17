/**
 * dsh-workflow-lite — 工作流视图（会话页的一个 tab）：把发动机、画布与各块面板接起来。
 *
 * 版式：画布铺满，顶栏、步骤库、属性面板、缩放条浮在上面。属性面板只在选中东西时出现。
 * 键盘：快捷键挂在视图根上——视图内任何地方拿到焦点都能冒上来，又出不了这个视图
 * （挂 window 会隔着整页抢宿主的按键）。输入框里一律让开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/WorkflowView
 */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { resolveSessionChoice } from '../../../shared/sessionChoice.ts'
import type { Point } from '../../../shared/types.ts'
import { agentCatalog, useDocCatalog, useHostProblems, withHostProblems } from '../../app/agents.ts'
import type { Desktop } from '../../app/desktop.ts'
import { useDocMcp } from '../../app/mcp.ts'
import { readSessionPick, writeSessionPick } from '../../app/sessionPick.ts'
import type { SessionBridge } from '../../app/sessions.ts'
import { useShowPrefs } from '../../app/showPrefs.ts'
import { useRuns } from '../../app/useRuns.ts'
import { useWorkflow, type Workflow } from '../../app/useWorkflow.ts'
import { useWorkflowTriggerMarks } from '../../app/useWorkflowTriggerMarks.ts'
import type { NS, T } from '../../i18n.ts'
import { isDirty } from '../../model/editor.ts'
import { starterGraph } from '../../model/library.ts'
import type { WorkflowLiteRpc } from '../../rpc.ts'
import { type AddRequest, Canvas } from '../canvas/Canvas.tsx'
import { ZoomDock } from '../chrome/Dock.tsx'
import dock from '../chrome/dock.module.css'
import frame from '../chrome/frame.module.css'
import { Library } from '../editor/Library.tsx'
import { BoardThemeContext } from '../files/boardFrame.ts'
import type { HubFocus } from '../hub/HubDialog.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { ModalHostProvider } from '../kit/Modal.tsx'
import { useScrollbarWidth } from '../kit/scrollbarWidth.ts'
import type { TopSlots } from '../kit/topSlots.ts'
import ui from '../kit/ui.module.css'
import { CoverHost, useCoverCount, ViewCovered } from '../kit/viewCover.ts'
import {
  CanvasSession,
  CanvasSessionProvider,
  CanvasSlot,
  useCanvasSession,
} from '../motion/canvasSession.tsx'
import { ExitSeat } from '../motion/exits.tsx'
import { HoldWhile, useCanvasSwitch } from '../motion/useCanvasSwitch.ts'
import { type RunStepFocus, RunView } from '../run/RunView.tsx'
import { ShowCanvas } from '../show/ShowCanvas.tsx'
import { useCanvasModeSwitch } from '../show/useCanvasModeSwitch.ts'
import { TriggerContext } from '../trigger/triggerEnv.ts'
import { useModalLayer } from './modalLayer.ts'
import css from './shell.module.css'
import { TipLayer } from './TipLayer.tsx'
import { NO_SLOTS, TopBar } from './TopBar.tsx'
import { ViewGuard } from './ViewGuard.tsx'
import { Banners } from './workflowView/Banners.tsx'
import { inspectorWidth, NARROW } from './workflowView/geometry.ts'
import { HubLayer } from './workflowView/HubLayer.tsx'
import { handleKeyDown } from './workflowView/handleKeyDown.ts'
import { InspectorPanes } from './workflowView/InspectorPanes.tsx'
import { readLibraryPref } from './workflowView/libraryPref.ts'
import { ShellDialogs } from './workflowView/ShellDialogs.tsx'
import { useBooting } from './workflowView/useBooting.ts'
import { useCanvasDisplay } from './workflowView/useCanvasDisplay.ts'
import { useFixWithModel } from './workflowView/useFixWithModel.ts'
import { useFreshRun } from './workflowView/useFreshRun.ts'
import { useLaunch } from './workflowView/useLaunch.ts'
import { useMatchesVersion } from './workflowView/useMatchesVersion.ts'
import { useOpenCard } from './workflowView/useOpenCard.ts'
import { usePanelLink } from './workflowView/usePanelLink.ts'
import { usePanThrough } from './workflowView/usePanThrough.ts'
import { useSidePanels } from './workflowView/useSidePanels.ts'
import { useStepEdit } from './workflowView/useStepEdit.ts'
import { useTriggerScene } from './workflowView/useTriggerScene.ts'
import { useViewport } from './workflowView/useViewport.ts'
import { useViewTheme } from './workflowView/useViewTheme.ts'

/** 弹窗层的类：视图根的类（主题变量、通用规则）加上贴着视图根的定位。 */
const LAYER_CLASS = cx(css.root, css.layer)

/** 客户端入口注入的业务面。 */
export interface WorkflowViewInjected {
  rpc: WorkflowLiteRpc
  /** 这个 tab 所在的会话；DSH 左侧边栏打开的页面没有。 */
  sessionId?: string
  /** 会话列表与发消息（「执行」用）；宿主缺相应服务时不给。 */
  sessions?: SessionBridge
  /** 用系统程序打开文件；宿主没有桌面能力时不给。 */
  desktop?: Desktop
}

/** 槽位给这个组件的 props（会话页的 tab 和侧边栏页面都只用到这些）。 */
export type WorkflowViewProps = PropsLocale<typeof NS> & WorkflowViewInjected

/** 模板编辑的画布层：切工作流时点不了（上面盖着幕布，见 useCanvasSwitch）；内容没来先透明；卸载时立刻收掉遗留盖层。 */
function CanvasLayer(props: {
  hidden: boolean
  busy: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const session = useCanvasSession()
  useEffect(() => {
    const node = ref.current
    return () => session.cancelCoversIn(node)
  }, [session])
  return (
    <div
      ref={ref}
      className={frame.canvas}
      data-hidden={props.hidden || undefined}
      inert={props.busy}
    >
      {props.children}
    </div>
  )
}

export function WorkflowView(props: WorkflowViewProps): React.JSX.Element {
  const [canvasSession] = useState(() => new CanvasSession())
  useEffect(() => () => canvasSession.dispose(), [canvasSession])
  return (
    <ViewGuard t={props.t as T}>
      <ReactFlowProvider>
        <CanvasSessionProvider value={canvasSession}>
          <Shell
            rpc={props.rpc}
            t={props.t as T}
            session={props.sessionId}
            {...(props.sessions === undefined ? {} : { sessions: props.sessions })}
            {...(props.desktop === undefined ? {} : { desktop: props.desktop })}
          />
        </CanvasSessionProvider>
      </ReactFlowProvider>
    </ViewGuard>
  )
}

function Shell(props: {
  rpc: WorkflowLiteRpc
  t: T
  session: string | undefined
  sessions?: SessionBridge
  desktop?: Desktop
}): React.JSX.Element {
  const { t } = props
  /** 开着弹窗时视图被盖住：背后的动画停下、轮询不问（见 kit/viewCover.ts）。 */
  const [covered, cover] = useCoverCount()
  /** 这个会话上次在这个 tab 里看的（进来时接着看，见 sessionPick.ts）。 */
  const [pick] = useState(() => readSessionPick(props.session))
  const wf = useWorkflow(props.rpc, t, pick?.workflow)
  const { state, analysis } = wf
  const runs = useRuns(props.rpc, props.session)
  const triggerMarks = useWorkflowTriggerMarks(props.rpc)
  /** 正在看的工作流实例；`null` = 模板编辑。 */
  const [runId, setRunId] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasSession = useCanvasSession()
  /**
   * 挂在这张视图上时，把宿主会话页的输入框与列宽拖拽柄藏掉（样式在 shell.module.css）。
   *
   * 以前是在样式里用 `[data-conversation-content]:has([data-workflow-lite-view])` 挑的：那条 `:has()` 挂在整页的
   * 祖先上，视图里任何一次样式变化（连属性面板的入场动画都算）都要重新算一遍"这个祖先里有没有我的视图"，
   * 一算就是整棵子树重算样式——400 张卡时按一次键、点一下，都是 100~300ms 的卡顿。
   * 改成视图挂上时给那个容器盖一个属性：只变一次，平时不参与任何重算。
   */
  useLayoutEffect(() => {
    const host = rootRef.current?.closest('[data-conversation-content]')
    if (!(host instanceof HTMLElement)) return
    host.setAttribute('data-workflow-lite-active', '')
    return () => {
      host.removeAttribute('data-workflow-lite-active')
    }
  }, [])
  // 切换工作流：旧图原地盖着，新图在底下摆好再交叉淡过去，画布不卸载重建（见 useCanvasSwitch）。
  const canvasLive =
    state.phase === 'ready' && state.doc !== null && analysis !== null
      ? {
          key: `${state.name ?? ''}#${state.loadSeq}`,
          name: state.name,
          doc: state.doc,
          analysis,
        }
      : null
  const canvasSwitch = useCanvasSwitch(rootRef, canvasLive, state.phase === 'loading')
  const shown = canvasSwitch.view
  /**
   * 模板画布的编辑 / 展示模式与展示选择（按工作流记在浏览器里）。按画布上正画着的那张图取：
   * 切工作流时新的还在读、旧图还留着，不能先按新图的模式、开关把旧图重画一遍（盖上副本之前就跳了）。
   */
  const show = useShowPrefs(shown?.name ?? state.name, 'template')
  const showing = runId === null && show.mode === 'show'
  /** 打开实例时要选中的那一步（工作流中心「在画布上看这一步」）；每次请求一个新对象。 */
  const [runStep, setRunStep] = useState<RunStepFocus | null>(null)
  const [hubOpen, setHubOpen] = useState(false)
  /** 工作流中心打开时的目标。没有目标时进「运行实例」。 */
  const [hubFocus, setHubFocus] = useState<HubFocus | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const { booting, setBooting, setTemplateSettled } = useBooting({ state, runs })
  const matchesVersion = useMatchesVersion({ rpc: props.rpc, state, versionsOpen })
  const workflowNames = useMemo(
    () => wf.catalog?.workflows.map((entry) => entry.name) ?? null,
    [wf.catalog],
  )
  const { freshRun, setFreshRun, seenCurrent, restored } = useFreshRun({
    runs,
    runId,
    setRunId,
    pick,
    workflows: workflowNames,
    quiet: covered,
  })
  // 记下这个会话在看什么（下次进来接着看）；恢复完之前不记。工作流还没开出来时留着上次记的那张。
  useEffect(() => {
    if (!restored) return
    const workflow = state.name ?? readSessionPick(props.session)?.workflow
    writeSessionPick(props.session, {
      ...(workflow === undefined ? {} : { workflow }),
      ...(runId === null ? {} : { run: runId }),
    })
  }, [restored, props.session, state.name, runId])
  const openRun = useCallback((id: string, node?: string): void => {
    setFreshRun(null)
    setRunId(id)
    setRunStep(node === undefined ? null : { run: id, node })
  }, [])
  const openTemplate = useCallback(
    (name: string): void => {
      setRunId(null)
      if (state.name !== name || state.phase === 'loading') void wf.open(name)
    },
    [state.name, state.phase, wf],
  )
  /** 实例视图把「重新读这个实例」挂在这里（顶栏的下拉里「从磁盘重新加载」要用）。 */
  const reloadRun = useRef<(() => void) | null>(null)
  // 共用顶栏留给实例视图填的三个位置。
  const [slots, setSlots] = useState<TopSlots>(NO_SLOTS)
  const slotRefs = useMemo(
    () => ({
      trigger: (el: HTMLElement | null) =>
        setSlots((s) => (s.trigger === el ? s : { ...s, trigger: el })),
      left: (el: HTMLElement | null) => setSlots((s) => (s.left === el ? s : { ...s, left: el })),
      mode: (el: HTMLElement | null) => setSlots((s) => (s.mode === el ? s : { ...s, mode: el })),
      right: (el: HTMLElement | null) =>
        setSlots((s) => (s.right === el ? s : { ...s, right: el })),
    }),
    [],
  )
  const newWorkflow = useCallback((): void => {
    setRunId(null)
    void wf.create()
  }, [wf])
  const {
    sessionRows,
    starting,
    launchBlocked,
    workspace,
    sessionCwd,
    host,
    canCreate,
    startRun,
    asking,
    setAsking,
    lastAnswers,
    launch,
  } = useLaunch({ props, t, wf, runs, openRun, seenCurrent })

  const { docRef, textView, setTextView, latestOpen, setLatestOpen, canvasDisplay } =
    useCanvasDisplay({
      rpc: props.rpc,
      state,
      runId,
      openRun,
      quiet: covered,
    })
  const flow = useReactFlow()
  usePanThrough(rootRef)
  const { theme, themeVars, look, board } = useViewTheme({ rootRef })
  useScrollbarWidth(rootRef)
  /** 视图根（悬停提示要在它上面听指针）：要等根节点挂上才有，所以放 state。 */
  const [viewRoot, setViewRoot] = useState<HTMLElement | null>(null)
  /** 弹窗、浮层、悬停提示挂在视图外面的这一层（为什么见 modalLayer.ts）。 */
  const layer = useModalLayer(rootRef, LAYER_CLASS)
  const [size, setSize] = useState({ width: 1200, height: 800 })
  const narrow = size.width <= NARROW
  const inspectorW = inspectorWidth(size.width)
  const [libraryPref, setLibraryPref] = useState<boolean>(() => readLibraryPref() ?? true)
  /*
   * 窄视图里步骤库是盖在画布上的抽屉：默认关着、开了也只管这一回（不写进偏好），
   * 否则宽屏时"常开"的偏好会让窄屏一进来就被整块盖住。
   */
  const [libraryDrawer, setLibraryDrawer] = useState(false)
  // 展示模式里没有步骤库。
  const libraryOpen = (narrow ? libraryDrawer : libraryPref) && !showing
  const [planOpen, setPlanOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [quick, setQuick] = useState<(AddRequest & { at: Point }) | null>(null)
  const [keysOpen, setKeysOpen] = useState(false)
  /** 实例视图的右栏开着没有：一进实例先摊开概览，点画布空白处收起。 */
  const [runPanel, setRunPanel] = useState(true)
  // 换了实例就重新摊开概览。
  useEffect(() => {
    setRunPanel(true)
  }, [runId])
  /** 刚加进来的空白步骤：属性面板出来时把光标放进提示词。 */
  const [focusPrompt, setFocusPrompt] = useState(false)

  useEffect(() => {
    const element = rootRef.current
    setViewRoot(element)
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      setSize({ width: element.clientWidth, height: element.clientHeight })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const { toggleLibrary, focus, setFocus, insets, insetsRef, editLeft } = useSidePanels({
    state,
    narrow,
    libraryPref,
    setLibraryPref,
    setLibraryDrawer,
    libraryOpen,
    inspectorW,
  })

  const { focusCanvas, fitAll, fitSoon, locate, landOn, relayout } = useViewport({
    flow,
    rootRef,
    insetsRef,
    state,
    analysis,
    wf,
    narrow,
    inspectorW,
    editLeft,
    docRef,
  })

  const {
    memoryPick,
    memories,
    openMemoryPick,
    addStep,
    requestAdd,
    duplicate,
    toggleMemory,
    removeNode,
    removeSelection,
    select,
  } = useStepEdit({ t, host, rootRef, wf, state, focusCanvas, setFocusPrompt, setQuick, setFocus })

  // 到工作流中心「触发」页、选中这张卡片（面板的「全部记录」、卡片上的工具条；回调要稳，卡片的现场按它算）。
  const workflowName = state.name
  const openInHub = useCallback(
    (node: string): void => {
      if (workflowName === null) return
      setHubFocus({ kind: 'trigger', workflow: workflowName, node })
      setHubOpen(true)
    },
    [workflowName],
  )
  // 到工作流中心「设置」页（「触发方式」对话框里 HTTP 监听地址那句的「设置」）：叠在对话框上面开。
  const openSettings = useCallback((): void => {
    setHubFocus({ kind: 'settings', jump: 'trigger' })
    setHubOpen(true)
  }, [])

  // 跳到一个会话（排着的触发在等的那个）。
  const sessionBridge = props.sessions
  const openSession = useCallback(
    (id: string): boolean => sessionBridge?.open(id) === true,
    [sessionBridge],
  )

  // 触发卡片的现场：画布上的卡片和右栏的面板读同一份。
  const triggerScene = useTriggerScene({
    t,
    rpc: props.rpc,
    wf,
    session: props.session,
    sessionRows,
    sessionCwd,
    select,
    openRun,
    openSession,
    openInHub,
    openSettings,
  })

  const openCard = useOpenCard({ state, openTemplate, locate })

  const modeSwitch = useCanvasModeSwitch({
    mode: show.mode,
    setMode: show.setMode,
    loadKey: shown?.key ?? null,
    containerRef: rootRef,
    editFlow: flow,
    onBeforeShow: () => {
      select(null)
      setFocus(null)
      setQuick(null)
    },
  })
  const { setCanvasMode, showFit, showLegend } = modeSwitch
  /** 「检查」里点一条：展示模式先切回编辑，画布直接落在定位好的地方。 */
  const locateIssue = useCallback(
    (nodeId: string): void => {
      if (!showing) {
        locate(nodeId)
        return
      }
      const landing = landOn(nodeId)
      setCanvasMode('edit', landing ?? undefined)
    },
    [showing, locate, landOn, setCanvasMode],
  )

  const { focusFile, onFocusFile, focusLibrary, freeStepName, freshTemplateLook, addToCanvas } =
    usePanelLink({ wf, state, flow, rootRef, insetsRef, setFocus, addStep })

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void =>
    handleKeyDown(event, {
      state,
      runId,
      showing,
      toggleMode: () => setCanvasMode(showing ? 'edit' : 'show'),
      fitShow: () => showFit.current?.(),
      quick,
      setQuick,
      select,
      wf,
      duplicate,
      removeSelection,
      fitAll,
      relayout,
    })

  const doc = state.doc
  const newChoice = useMemo(() => resolveSessionChoice(undefined, doc?.settings), [doc?.settings])
  const agents = useCallback(
    () => agentCatalog(props.rpc, props.session),
    [props.rpc, props.session],
  )
  const catalog = useDocCatalog(agents, doc)
  const readMcp = useCallback(() => props.rpc.call('host/mcpServers', {}), [props.rpc])
  const mcp = useDocMcp(readMcp, doc)
  const hostProblems = useHostProblems(t, catalog, doc, mcp)
  const fixIssues = useFixWithModel({
    t,
    rpc: props.rpc,
    wf,
    session: props.session,
    sessions: props.sessions,
    cwd: sessionCwd,
    canCreate,
    problems: withHostProblems(state.problems, hostProblems),
  })
  const live = state.phase === 'ready' || state.phase === 'loading'
  const openHub = (): void => {
    const workflow = shown?.name ?? state.name
    if (runId !== null) setHubFocus({ kind: 'run', id: runId })
    else setHubFocus(workflow === null ? null : { kind: 'workflow', name: workflow })
    setHubOpen(true)
  }
  // 右侧面板（属性 / 步骤详情）开着没有：左下角的图例按剩下的宽度决定摊开还是收成按钮。
  const panelOpen =
    (runId !== null && runPanel && !narrow) ||
    (runId === null &&
      live &&
      (focus !== null || (doc !== null && analysis !== null && state.selection !== null)))
  const hub = hubOpen && (
    <HubLayer
      t={t}
      rpc={props.rpc}
      host={host}
      session={props.session}
      sessionRows={sessionRows}
      sessionsReady={props.sessions?.available() === true}
      runs={runs}
      openRun={openRun}
      openSession={openSession}
      wf={wf}
      sessionCwd={sessionCwd}
      hubFocus={hubFocus}
      onClose={() => setHubOpen(false)}
      openTemplate={openTemplate}
      openCard={openCard}
    />
  )
  return (
    <BoardThemeContext.Provider value={board}>
      <div
        ref={rootRef}
        className={cx(css.root, dock.root)}
        style={themeVars}
        data-light-theme={theme.light}
        data-dark-theme={theme.dark}
        data-look={look}
        data-testid="wl-root"
        data-workflow-lite-view=""
        data-library={libraryOpen && runId === null ? 'open' : 'closed'}
        data-panel={panelOpen ? 'open' : 'closed'}
        data-mode={runId === null ? 'template' : 'run'}
        data-booting={booting ? 'true' : undefined}
        data-session={props.session}
        data-covered={covered ? '' : undefined}
        role="region"
        aria-label={t('tab.label')}
        onKeyDown={onKeyDown}
      >
        <CoverHost.Provider value={cover}>
          <ViewCovered.Provider value={covered}>
            <ModalHostProvider value={layer?.root ?? null}>
              {runId !== null ? (
                <>
                  <RunView
                    t={t}
                    rpc={props.rpc}
                    session={props.session}
                    id={runId}
                    focusStep={runStep}
                    runs={runs}
                    workflows={wf.catalog?.workflows ?? []}
                    templates={wf.catalog?.templates.nodes ?? []}
                    loadTemplate={wf.loadTemplate}
                    onSaveTemplate={wf.saveTemplate}
                    narrow={narrow}
                    inspectorW={inspectorW}
                    panelOpen={runPanel}
                    onPanel={setRunPanel}
                    onOpenRun={openRun}
                    onOpenTemplate={openTemplate}
                    slots={slots}
                    memories={memories.entries}
                    reloadRef={reloadRun}
                    onOpenHub={openHub}
                    onSettled={() => setBooting(false)}
                    {...(props.desktop === undefined ? {} : { desktop: props.desktop })}
                  />
                  {hub}
                </>
              ) : (
                <TriggerContext.Provider value={triggerScene}>
                  <CanvasLayer
                    hidden={state.phase === 'loading' && shown === null}
                    busy={canvasSwitch.busy}
                  >
                    <HoldWhile hold={canvasSwitch.busy}>
                      {shown !== null && modeSwitch.show.mounted && (
                        <CanvasSlot
                          slotRef={modeSwitch.showSlotRef}
                          className={cx(
                            frame.canvasSlot,
                            modeSwitch.show.exiting && frame.canvasExiting,
                            modeSwitch.show.hidden && frame.canvasHidden,
                          )}
                          exiting={modeSwitch.show.exiting}
                        >
                          <ShowCanvas
                            t={t}
                            doc={shown.doc}
                            analysis={shown.analysis}
                            pick={show.pick}
                            loadKey={shown.key}
                            insets={insets}
                            memories={memories.entries}
                            mcp={mcp}
                            workflows={wf.catalog?.workflows}
                            agents={catalog}
                            display={canvasDisplay}
                            host={host}
                            desktop={props.desktop}
                            from={modeSwitch.showFrom}
                            exiting={modeSwitch.show.exiting}
                            enterRef={modeSwitch.showEnter}
                            frozen={modeSwitch.showFrozen}
                            initialSize={modeSwitch.containerSize}
                            onReady={modeSwitch.onShowReady}
                            onEntered={modeSwitch.onShowEntered}
                            onExit={() => setCanvasMode('edit')}
                            fitRef={showFit}
                            onLegend={modeSwitch.setShowLegend}
                            onSettled={() => {
                              // 进展示的起点只用这一回：之后换到别的展示中的工作流，不再从这里滑过去。
                              modeSwitch.clearShowFrom()
                              setTemplateSettled(true)
                              canvasSession.uncover(rootRef.current)
                            }}
                          />
                        </CanvasSlot>
                      )}
                      {shown !== null && modeSwitch.edit.mounted && (
                        <CanvasSlot
                          slotRef={modeSwitch.editSlotRef}
                          className={cx(
                            frame.canvasSlot,
                            modeSwitch.edit.exiting && frame.canvasExiting,
                            modeSwitch.edit.hidden && frame.canvasHidden,
                          )}
                          exiting={modeSwitch.edit.exiting}
                        >
                          <Canvas
                            t={t}
                            doc={shown.doc}
                            workflows={wf.catalog?.workflows}
                            agents={catalog}
                            analysis={shown.analysis}
                            loadKey={shown.key}
                            {...(shown.name === null ? {} : { viewKey: shown.name })}
                            selection={state.selection}
                            problems={state.problems}
                            insets={insets}
                            onEdit={wf.edit}
                            onSeal={wf.seal}
                            onSelect={select}
                            onRequestAdd={requestAdd}
                            onDropSource={(source, at) => void addStep(source, at)}
                            onSettled={() => {
                              setTemplateSettled(true)
                              canvasSession.uncover(rootRef.current)
                              modeSwitch.onEditSettled()
                            }}
                            onStarter={() => {
                              wf.edit({ type: 'addGraph', ...starterGraph(t) })
                              fitSoon()
                            }}
                            focusFile={focusFile}
                            onFocusFile={onFocusFile}
                            onMemory={toggleMemory}
                            memories={memories.entries}
                            workflow={state.name}
                            display={canvasDisplay}
                            exiting={modeSwitch.edit.exiting}
                            frozen={modeSwitch.editFrozen}
                            initialSize={modeSwitch.containerSize}
                            initialViewport={modeSwitch.lastEditViewport}
                          />
                        </CanvasSlot>
                      )}
                    </HoldWhile>
                  </CanvasLayer>

                  {state.phase === 'idle' && wf.catalog !== null && <Welcome t={t} wf={wf} />}
                  {state.phase === 'broken' && <Broken t={t} wf={wf} />}

                  <InspectorPanes
                    t={t}
                    wf={wf}
                    live={live}
                    focus={focus}
                    focusPrompt={focusPrompt}
                    focusLibrary={focusLibrary}
                    addToCanvas={addToCanvas}
                    freshTemplateLook={freshTemplateLook}
                    freeStepName={freeStepName}
                    select={select}
                    duplicate={duplicate}
                    removeNode={removeNode}
                    focusCanvas={focusCanvas}
                    onFocusFile={onFocusFile}
                    host={host}
                    openMemoryPick={openMemoryPick}
                  />

                  {live && (
                    <ZoomDock
                      t={t}
                      keysOpen={keysOpen}
                      setKeysOpen={setKeysOpen}
                      onFit={() => (showing ? showFit.current?.() : fitAll())}
                      show={modeSwitch.dockShow}
                      legend={showLegend}
                    />
                  )}

                  <Banners
                    t={t}
                    wf={wf}
                    freshRun={freshRun}
                    openRun={openRun}
                    setFreshRun={setFreshRun}
                  />

                  <ShellDialogs
                    t={t}
                    rpc={props.rpc}
                    desktop={props.desktop}
                    session={props.session}
                    wf={wf}
                    host={host}
                    memoryPick={memoryPick}
                    textView={textView}
                    setTextView={setTextView}
                    latestOpen={latestOpen}
                    setLatestOpen={setLatestOpen}
                    quick={quick}
                    setQuick={setQuick}
                    size={size}
                    addStep={addStep}
                    settingsOpen={settingsOpen}
                    setSettingsOpen={setSettingsOpen}
                    versionsOpen={versionsOpen}
                    setVersionsOpen={setVersionsOpen}
                    asking={asking}
                    setAsking={setAsking}
                    lastAnswers={lastAnswers}
                    sessionRows={sessionRows}
                    startRun={startRun}
                    planOpen={planOpen}
                    setPlanOpen={setPlanOpen}
                    sessionCwd={sessionCwd}
                    locate={locate}
                    focusCanvas={focusCanvas}
                  />

                  {hub}

                  {wf.toast !== null && (
                    <ExitSeat className={frame.toastSeat} exit="down" key={wf.toast.id}>
                      <div
                        className={cx(frame.toast, ui.rise)}
                        data-tone={wf.toast.tone}
                        role="status"
                      >
                        {wf.toast.tone === 'error' ? (
                          <Icon name="alert" size={14} />
                        ) : (
                          <Icon name="check" size={14} />
                        )}
                        <span>{wf.toast.text}</span>
                      </div>
                    </ExitSeat>
                  )}
                </TriggerContext.Provider>
              )}
              {live && (
                <div className={css.library} aria-hidden={!libraryOpen}>
                  <Library
                    t={t}
                    templates={wf.catalog?.templates.nodes ?? []}
                    focus={focus}
                    onFocus={focusLibrary}
                    onNewStep={() =>
                      focusLibrary({
                        kind: 'new',
                        seed: { prompt: '', ...freshTemplateLook() },
                        name: freeStepName('my-step'),
                      })
                    }
                    onClose={toggleLibrary}
                  />
                </div>
              )}
              <div className={css.top}>
                <TopBar
                  t={t}
                  runId={runId}
                  slotRefs={slotRefs}
                  versionsPending={matchesVersion !== null && (!matchesVersion || isDirty(state))}
                  wf={wf}
                  libraryOpen={libraryOpen}
                  onToggleLibrary={toggleLibrary}
                  onTidy={relayout}
                  onLocate={locateIssue}
                  onPreview={() => setPlanOpen(true)}
                  launch={{
                    blocked: launchBlocked,
                    starting,
                    session: props.session,
                    rows: sessionRows,
                    canCreate,
                    newChoice,
                    agents,
                    onRun: launch,
                    ...(workspace.choosable
                      ? {
                          workspace: {
                            value: workspace.cwd,
                            choices: workspace.choices,
                            onChange: workspace.choose,
                            host,
                          },
                        }
                      : {}),
                  }}
                  hostProblems={hostProblems}
                  fixIssues={fixIssues}
                  onSettings={() => setSettingsOpen(true)}
                  onVersions={() => setVersionsOpen(true)}
                  runs={runs}
                  triggerMarks={triggerMarks}
                  onOpenRun={openRun}
                  onOpenHub={openHub}
                  onExport={() => {
                    setHubFocus({ kind: 'export' })
                    setHubOpen(true)
                  }}
                  onOpenWorkflow={openTemplate}
                  onNewWorkflow={newWorkflow}
                  onReloadRun={() => reloadRun.current?.()}
                  canvas={{
                    mode: show.mode,
                    onMode: setCanvasMode,
                    pick: show.pick,
                    onPick: show.setPick,
                  }}
                />
              </div>
            </ModalHostProvider>
          </ViewCovered.Provider>
        </CoverHost.Provider>
        <TipLayer root={viewRoot} layer={layer} />
      </div>
    </BoardThemeContext.Provider>
  )
}

// ─────────────────────────────────────────────────────────────
// 整页状态
// ─────────────────────────────────────────────────────────────

function Welcome(props: { t: T; wf: Workflow }): React.JSX.Element {
  const { t, wf } = props
  const recent = [...(wf.catalog?.workflows ?? [])]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5)
  return (
    <div className={css.stage}>
      <div className={cx(ui.panel, css.welcome, ui.rise)} data-testid="wl-welcome">
        <div className={css.welcomeArt} aria-hidden="true">
          <span className={ui.kind} data-kind="scan">
            <Icon name="scan" size={15} />
          </span>
          <Icon name="arrowRight" size={14} />
          <span className={ui.kind} data-kind="implement">
            <Icon name="implement" size={15} />
          </span>
          <Icon name="arrowRight" size={14} />
          <span className={ui.kind} data-kind="review">
            <Icon name="review" size={15} />
          </span>
        </div>
        <h2 className={css.welcomeTitle}>{t('welcome.title')}</h2>
        <p className={css.welcomeBody}>{t('welcome.body')}</p>
        <button
          type="button"
          className={cx(ui.btn, ui.primary)}
          data-testid="wl-welcome-new"
          onClick={() => void wf.create()}
        >
          <Icon name="plus" size={15} />
          {t('wf.new')}
        </button>
        {recent.length > 0 && (
          <div className={css.welcomeList}>
            {recent.map((entry) => (
              <button
                key={entry.name}
                type="button"
                className={ui.menuItem}
                onClick={() => void wf.open(entry.name)}
              >
                <Icon name="folder" size={15} />
                <span className={ui.menuLabel}>{entry.name}</span>
                <span className={ui.menuMeta}>
                  {entry.nodeCount} {t('wf.steps')}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function Broken(props: { t: T; wf: Workflow }): React.JSX.Element {
  const { t, wf } = props
  const broken = wf.state.broken
  return (
    <div className={css.stage}>
      <div className={cx(ui.panel, css.broken, ui.rise)} data-testid="wl-broken">
        <div className={css.brokenHead}>
          <span className={css.brokenIcon}>
            <Icon name="alert" size={17} />
          </span>
          <div className={ui.grow}>
            <h2 className={css.brokenTitle}>{t('broken.title')}</h2>
            <p className={css.brokenBody}>{t('broken.body')}</p>
          </div>
          <button type="button" className={cx(ui.btn, ui.soft)} onClick={wf.reload}>
            <Icon name="reload" size={14} />
            {t('banner.reload')}
          </button>
        </div>
        {broken !== null && broken.message !== '' && (
          <p className={css.brokenMessage}>{broken.message}</p>
        )}
        {broken?.raw !== undefined && broken.raw !== null && (
          <pre className={css.raw}>{broken.raw}</pre>
        )}
      </div>
    </div>
  )
}
