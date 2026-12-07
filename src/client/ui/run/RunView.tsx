/**
 * dsh-workflow-lite — 工作流实例视图。
 *
 * 和模板是同一张图、同一套画布：每张步骤卡挂上运行状态，走过的线亮、没走过的淡。
 * 状态和图都能改，而且要顺手——卡片上的状态小标一点就改状态，右栏就地改字段；图和模板里一样拖、连、加、删，
 * 右栏切到「编辑」就是模板的属性面板。改动先攒成草稿（「已改 x 处」），确认后一次写进实例
 * （图的快照、状态文件），并以后台通知的形式告诉模型。执行过的步骤不能从图里删（改成「跳过」）。
 *
 * 顶栏和模板一样有撤销重做、整理、检查结果：撤销把图的改动和状态的改动排成一条（`useRunHistory`），
 * 检查和模板是同一套规则。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/run/RunView
 */

import { useReactFlow } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GraphAnalysis } from '../../../shared/graph.ts'
import { analyzeGraph } from '../../../shared/graph.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey, isInput, isResource, isStep } from '../../../shared/model.ts'
import { type RunCursor, runCursor } from '../../../shared/runCursor.ts'
import { graphFacts, type NodeStatus, type RunState } from '../../../shared/runState.ts'
import { applySync, syncOps } from '../../../shared/runSync.ts'
import type {
  InputNode,
  NodeData,
  Point,
  ResourceNode,
  StepNode,
  TemplateEntry,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowEntry,
} from '../../../shared/types.ts'
import { addOrigin } from '../../app/addStep.ts'
import { useDocCatalog, useHostProblems, withHostProblems } from '../../app/agents.ts'
import type { Desktop } from '../../app/desktop.ts'
import { createHostAccess, type HostAccess } from '../../app/host.ts'
import { useDocMcp } from '../../app/mcp.ts'
import { afterPaint, centeredViewport, PAN_TRANSITION } from '../../app/reveal.ts'
import { useShowPrefs } from '../../app/showPrefs.ts'
import type { FileTarget } from '../../app/useRunFile.ts'
import { useRunGraph } from '../../app/useRunGraph.ts'
import { useRunHistory } from '../../app/useRunHistory.ts'
import { type Run, type Runs, useRun } from '../../app/useRuns.ts'
import { useStable } from '../../app/useStable.ts'
import type { T } from '../../i18n.ts'
import { sameStructure } from '../../model/docShape.ts'
import { type Edit, findNode } from '../../model/editor.ts'
import { fileBaseName } from '../../model/fileKind.ts'
import { NODE_H, NODE_W } from '../../model/layout.ts'
import { downstreamOf, editedNodes, togglePin, withDraftLog } from '../../model/runDraft.ts'
import type { WorkflowLiteRpc } from '../../rpc.ts'
import { type AddRequest, Canvas, type RunDecor } from '../canvas/Canvas.tsx'
import { AUTO_FIT, fitPadding, useCanvasGeometry } from '../canvas/hooks/useCanvasGeometry.ts'
import { QuickAdd } from '../canvas/QuickAdd.tsx'
import { ZoomDock } from '../chrome/Dock.tsx'
import frame from '../chrome/frame.module.css'
import { InspectorSlot } from '../chrome/InspectorSlot.tsx'
import { edgeSwap, Inspector } from '../editor/Inspector.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { useInspectorActive } from '../kit/inspectorSlot.ts'
import type { TopSlots } from '../kit/topSlots.ts'
import ui from '../kit/ui.module.css'
import { useViewCovered } from '../kit/viewCover.ts'
import { expectCanvasMove } from '../motion/canvasMoving.ts'
import { CanvasSlot, useCanvasSession } from '../motion/canvasSession.tsx'
import { ExitSeat } from '../motion/exits.tsx'
import { REDUCED } from '../motion/shared.ts'
import { useSwap } from '../motion/swap.tsx'
import { HoldWhile, useCanvasSwitch } from '../motion/useCanvasSwitch.ts'
import { EdgeHead, InputHead, StepHead } from '../panel/NodeHeads.tsx'
import css from '../panel/panel.module.css'
import { ResourceHead } from '../resources/ResourceHead.tsx'
import { ShowCanvas } from '../show/ShowCanvas.tsx'
import { useCanvasModeSwitch } from '../show/useCanvasModeSwitch.ts'
import { OverviewHead } from './OverviewHead.tsx'
import { DraftBar } from './RunDraftBar.tsx'
import { RunEdgeDetail } from './RunEdge.tsx'
import { RunInputDetail } from './RunInput.tsx'
import { type PanelMode, RunModeSwitch } from './RunModeSwitch.tsx'
import { RunNav } from './RunNav.tsx'
import { Overview, Untracked } from './RunOverview.tsx'
import { RunResourceDetail } from './RunResource.tsx'
import { StatusMenu } from './RunStatusMenu.tsx'
import { RunStepDetail } from './RunStep.tsx'
import { RunTopBar } from './RunTopBar.tsx'
import run from './run.module.css'
import { buildRunDecor } from './runView/buildRunDecor.ts'
import { DisplayDialogs } from './runView/DisplayDialogs.tsx'
import { GAP } from './runView/geometry.ts'
import { useDisplayCards } from './runView/useDisplayCards.ts'
import { useGraphEdit } from './runView/useGraphEdit.ts'
import { usePlacedSnapshot } from './runView/usePlacedSnapshot.ts'
import { useRunDraft } from './runView/useRunDraft.ts'

export interface RunViewProps {
  t: T
  rpc: WorkflowLiteRpc
  session: string | undefined
  id: string
  runs: Runs
  /** 画布摆好视角、量完卡片（线定下来）：外层这才淡入。 */
  onSettled?(): void
  workflows: readonly WorkflowEntry[]
  /** 「我的步骤」（就地添加菜单里列出来）。 */
  templates: readonly TemplateEntry[]
  /** 读一个「我的步骤」的内容；读不到回 `null`。 */
  loadTemplate(name: string): Promise<NodeData | null>
  /** 把一个步骤存成「我的步骤」。 */
  onSaveTemplate(name: string, data: NodeData): Promise<boolean>
  narrow: boolean
  inspectorW: number
  /** 右栏开着没有（点画布空白处收起，顶栏的开关再打开）。 */
  panelOpen: boolean
  onPanel(open: boolean): void
  onOpenRun(id: string): void
  /** 读到这个实例后选中这一步、打开右栏（整张图照常看全）。 */
  focusStep?: RunStepFocus | null
  onOpenTemplate(name: string): void
  /** 工作流（下拉里改名、删除、新建用）。 */
  onOpenHub(): void
  /** 共用顶栏（`TopBar`）留给实例视图填的位置。 */
  slots: TopSlots
  /** 把「重新读这个实例」交给顶栏下拉里的「从磁盘重新加载」。 */
  reloadRef: React.MutableRefObject<(() => void) | null>
  /** 用系统程序打开产出文件；宿主没有桌面能力时不给。 */
  desktop?: Desktop
  /** 记忆库（记忆卡上显示它的名称）；还没读回来是 `null`。 */
  memories?: readonly MemoryEntry[] | null
}

/** 打开实例时要选中的一步：哪个实例、哪一步。 */
export interface RunStepFocus {
  run: string
  node: string
}

const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/**
 * 实例的快照：只在换实例、或图存了新的一版（planId 变了）时换，轮询不让画布重建。
 * 视口归零：实例视图打开时总是看全图（模板里存的视角不一定合适）。
 */
function useSnapshot(
  id: string,
  document: WorkflowDocument | undefined,
  planId: string | undefined,
): { planId: string; doc: WorkflowDocument } | null {
  const ref = useRef<{ id: string; planId: string; doc: WorkflowDocument } | null>(null)
  if (
    document !== undefined &&
    planId !== undefined &&
    (ref.current === null || ref.current.id !== id || ref.current.planId !== planId)
  ) {
    ref.current = { id, planId, doc: { ...document, viewport: { x: 0, y: 0, zoom: 1 } } }
  }
  return ref.current?.id === id ? ref.current : null
}

export function RunView(props: RunViewProps): React.JSX.Element {
  const { t, id, narrow, inspectorW, panelOpen, onPanel } = props
  const canvasRef = useRef<HTMLDivElement>(null)
  /** 开着弹窗时背后不轮询，揭开再接着（见 kit/viewCover.ts）。 */
  const covered = useViewCovered()
  const current = useRun(props.rpc, id, props.session, t, () => void props.runs.refresh(), covered)
  const summary = current.view?.summary
  const reloadNow = current.reload
  useEffect(() => {
    props.reloadRef.current = () => void reloadNow()
    return () => {
      props.reloadRef.current = null
    }
  }, [props.reloadRef, reloadNow])
  const raw = useSnapshot(id, current.view?.document, summary?.planId)
  const source = usePlacedSnapshot({ id, raw })
  const graph = useRunGraph(id, source, summary?.workflow)
  const history = useRunHistory({
    graph: { history: graph.history, undo: graph.undo, redo: graph.redo, dropRedo: graph.dropRedo },
    state: {
      history: current.draftHistory,
      undo: current.undoDraft,
      redo: current.redoDraft,
      dropRedo: current.dropDraftRedo,
    },
  })
  const doc = graph.doc
  const selection = graph.selection
  // 图分析、判定词只看结构：打字改提示词时沿用上一份（见 model/docShape.ts）。
  const shape = useStable(doc, sameStructure)
  const analysis = useMemo(() => (shape === null ? null : analyzeGraph(shape)), [shape])
  // 切换实例：旧图原地盖着（点不了），新的读回来、在底下摆好再交叉淡过去——不卸载重建（见 useCanvasSwitch）。
  const swap = useCanvasSwitch(
    canvasRef,
    doc !== null && analysis !== null
      ? { key: `run:${id}`, doc, analysis, workflow: summary?.workflow ?? null }
      : null,
    doc === null && current.error === null,
  )
  const held = swap.view
  const facts = useMemo(() => (shape === null ? null : graphFacts(shape)), [shape])
  /** 叠上草稿、再和改过的图对齐之后的状态：新步骤是待执行，删掉的步骤不在了。 */
  const shown = useMemo(
    () =>
      current.shown === null || facts === null
        ? current.shown
        : applySync(current.shown, syncOps(current.shown, facts)),
    [current.shown, facts],
  )
  /** 文件里的状态里还没有的步骤（图里刚加的）：保存之后才开始记它。 */
  const fresh = useCallback(
    (nodeId: string): boolean =>
      current.shown !== null && current.shown.nodes[nodeId] === undefined,
    [current.shown],
  )
  const flow = useReactFlow()
  const canvasSession = useCanvasSession()
  /**
   * 画布的编辑 / 展示模式（实例缺省展示，按工作流记在浏览器里）。按画布上正画着的那个实例的工作流取：
   * 切实例时新的还在读、旧图还留着，不能先按新实例的模式、开关把旧图重画一遍。
   */
  const show = useShowPrefs(held?.workflow ?? summary?.workflow ?? null, 'run')
  const showing = show.mode === 'show'
  const [mode, setMode] = useState<PanelMode>('run')
  const [focusPrompt, setFocusPrompt] = useState(false)
  const [menu, setMenu] = useState<{
    id: string
    x: number
    y: number
    step: 'status' | 'verdict'
  } | null>(null)
  const [quick, setQuick] = useState<
    (AddRequest & { at: Point; bounds: { width: number; height: number } }) | null
  >(null)
  const modeSwitch = useCanvasModeSwitch({
    mode: show.mode,
    setMode: show.setMode,
    loadKey: held?.key ?? null,
    containerRef: canvasRef,
    editFlow: flow,
    onBeforeShow: () => {
      setQuick(null)
      setMenu(null)
    },
    onBeforeEdit: () => setMenu(null),
  })
  const { setCanvasMode, showFit, showLegend } = modeSwitch
  const [keysOpen, setKeysOpen] = useState(false)
  /** 悬停着的文件（画布上的文件卡、右栏的文件行）：画布高亮它和它的上下游。 */
  const [focusFile, setFocusFile] = useState<string | null>(null)
  const {
    viewer,
    setViewer,
    textView,
    setTextView,
    folderView,
    setFolderView,
    stepNames,
    display,
  } = useDisplayCards({ rpc: props.rpc, id, doc, current, quiet: covered })
  /** 看实例工作区里的文件夹、Skill（相对路径按实例的工作区，Skill 按实例所属的会话）。 */
  const cwd = summary?.cwd
  const host = useMemo(
    () => createHostAccess(props.rpc, { cwd, session: props.session, desktop: props.desktop }),
    [props.rpc, cwd, props.session, props.desktop],
  )
  const catalog = useDocCatalog(host.agents, doc)
  const mcp = useDocMcp(host.mcpServers, doc)
  const hostProblems = useHostProblems(t, catalog, doc, mcp)

  const edited = useMemo(() => {
    const set = editedNodes(current.draft)
    for (const change of graph.changes) {
      if (change.object === 'step' && change.kind !== 'removed') set.add(change.id)
    }
    return set
  }, [current.draft, graph.changes])
  const showPanel = panelOpen && !narrow
  // 切实例时新图还在读：右栏沿用旧快照，别先卸载再挂载（卸载会触发 closeOut 的整页布局测量）。
  const panelDoc = swap.busy ? (held?.doc ?? doc) : doc
  const panelAnalysis = swap.busy ? (held?.analysis ?? analysis) : analysis
  const insets = { left: 0, right: showPanel ? inspectorW + GAP : 0 }
  const select = graph.select
  /** 收起右栏：和模板里一样，连选中一起放掉。 */
  const closePanel = useCallback((): void => {
    select(null)
    onPanel(false)
  }, [onPanel, select])
  const insetRight = insets.right

  /** 执行位置：最后执行的、接下来要做的步骤（画布上的小标、右栏总览共用；草稿改动当作已存）。 */
  const draft = current.draft
  const cursor = useMemo(
    () =>
      doc === null || analysis === null || shown === null
        ? null
        : runCursor(doc, withDraftLog(shown, draft), analysis),
    [doc, analysis, shown, draft],
  )

  const decor = useMemo<RunDecor | undefined>(
    () =>
      doc === null
        ? undefined
        : buildRunDecor({
            doc,
            shown,
            cursor,
            edited,
            files: current.view?.files,
            flash: current.flash,
            insetRight,
            fresh,
            setMenu,
            t,
          }),
    [doc, shown, cursor, edited, current.view?.files, insetRight, fresh, current.flash, t],
  )

  const { fitDoc } = useCanvasGeometry()
  const fitAll = useCallback((): void => {
    if (doc === null) return
    fitDoc(doc, {
      duration: 320,
      maxZoom: AUTO_FIT.maxZoom,
      padding: fitPadding({ left: 0, right: insets.right }),
    })
  }, [fitDoc, doc, insets.right])

  const steps = useMemo(
    () => new Set((doc?.nodes ?? []).filter(isStep).map((node) => node.id)),
    [doc],
  )
  const rerunFrom = useCallback(
    (nodeId: string): void => {
      if (doc === null) return
      current.rerun(downstreamOf(doc.edges, steps, nodeId))
    },
    [doc, steps, current],
  )

  // ── 改图 ───────────────────────────────────────────────────

  const {
    focusCanvas,
    edit,
    addStep,
    requestAdd,
    duplicate,
    removeNode,
    removeSelection,
    relayout,
  } = useGraphEdit({
    t,
    canvasRef,
    current,
    graph,
    doc,
    analysis,
    selection,
    flow,
    narrow,
    inspectorW,
    onPanel,
    loadTemplate: props.loadTemplate,
    fitAll,
    setMode,
    setFocusPrompt,
    setQuick,
  })

  /** 检查结果里点一条：选中那个节点、打开右栏，算出把它摆到右栏左边那块正中间的画布中心与缩放。 */
  const locateSpot = useCallback(
    (nodeId: string): { x: number; y: number; zoom: number } | null => {
      if (doc === null) return null
      const node = findNode(doc, nodeId)
      if (node === undefined) return null
      setFocusPrompt(false)
      select({ kind: 'node', id: node.id })
      onPanel(true)
      const right = narrow ? 0 : inspectorW + GAP
      const zoom = Math.max(flow.getZoom(), 0.9)
      return {
        x: node.position.x + NODE_W / 2 + right / 2 / zoom,
        y: node.position.y + NODE_H / 2,
        zoom,
      }
    },
    [doc, select, onPanel, narrow, inspectorW, flow],
  )
  /** 编辑模式里点一条：滑过去。展示模式里点：切回编辑，编辑画布直接落在定位好的视口上（卡片从展示里飞过去）。 */
  const locate = useCallback(
    (nodeId: string): void => {
      const spot = locateSpot(nodeId)
      if (spot === null) return
      if (showing) {
        const box = canvasRef.current
        setCanvasMode('edit', box === null ? undefined : centeredViewport(spot, box))
        return
      }
      // 选中、开右栏那一帧画完再滑（见 afterPaint）。
      afterPaint(() => {
        const duration = REDUCED?.matches === true ? 0 : 360
        if (duration > 0) expectCanvasMove(1000, { flight: true })
        void flow.setCenter(
          spot.x,
          spot.y,
          duration > 0 ? { zoom: spot.zoom, duration, ...PAN_TRANSITION } : { zoom: spot.zoom },
        )
      })
    },
    [locateSpot, showing, setCanvasMode, flow],
  )

  // 工作流中心「在画布上看这一步」：这个实例读到以后选中那一步、打开右栏；同一次请求只做一次。
  const focusStep = props.focusStep
  const focusedStep = useRef<RunStepFocus | null>(null)
  const loadedId = current.view?.summary.id
  useEffect(() => {
    if (focusStep == null || focusedStep.current === focusStep) return
    if (doc === null || loadedId !== focusStep.run) return
    focusedStep.current = focusStep
    if (findNode(doc, focusStep.node) === undefined) return
    select({ kind: 'node', id: focusStep.node })
    onPanel(true)
  }, [focusStep, doc, loadedId, select, onPanel])

  const pickStatus = (nodeId: string, status: NodeStatus): void => {
    const verdicts = facts?.verdicts[nodeId]
    const node = shown?.nodes[nodeId]
    // 有条件出边的步骤改成「完成」时要一个判定：先问判定，再一起改。
    if (status === 'done' && verdicts !== undefined && node?.verdict === undefined) {
      setMenu((open) => (open === null ? open : { ...open, step: 'verdict' }))
      return
    }
    current.setStatus(nodeId, status)
    setMenu(null)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target
    if (target instanceof HTMLElement && (TYPING.has(target.tagName) || target.isContentEditable)) {
      return
    }
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey
    if (key === 'escape') {
      if (menu !== null) setMenu(null)
      else if (quick !== null) setQuick(null)
      else closePanel()
      return
    }
    if (!mod && !event.altKey && key === 'e') {
      event.preventDefault()
      setCanvasMode(showing ? 'edit' : 'show')
      return
    }
    // 展示模式不改图：只留看全图（左右键归展示画布）。
    if (showing) {
      if (!mod && !event.altKey && key === 'f') {
        event.preventDefault()
        showFit.current?.()
      }
      return
    }
    if (mod && (key === 'z' || key === 'y')) {
      event.preventDefault()
      if (key === 'y' || event.shiftKey) history.redo()
      else history.undo()
      return
    }
    if (mod && key === 'd') {
      event.preventDefault()
      if (selection?.kind === 'node') duplicate(selection.id)
      return
    }
    if (mod || event.altKey) return
    if (key === 'delete' || key === 'backspace') {
      if (selection === null) return
      event.preventDefault()
      removeSelection()
    } else if (key === 'f') {
      event.preventDefault()
      fitAll()
    } else if (key === 'l') {
      event.preventDefault()
      relayout()
    }
  }

  // ── 草稿 ───────────────────────────────────────────────────

  const { graphLines, count, blocked, save } = useRunDraft({ t, current, graph, doc, shown, facts })

  const selectedStep =
    selection?.kind === 'node'
      ? doc?.nodes.find((node): node is StepNode => node.id === selection.id && isStep(node))
      : undefined
  const selectedEdge =
    selection?.kind === 'edge' ? doc?.edges.find((edge) => edge.id === selection.id) : undefined
  const selectedFile =
    selection?.kind === 'node'
      ? doc?.nodes.find(
          (node): node is ResourceNode => node.id === selection.id && isResource(node),
        )
      : undefined
  const selectedInput =
    selection?.kind === 'node'
      ? doc?.nodes.find((node): node is InputNode => node.id === selection.id && isInput(node))
      : undefined
  const menuNode = menu === null ? undefined : shown?.nodes[menu.id]
  const nav =
    doc === null || analysis === null ? null : (
      <RunNav
        t={t}
        doc={doc}
        analysis={analysis}
        state={shown}
        selection={selection}
        idle={!showPanel}
        onPick={(next) => {
          setFocusPrompt(false)
          select(next)
          onPanel(true)
        }}
      />
    )
  const tabs = <RunModeSwitch t={t} mode={mode} onChange={setMode} />

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只在这一层收视图内冒上来的按键
    <div onKeyDown={onKeyDown} style={{ display: 'contents' }}>
      <div
        className={frame.canvas}
        ref={canvasRef}
        data-hidden={held === null || undefined}
        {...(swap.busy ? { inert: '' } : {})}
      >
        <HoldWhile hold={swap.busy}>
          {held !== null && modeSwitch.show.mounted && (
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
                doc={held.doc}
                analysis={held.analysis}
                pick={show.pick}
                loadKey={held.key}
                insets={insets}
                run={decor}
                steps={shown?.nodes}
                answers={current.view?.answers}
                runOrigin={current.view?.origin}
                memories={props.memories}
                mcp={mcp}
                workflows={props.workflows}
                agents={catalog}
                display={display}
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
                  // 进展示的起点只用这一回：之后换到别的实例，不再从这里滑过去。
                  modeSwitch.clearShowFrom()
                  props.onSettled?.()
                  canvasSession.uncover(canvasRef.current)
                }}
              />
            </CanvasSlot>
          )}
          {held !== null && modeSwitch.edit.mounted && (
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
                doc={held.doc}
                workflows={props.workflows}
                agents={catalog}
                analysis={held.analysis}
                loadKey={held.key}
                selection={selection}
                problems={graph.report}
                insets={insets}
                onEdit={edit}
                onSeal={graph.seal}
                onSelect={(next) => {
                  // 点中东西：右栏打开看它；点空白处：右栏收起（和模板一样）。
                  setFocusPrompt(false)
                  select(next)
                  setMenu(null)
                  onPanel(next !== null)
                }}
                onRequestAdd={requestAdd}
                onDropSource={(from, at) => void addStep(from, at)}
                onStarter={() => {}}
                onSettled={() => {
                  props.onSettled?.()
                  canvasSession.uncover(canvasRef.current)
                  modeSwitch.onEditSettled()
                }}
                focusFile={focusFile}
                onFocusFile={setFocusFile}
                {...(props.memories === undefined ? {} : { memories: props.memories })}
                {...(decor === undefined ? {} : { run: decor })}
                display={display}
                exiting={modeSwitch.edit.exiting}
                frozen={modeSwitch.editFrozen}
                initialSize={modeSwitch.containerSize}
                initialViewport={modeSwitch.lastEditViewport}
              />
            </CanvasSlot>
          )}
        </HoldWhile>
      </div>

      <RunTopBar
        {...props}
        summary={summary}
        state={shown}
        onSetStatus={(to) => current.setField(['status'], to)}
        nav={nav}
        onTogglePanel={() => {
          if (panelOpen) closePanel()
          else onPanel(true)
        }}
        history={history}
        problems={doc === null ? null : withHostProblems(graph.report, hostProblems)}
        onTidy={relayout}
        onLocate={locate}
        slots={props.slots}
        canvas={{
          mode: show.mode,
          onMode: setCanvasMode,
          pick: show.pick,
          onPick: show.setPick,
        }}
      />

      {panelDoc !== null && panelAnalysis !== null && (
        <InspectorSlot open={showPanel}>
          {mode === 'edit' && selection !== null ? (
            <Inspector
              t={t}
              doc={panelDoc}
              analysis={panelAnalysis}
              selection={selection}
              focusPrompt={focusPrompt && selection.kind === 'node'}
              onEdit={edit}
              onSelect={(next) => {
                setFocusPrompt(false)
                // 右上角 ✕：和「运行」那边一样收起右栏。
                if (next === null) closePanel()
                else select(next)
              }}
              onSeal={graph.seal}
              onDuplicate={duplicate}
              onRemoveNode={(nodeId) => {
                removeNode(nodeId)
                focusCanvas()
              }}
              onSaveTemplate={props.onSaveTemplate}
              onFocusFile={setFocusFile}
              host={host}
              tabs={tabs}
            />
          ) : (
            <RunPanel
              t={t}
              rpc={props.rpc}
              instance={id}
              current={current}
              doc={panelDoc}
              analysis={panelAnalysis}
              state={shown}
              fresh={fresh}
              taken={shown === null ? null : (decor?.taken ?? null)}
              cursor={cursor}
              verdicts={facts?.verdicts ?? {}}
              selected={selectedStep ?? null}
              selectedFile={selectedFile ?? null}
              selectedInput={selectedInput ?? null}
              selectedEdge={selectedEdge ?? null}
              tabs={tabs}
              desktop={props.desktop}
              host={host}
              onEditPrompt={(nodeId, prompt) =>
                edit({
                  type: 'patchNode',
                  id: nodeId,
                  patch: { prompt },
                  merge: `${idKey(nodeId)}:prompt`,
                })
              }
              onEdit={edit}
              onSeal={graph.seal}
              onSelect={(nodeId) => select(nodeId === null ? null : { kind: 'node', id: nodeId })}
              onSelectEdge={(edgeId) => select({ kind: 'edge', id: edgeId })}
              onRerun={rerunFrom}
              onFocusFile={setFocusFile}
              onView={(target, title, note) => setViewer({ target, title, note })}
              onClose={closePanel}
            />
          )}
        </InspectorSlot>
      )}

      <ZoomDock
        t={t}
        keysOpen={keysOpen}
        setKeysOpen={setKeysOpen}
        onFit={() => (showing ? showFit.current?.() : fitAll())}
        show={modeSwitch.dockShow}
        legend={showLegend}
      />

      {menu !== null && menuNode !== undefined && (
        <StatusMenu
          t={t}
          at={menu}
          node={menuNode}
          step={menu.step}
          verdicts={facts?.verdicts[menu.id] ?? []}
          onStatus={(status) => pickStatus(menu.id, status)}
          onVerdict={(verdict) => {
            current.setStatus(menu.id, 'done')
            current.setField(['nodes', menu.id, 'verdict'], verdict)
            setMenu(null)
          }}
          onRerun={() => {
            rerunFrom(menu.id)
            setMenu(null)
          }}
          pinned={shown?.next?.includes(menu.id) === true}
          onPin={() => {
            current.setField(['next'], togglePin(shown?.next ?? [], menu.id))
            setMenu(null)
          }}
          onClose={() => setMenu(null)}
        />
      )}

      {quick !== null && (
        <QuickAdd
          t={t}
          at={quick.at}
          bounds={quick.bounds}
          templates={props.templates}
          origin={addOrigin(doc, quick.from)}
          onClose={() => setQuick(null)}
          onPick={(from) => {
            const request = quick
            setQuick(null)
            void addStep(from, request.flow, request.from)
          }}
        />
      )}

      <Banners t={t} current={current} />

      <DisplayDialogs
        t={t}
        rpc={props.rpc}
        id={id}
        viewer={viewer}
        folderView={folderView}
        textView={textView}
        stepNames={stepNames}
        desktop={props.desktop}
        onCloseViewer={() => setViewer(null)}
        onCloseFolder={() => setFolderView(null)}
        onCloseText={() => setTextView(null)}
      />

      {(count > 0 || current.conflicts.length > 0) && (
        <DraftBar
          t={t}
          current={current}
          graph={graphLines}
          count={count}
          blocked={blocked}
          panel={showPanel}
          onSave={save}
          onDiscard={() => {
            current.discard()
            graph.discard()
          }}
        />
      )}

      {current.toast !== null && (
        <ExitSeat className={frame.toastSeat} exit="down" key={current.toast.id}>
          <div className={cx(frame.toast, ui.rise)} data-tone={current.toast.tone} role="status">
            <Icon name={current.toast.tone === 'error' ? 'alert' : 'check'} size={14} />
            <span>{current.toast.text}</span>
          </div>
        </ExitSeat>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// 右栏
// ─────────────────────────────────────────────────────────────

function RunPanel(props: {
  t: T
  rpc: WorkflowLiteRpc
  instance: string
  current: Run
  doc: WorkflowDocument
  analysis: GraphAnalysis
  /** 叠上草稿、和改过的图对齐之后的状态；不记进度（或读不出来）时为 `null`。 */
  state: RunState | null
  /** 图里刚加、状态里还没有的步骤。 */
  fresh(id: string): boolean
  /** 这次走过的线；不记进度（或状态读不出来）时为 `null`。 */
  taken: ReadonlySet<string> | null
  /** 执行位置；不记进度（或状态读不出来）时为 `null`。 */
  cursor: RunCursor | null
  verdicts: Readonly<Record<string, string[]>>
  selected: StepNode | null
  selectedFile: ResourceNode | null
  selectedInput: InputNode | null
  selectedEdge: WorkflowEdge | null
  /** 选中东西时标题栏里关闭按钮左边的「运行 / 编辑」切换。 */
  tabs: React.ReactNode
  desktop: Desktop | undefined
  host: HostAccess
  /** 改步骤的提示词（改的是这次执行的图，进草稿）。 */
  onEditPrompt(id: string, prompt: string): void
  /** 改图（标题栏里改名字、换外观；和「编辑」那边同一个标题栏）。 */
  onEdit(edit: Edit): void
  onSeal(): void
  onSelect(id: string | null): void
  onSelectEdge(id: string): void
  onRerun(id: string): void
  onFocusFile(id: string | null): void
  onView(target: FileTarget, title: string, note?: string): void
  onClose(): void
}): React.JSX.Element {
  const active = useInspectorActive()
  const { t, current, doc, state, selected, selectedFile, selectedInput, selectedEdge } = props
  // 换了看的东西（步骤、资源、输入、连线、总览）：栏框不动，内容按画布上的左右滑过去；
  // 键和编辑那边的面板同一种写法，「运行 / 编辑」来回切不滑。总览算在最左边。
  const node = selected ?? selectedFile ?? selectedInput
  const spot =
    node !== null
      ? { key: idKey(node.id), at: node.position.x }
      : selectedEdge !== null
        ? edgeSwap(doc, selectedEdge)
        : { key: '', at: Number.NEGATIVE_INFINITY }
  const swap = useSwap<HTMLElement>(spot.key, spot.at)
  const summary = current.view?.summary
  const made = current.view?.files ?? {}
  const answers = current.view?.answers
  const labelOf = (id: string): string => {
    const node = doc.nodes.find((candidate) => idKey(candidate.id) === idKey(id))
    return node !== undefined &&
      isStep(node) &&
      node.data.label !== undefined &&
      node.data.label !== ''
      ? node.data.label
      : id
  }
  const viewPath = (path: string): void => props.onView({ path }, fileBaseName(path))
  // 标题栏和「编辑」那边是同一个（同样能改名字、换外观），两边切换时不动。
  const headProps = {
    t,
    extra: props.tabs,
    onClose: props.onClose,
    closeTestId: 'wl-run-panel-close',
  }

  let head: React.ReactNode
  let body: React.ReactNode
  if (selectedEdge !== null) {
    head = <EdgeHead {...headProps} doc={doc} analysis={props.analysis} edge={selectedEdge} />
    body = (
      <RunEdgeDetail
        t={t}
        snapshot={doc}
        analysis={props.analysis}
        edge={selectedEdge}
        state={state}
        taken={props.taken}
        answers={answers}
        desktop={props.desktop}
        onSelectNode={props.onSelect}
      />
    )
  } else if (selectedInput !== null) {
    head = <InputHead {...headProps} node={selectedInput} />
    body = (
      <RunInputDetail
        t={t}
        snapshot={doc}
        input={selectedInput}
        answer={answers?.[selectedInput.id]}
        state={state}
        onSelectStep={props.onSelect}
      />
    )
  } else if (selectedFile !== null) {
    head = (
      <ResourceHead
        {...headProps}
        node={selectedFile}
        onEdit={props.onEdit}
        onSeal={props.onSeal}
      />
    )
    body = (
      <RunResourceDetail
        key={selectedFile.id}
        t={t}
        rpc={props.rpc}
        instance={props.instance}
        host={props.host}
        snapshot={doc}
        resource={selectedFile}
        made={made[selectedFile.id] ?? []}
        state={state}
        version={current.view?.mtime ?? 0}
        desktop={props.desktop}
        onSelectStep={props.onSelect}
        onFocusFile={props.onFocusFile}
        onView={props.onView}
        onDisplay={(view) =>
          props.onEdit({ type: 'patchResource', id: selectedFile.id, patch: { view } })
        }
        onError={(text) => current.flash('error', text)}
      />
    )
  } else if (selected !== null) {
    head = <StepHead {...headProps} node={selected} onEdit={props.onEdit} onSeal={props.onSeal} />
    body = (
      <RunStepDetail
        t={t}
        current={current}
        snapshot={doc}
        analysis={props.analysis}
        step={selected}
        state={state}
        fresh={props.fresh(selected.id)}
        taken={props.taken}
        verdicts={props.verdicts[selected.id]}
        answers={answers}
        made={made}
        desktop={props.desktop}
        onRerun={() => props.onRerun(selected.id)}
        onSelectNode={props.onSelect}
        onSelectEdge={props.onSelectEdge}
        onFocusFile={props.onFocusFile}
        onViewPath={viewPath}
        onEditPrompt={(prompt) => props.onEditPrompt(selected.id, prompt)}
        onSeal={props.onSeal}
      />
    )
  } else {
    // 概览没有「编辑」：不给切换。
    head = <OverviewHead {...headProps} extra={undefined} />
    if (state === null && summary !== undefined && summary.statePath === undefined) {
      body = <Untracked t={t} summary={summary} snapshot={doc} origin={current.view?.origin} />
    } else if (state === null) {
      body = (
        <p className={css.help}>{current.view === null ? t('run.loading') : t('run.noState')}</p>
      )
    } else {
      body = (
        <Overview
          t={t}
          current={current}
          snapshot={doc}
          state={state}
          cursor={props.cursor}
          summary={summary}
          labelOf={labelOf}
          onSelect={props.onSelect}
        />
      )
    }
  }
  const picked = (selected ?? selectedFile ?? selectedInput ?? selectedEdge) !== null
  const overview = !picked && state !== null
  return (
    <aside
      ref={swap}
      className={cx(ui.panel, css.panel)}
      data-testid={active ? 'wl-run-panel' : undefined}
      aria-label={t('run.panel')}
    >
      {head}
      <div className={cx(css.body, overview && run.bodyOverview)}>{body}</div>
    </aside>
  )
}

// ─────────────────────────────────────────────────────────────
// 提示条
// ─────────────────────────────────────────────────────────────

function Banners(props: { t: T; current: Run }): React.JSX.Element | null {
  const { t, current } = props
  const view = current.view
  let tone: 'danger' | 'info' = 'info'
  let text: string | null = null
  let detail: string | null = null
  if (current.error !== null) {
    tone = 'danger'
    text = t('run.loadError')
    detail = current.error
  } else if (view !== null && view.summary.statePath === undefined) {
    // 不记运行状态：没有可报的问题，右栏里有说明。
  } else if (view !== null && view.state === null && view.mtime === 0) {
    tone = 'danger'
    text = t('run.stateMissing')
    detail = view.summary.statePath ?? null
  } else if (view !== null && view.state === null) {
    tone = 'danger'
    text = t('run.stateInvalidLong')
    detail = view.issues
      .slice(0, 3)
      .map((issue) => (issue.path === '' ? issue.message : `${issue.path}: ${issue.message}`))
      .join('；')
  } else if (current.overwritten.length > 0) {
    text = t('run.overwritten')
    detail = current.overwritten.map((path) => path.join('.')).join('、')
  }
  if (text === null) return null
  return (
    <ExitSeat className={frame.bannerSeat} exit="up">
      <div
        className={cx(ui.panel, frame.banner, tone === 'danger' && frame.bannerDanger, ui.rise)}
        role={tone === 'danger' ? 'alert' : 'status'}
        data-testid="wl-run-banner"
      >
        <Icon name={tone === 'danger' ? 'alert' : 'info'} size={15} />
        <span className={frame.bannerText}>
          {text}
          {detail !== null && <span className={frame.bannerIds}> · {detail}</span>}
        </span>
      </div>
    </ExitSeat>
  )
}
