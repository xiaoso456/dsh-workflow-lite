/**
 * dsh-workflow-lite — 画布：把文档画成步骤卡与连线，把指针操作翻译成编辑动作。
 *
 * 文档是事实源，React Flow 只负责渲染与手势：
 * - 节点对象按"文档里的那个节点 + 选中/语气"缓存，没变的节点保持同一个引用，React Flow
 *   就不会重建它的内部状态（尺寸、连接点位置）；
 * - 拖动过程中的坐标只放在本组件的局部状态里，**松手才写进文档**——一次拖拽 = 一次改动、
 *   一条撤销步、一次保存；
 * - 选中态由文档这边说了算，单向告诉 React Flow。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/Canvas
 */

import '@xyflow/react/dist/base.css'
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  useOptionsStore,
  useReactFlow,
  useReactFlowStoreApi,
} from '@xyflow/react'
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { GraphAnalysis } from '../../../shared/graph.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey } from '../../../shared/model.ts'
import { memoryOf } from '../../../shared/presets.ts'
import { outputResource, resourceGraph } from '../../../shared/resources.ts'
import type { NodeStatus } from '../../../shared/runState.ts'
import type {
  Point,
  ResourceView,
  ValidationProblem,
  Viewport,
  WorkflowDocument,
  WorkflowEntry,
} from '../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import { useStable } from '../../app/useStable.ts'
import { rememberViewport } from '../../app/viewport.ts'
import type { T } from '../../i18n.ts'
import { linkAllowed } from '../../model/connect.ts'
import { sameRouting } from '../../model/docShape.ts'
import { type Edit, type FocusFile, freeFilePath, type Selection } from '../../model/editor.ts'
import { NODE_H, NODE_W, nextTo, RES_H } from '../../model/layout.ts'
import { STARTERS, type StarterId, type StepSource } from '../../model/library.ts'
import { DisplayContext, type DisplayEnv } from '../display/displayEnv.ts'
import { StreaksMode } from '../faces/FlowStreaks.tsx'
import { LabelLayer } from '../faces/LabelLayer.tsx'
import { prewarmStreakPool } from '../faces/streakPool.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { useRadioMenu } from '../kit/useRadioMenu.ts'
import {
  resetCanvasMoving,
  setCanvasMoving,
  setPointerPanning,
  whenStill,
} from '../motion/canvasMoving.ts'
import {
  keepFrozenCanvas,
  useCanvasReadiness,
  useCanvasZoomBridge,
} from '../motion/canvasSession.tsx'
import { useCanvasExits } from '../motion/exits.tsx'
import css from './canvas.module.css'
import { InputCard } from './cards/InputCard.tsx'
import { ResourceCard } from './cards/ResourceCard.tsx'
import { StepCard } from './cards/StepCard.tsx'
import { TriggerCard } from './cards/TriggerCard.tsx'
import { buildEdges } from './flow/buildEdges.ts'
import { buildNodes, type NodeCache } from './flow/buildNodes.ts'
import { buildRoutes, type RouteBase } from './flow/buildRoutes.ts'
import { buildTexts } from './flow/buildTexts.ts'
import { resolveTargetViewport, useCardSizes } from './hooks/useCanvasGeometry.ts'
import { useConnectionDrag } from './hooks/useConnectionDrag.ts'
import { useMounted } from './hooks/useCulling.ts'
import { useNodeChanges } from './hooks/useNodeChanges.ts'
import { useSteadyHandles } from './hooks/useSteadyHandles.ts'
import { useStepDrop } from './hooks/useStepDrop.ts'
import { useViewportRestore } from './hooks/useViewportRestore.ts'
import { CLICK_SLOP, MAX_ZOOM, MIN_ZOOM, publishZoom, useWheelZoom } from './hooks/useWheelZoom.ts'
import { ConnectionLine, DragInfo } from './lines/ConnectionLine.tsx'
import { FileLine } from './lines/FileLine.tsx'
import { LinkLine } from './lines/LinkLine.tsx'
import type { FlowEdge, FlowNode, HandoffActs, RunMark, Tone } from './types.ts'

/** 「在这里加一个步骤」的请求：屏幕坐标用来摆菜单，画布坐标用来落节点。 */
export interface AddRequest {
  client: Point
  flow: Point
  /** 顺手从这个节点连过来（步骤 = 接一步；资源 = 新步骤读它）。 */
  from?: string
}

export interface CanvasProps {
  t: T
  doc: WorkflowDocument
  analysis: GraphAnalysis
  /** 换了一份基线（打开 / 重新加载）就变：据此重新定视口。 */
  loadKey: string
  /** 图名：给了就把人动过的视口记在浏览器里（见 `app/viewport.ts`），下次打开接着看；不写进图文件。 */
  viewKey?: string
  selection: Selection
  problems: readonly ValidationProblem[]
  /** 自动看全图时四周要让开的浮层宽度。 */
  insets: { left: number; right: number }
  onEdit(edit: Edit): void
  /** 一次连续输入结束：断开撤销合并（线上交接卡片里就地改说明用）。 */
  onSeal(): void
  onSelect(selection: Selection): void
  onRequestAdd(request: AddRequest): void
  onDropSource(source: StepSource, flow: Point): void
  onStarter?(id: StarterId): void
  /** 这一份刚载入的图摆好了视角、量好了卡片（头一回看全图 / 恢复视角之后）：之后才画得稳，线不会再挪。 */
  onSettled?(): void
  /** 正在悬停的资源卡 id：用到它的步骤标出角色，其余的淡下去。 */
  focusFile: string | null
  onFocusFile: FocusFile
  /** 工作流实例视图：每张步骤卡挂上运行状态，走过的线亮、没走过的淡。缺省 = 模板编辑。 */
  run?: RunDecor
  /** 步骤卡上的记忆开关（`anchor` 是那个按钮，菜单贴着它弹）；不给就不显示开关（只标出开着记忆的步骤）。 */
  onMemory?: (step: string, anchor: Element) => void
  /** 记忆库（记忆卡显示库里的名称、谁还在用）；没读回来是 `null`。 */
  memories?: readonly MemoryEntry[] | null
  /** 正在编辑的工作流名（「另有几个工作流在用」不算它自己）。 */
  workflow?: string | null
  /** 当前工作流目录，用于显示接续触发的上游名称。 */
  workflows?: readonly WorkflowEntry[] | undefined
  /** 预设、模型清单：步骤卡上执行者标志的提示里写名字；没读到是 `null`（写 id）。 */
  agents?: HostAgentsResponse | null
  /** 资源卡的画布展示从哪读、怎么打开（实例视图给出实例）；缺省 = 模板（文件还没生成，只摆占位）。 */
  display?: Omit<DisplayEnv, 't'>
  /** 正在切到展示模式（保留在底层直至展示就绪，不占主 `wl-canvas` 标识与缩放条）。 */
  exiting?: boolean | undefined
  /** 外层容器尺寸（切回编辑时直接给出，首帧即可按正确视口裁剪与适配）。 */
  initialSize?: { width: number; height: number } | null | undefined
  /** 切回编辑时沿用的上次编辑视口（尤其是实例视图没有持久化 `viewKey` 时）。 */
  initialViewport?: Viewport | null | undefined
  /** 当前仅作切走时的退场旧层：冻结选区与让边，避免退场帧白重算节点与连线。 */
  frozen?: boolean | undefined
}

/** 实例视图给画布的装饰。 */
export interface RunDecor {
  /**
   * 每个步骤此刻的状态（已经叠上草稿）；`mark` = 执行位置：最后执行的、接下来要做的
   * （见 `shared/runCursor.ts`）。
   */
  nodes: Readonly<Record<string, RunNodeDecor>>
  /** 走过的线。 */
  taken: ReadonlySet<string>
  /** 资源里每个文件、文件夹在不在（资源 id → 按项；不是路径的项为 `null`）。 */
  files: Readonly<Record<string, readonly (boolean | null)[]>>
  /** 点卡片上的状态小标：在它旁边弹出改状态的菜单。 */
  onStatus(id: string, anchor: Element): void
}

export interface RunNodeDecor {
  status: NodeStatus
  round: number
  edited: boolean
  mark?: RunMark | undefined
}

/** `nodeTypes` / `edgeTypes` 必须是稳定引用，否则 React Flow 每次渲染都重建全部节点。 */
const NODE_TYPES = {
  wfNode: StepCard,
  wfResource: ResourceCard,
  wfInput: InputCard,
  wfTrigger: TriggerCard,
}
const EDGE_TYPES = { wfEdge: LinkLine, wfFileLink: FileLine }

// ─────────────────────────────────────────────────────────────
// 画布
// ─────────────────────────────────────────────────────────────

export const Canvas = memo(function Canvas(props: CanvasProps): React.JSX.Element {
  const {
    t,
    focusFile: hoveredFile,
    onEdit,
    onSeal,
    onSelect,
    onRequestAdd,
    onDropSource,
    run,
  } = props
  const frozenInsetsRef = useRef(props.insets)
  if (props.frozen !== true) frozenInsetsRef.current = props.insets
  const activeInsets = props.frozen === true ? frozenInsetsRef.current : props.insets
  const frozenSelectionRef = useRef(props.selection)
  if (props.frozen !== true) frozenSelectionRef.current = props.selection
  const selection = props.frozen === true ? frozenSelectionRef.current : props.selection
  // 只改了文字（打字改提示词、标题……）时画布晚一拍跟上：按键那一帧照旧画上一版，
  // 新的一版放到空闲时重画（React 会在下一次按键时让路）。挪了卡片、改了连线、换了图的照常当场画。
  const live = useMemo(
    () => ({
      doc: props.doc,
      analysis: props.analysis,
      problems: props.problems,
      loadKey: props.loadKey,
    }),
    [props.doc, props.analysis, props.problems, props.loadKey],
  )
  const deferred = useDeferredValue(live)
  const { doc, analysis, problems } =
    deferred.loadKey === live.loadKey && sameRouting(deferred.doc, live.doc) ? deferred : live
  const flow = useReactFlow<FlowNode, FlowEdge>()
  const wrapRef = useRef<HTMLDivElement>(null)
  /** 连线标签层：找一次发给各条线（见 LabelLayer.tsx）。 */
  const flowRoot = useOptionsStore((store) => store.domNode)
  const labelLayer = useMemo(
    () => flowRoot?.querySelector<HTMLElement>('.react-flow__edgelabel-renderer') ?? null,
    [flowRoot],
  )
  // 画布初始化时预热一批空闲光带槽位：首次点卡直接借用，零 DOM 插入。
  useEffect(() => {
    if (labelLayer !== null) prewarmStreakPool(labelLayer)
  }, [labelLayer])
  /** 卡片尺寸量出来 / 变了就加一：线的走法要按真实尺寸重算。 */
  const [sized, setSized] = useState(0)
  /** 拖动中的临时坐标（松手才写进文档）。 */
  const [dragging, setDragging] = useState<Record<string, Point>>({})
  const draggingRef = useRef(dragging)
  draggingRef.current = dragging
  /** 拖卡片时光带先藏着、松手再铺（视口在动时停在原地，见 FlowStreaks）。 */
  const streakMode = Object.keys(dragging).length > 0 ? 'hold' : 'run'
  // 动到一半卸掉了（换视图）：等着画布停下来的活不能一直压着。
  useEffect(() => () => resetCanvasMoving(), [])
  /** React Flow 量出来的卡片尺寸：带回给它，重建节点对象时就不用重新量；走线、看全图也按它算。 */
  const sizes = useCardSizes(props.loadKey)
  const { viewportStore } = useReactFlowStoreApi()
  useCanvasZoomBridge(props.exiting !== true)
  // 首帧与每次换图的目标视口：同步算出（恢复上次视口 / 持久化视口 / 按标称尺寸预估看全图），
  // 让首帧裁剪直接挂到目标区域，不再先按上一张图的视口挂一批错误卡片再整批拔掉重挂。
  const mountKeyRef = useRef(props.loadKey)
  const targetViewRef = useRef<{
    key: string
    viewport: Viewport
    exact: boolean
    size: { width: number; height: number } | null
  } | null>(null)
  if (targetViewRef.current === null || targetViewRef.current.key !== props.loadKey) {
    const vp = viewportStore.getState()
    const knownSize =
      vp.width > 0 && vp.height > 0
        ? { width: vp.width, height: vp.height }
        : (props.initialSize ?? null)
    const explicit = mountKeyRef.current === props.loadKey ? (props.initialViewport ?? null) : null
    const resolved = resolveTargetViewport({
      doc: props.doc,
      sizes,
      viewKey: props.viewKey,
      insets: activeInsets,
      containerSize: knownSize,
      explicitViewport: explicit,
    })
    targetViewRef.current =
      resolved === null
        ? null
        : {
            key: props.loadKey,
            viewport: resolved.viewport,
            exact: resolved.exact,
            size: knownSize,
          }
  }
  const mountView = targetViewRef.current
  const cache = useRef<NodeCache>({ map: new Map() })
  const edgeCache = useRef({
    t,
    onPick: null as unknown,
    acts: null as unknown,
    map: new Map<string, FlowEdge>(),
  })
  /** 最新的文档（画出来的可能晚一拍，见上）：回调里按它找卡片、算位置。 */
  const docRef = useRef(props.doc)
  docRef.current = props.doc
  /** 没在拖卡片时挑好的各条线的走法：拖动中没碰到的线照用（见 `routes`）。 */
  const routeBase = useRef<RouteBase | null>(null)

  /** 每个步骤的语气与悬停说明：空提示词当场就算（不等保存后的校验回来）。 */
  const tones = useMemo(() => {
    const map = new Map<string, { tone: Tone; note: string }>()
    for (const problem of problems) {
      // 建议级（没写产出之类）不在卡片上挂标记：它们不挡任何事，挂上只会让满屏都是黄点。
      if (problem.node === undefined || problem.level === 'hint') continue
      const key = idKey(problem.node)
      const severe = problem.level === 'save' || problem.level === 'compile'
      const previous = map.get(key)
      if (previous?.tone === 'error') continue
      if (!severe && previous !== undefined) continue
      map.set(key, { tone: severe ? 'error' : 'warn', note: problem.message })
    }
    return map
  }, [problems])

  const onAdd = useCallback(
    (id: string, anchor: Element): void => {
      const rect = anchor.getBoundingClientRect()
      const client = { x: rect.right + 10, y: rect.top + rect.height / 2 }
      const source = docRef.current.nodes.find((node) => node.id === id)
      if (source === undefined) return
      // 接在后面的新步骤落在右边一列（被占了就往下找），而不是菜单所在的位置。
      onRequestAdd({ client, flow: nextTo(docRef.current, source.position), from: id })
    },
    [onRequestAdd],
  )

  // 节点对象是缓存的（见上）：回调走 ref，引用永远不变，缓存里的旧节点拿到的也是最新的处理函数。
  const focusFileRef = useRef(props.onFocusFile)
  focusFileRef.current = props.onFocusFile
  const onFocusFile = useCallback((id: string | null): void => focusFileRef.current(id), [])
  const editRef = useRef(props.onEdit)
  editRef.current = props.onEdit
  const onView = useCallback((id: string, view: ResourceView): void => {
    editRef.current({ type: 'patchResource', id, patch: { view } })
  }, [])
  // 展示卡从哪读、怎么打开（模板里只有自定义文字能直接显示）。
  const displayEnv = useMemo(
    (): DisplayEnv => ({
      t,
      run: props.display?.run ?? null,
      latest: props.display?.latest,
      open: props.display?.open,
    }),
    [t, props.display?.run, props.display?.latest, props.display?.open],
  )
  const runStatusRef = useRef(run?.onStatus)
  runStatusRef.current = run?.onStatus
  const onRunStatus = useCallback(
    (id: string, anchor: Element): void => runStatusRef.current?.(id, anchor),
    [],
  )

  /** 每个资源谁写、谁读（悬停资源卡时据此标角色）。 */
  const files = useMemo(
    () => resourceGraph({ nodes: doc.nodes, edges: doc.edges, viewport: doc.viewport }),
    [doc.nodes, doc.edges],
  )

  /** 开着记忆的步骤（写着一张记忆卡的那些，规范大小写）。 */
  const memorySteps = useMemo(() => {
    const keys = new Set<string>()
    for (const info of files.values()) {
      if (memoryOf(info.resource.data) === undefined) continue
      for (const writer of info.writers) keys.add(idKey(writer.id))
    }
    return keys
  }, [files])

  // 记忆开关同样走 ref（节点对象是缓存的）。
  const memoryRef = useRef(props.onMemory)
  memoryRef.current = props.onMemory
  const memoryToggle = props.onMemory !== undefined
  const onMemory = useCallback(
    (id: string, anchor: Element): void => memoryRef.current?.(id, anchor),
    [],
  )

  /** 指针下的那条线：悬停时它也"活"起来，标明是哪种线。 */
  const [hoverEdge, setHoverEdge] = useState<string | null>(null)

  const { dragInfo, drag, dragFrom, dropOn, focusFile, focused } = useConnectionDrag({
    doc,
    t,
    hoveredFile,
    streakMode,
    files,
  })

  const onPick = useCallback(
    (id: string): void => {
      onSelect({ kind: 'edge', id })
      wrapRef.current?.focus()
    },
    [onSelect],
  )

  const acts = useMemo<HandoffActs>(
    () => ({
      note: (edgeId, note) => {
        const edge = docRef.current.edges.find((candidate) => candidate.id === edgeId)
        if (edge === undefined) return
        onEdit({
          type: 'setHandoff',
          id: edgeId,
          handoff: note.trim() === '' ? undefined : { note },
          merge: `${idKey(edge.source)}->${idKey(edge.target)}:handoff`,
        })
      },
      seal: onSeal,
    }),
    [onEdit, onSeal],
  )

  const texts = useMemo(() => buildTexts(t), [t])

  // 只改了文字（提示词、标题……）时沿用上一份文档算走线：走线只看位置、尺寸、连线，见 `sameRouting`。
  const routeDoc = useStable(doc, sameRouting)
  const routes = useMemo(
    () => buildRoutes({ doc: routeDoc, dragging, sized, sizes, routeBase }),
    [routeDoc, dragging, sized],
  )

  // 大图先挑出视口附近与钉住的 id，再只为挂着的卡片和线构造视图对象（见 hooks/useCulling.ts）。
  const mounted = useMounted({
    doc: routeDoc,
    loadKey: props.loadKey,
    sizes,
    sized,
    routes,
    selection,
    dragging,
    dragFrom,
    initialView:
      mountView !== null && mountView.size !== null
        ? { viewport: mountView.viewport, size: mountView.size }
        : null,
  })
  const mountedNodes = mounted?.nodes ?? null
  const mountedEdges = mounted?.edges ?? null

  const nodes = useMemo<FlowNode[]>(
    () =>
      buildNodes({
        doc,
        mounted: mountedNodes,
        selection,
        tones,
        dragging,
        texts,
        onAdd,
        onFocusFile,
        onView,
        focused,
        focusFile,
        routes,
        t,
        run,
        onRunStatus,
        memorySteps,
        memoryToggle,
        onMemory,
        memories: props.memories,
        workflow: props.workflow,
        workflows: props.workflows,
        agents: props.agents ?? null,
        files,
        cache,
        sizes,
      }),
    [
      doc.nodes,
      doc.settings?.mode,
      mountedNodes,
      selection,
      tones,
      dragging,
      texts,
      onAdd,
      onFocusFile,
      focused,
      focusFile,
      routes,
      t,
      run,
      onRunStatus,
      memorySteps,
      memoryToggle,
      onMemory,
      props.memories,
      props.workflow,
      props.workflows,
      props.agents,
    ],
  )

  const edges = useMemo<FlowEdge[]>(
    () =>
      buildEdges({
        doc,
        mounted: mountedEdges,
        analysis,
        selection,
        texts,
        onPick,
        acts,
        focusFile,
        hoverEdge,
        routes,
        t,
        run,
        edgeCache,
      }),
    [
      doc,
      mountedEdges,
      analysis,
      selection,
      texts,
      onPick,
      acts,
      focusFile,
      hoverEdge,
      routes,
      t,
      run,
    ],
  )

  const flowNodes = useMemo(() => markDragEnds(nodes, dragFrom, dropOn), [nodes, dragFrom, dropOn])
  const spotlightOn = focusFile !== null || selection?.kind === 'node'

  // 删掉的步骤、资源、连线原地退场（同一份文档里少了的才放，换图不放）：按整份文档比，没挂上的不算删掉。
  const flowIds = useMemo(
    () => [...doc.nodes.map((node) => node.id), ...doc.edges.map((edge) => edge.id)],
    [doc.nodes, doc.edges],
  )
  useCanvasExits(wrapRef, props.loadKey, flowIds)

  const steady = useSteadyHandles()
  const onNodesChange = useNodeChanges({
    docRef,
    sizes,
    draggingRef,
    setSized,
    setDragging,
    steady,
    onEdit,
  })

  const viewKey = props.viewKey
  // 摆好之前整层藏着（见 canvas.module.css 的 `[data-view='pending']`）：先画出来的那帧是默认视口，
  // 卡片按名义尺寸摆在 100%，露出来就是「先小小一张、再跳成该有的样子」。
  const viewPlaced = useViewportRestore({
    flow,
    docRef,
    props,
    viewKey,
    initialViewport: props.initialViewport,
    initialAppliedKey: mountView?.exact === true ? mountView.key : null,
    precomputedViewport: mountView?.key === props.loadKey ? mountView.viewport : null,
  })
  const reportReadiness = useCanvasReadiness()
  // 告诉缩放条这份画布摆好了没有：没摆好时它保持上一份的数字，不跟着缺省视口闪一下 100%。
  useLayoutEffect(() => {
    reportReadiness(viewPlaced, flow.getViewport().zoom)
  }, [viewPlaced, flow, reportReadiness])

  const { onDragOver, onDrop } = useStepDrop({ wrapRef, flow, onDropSource })

  const focusCanvas = useCallback((): void => wrapRef.current?.focus(), [])

  useWheelZoom({ wrapRef, flow })

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 画布是自定义复合控件（拖放落点 + 键盘入口）
    <div
      className={css.wrap}
      ref={wrapRef}
      // tabIndex=-1：可被脚本/点击聚焦从而收到键盘事件，但不进 Tab 序。
      tabIndex={-1}
      data-testid={props.exiting ? undefined : 'wl-canvas'}
      data-drag={drag?.kind ?? undefined}
      data-spotlight={spotlightOn ? 'true' : undefined}
      data-view={viewPlaced ? undefined : 'pending'}
      style={drag === null ? undefined : ({ '--wl-drag': drag.color } as React.CSSProperties)}
      data-inset-right={activeInsets.right}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onContextMenu={(event) => {
        // 右键空白处加步骤；右键在卡片或连线上不算（浏览器自己的菜单照旧）。
        const target = event.target
        if (!(target instanceof Element) || !target.classList.contains('react-flow__pane')) return
        event.preventDefault()
        const client = { x: event.clientX, y: event.clientY }
        const at = flow.screenToFlowPosition(client)
        onRequestAdd({ client, flow: { x: at.x - NODE_W / 2, y: at.y - NODE_H / 2 } })
      }}
    >
      <LabelLayer.Provider value={labelLayer}>
        <DisplayContext.Provider value={displayEnv}>
          <DragInfo.Provider value={dragInfo}>
            <StreaksMode.Provider value={streakMode}>
              <ReactFlow<FlowNode, FlowEdge>
                nodes={flowNodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                defaultViewport={mountView?.viewport}
                minZoom={MIN_ZOOM}
                maxZoom={MAX_ZOOM}
                // 选中、删除、键盘都由我们自己的状态机管，关掉内置的那几套免得两边各说各话。
                deleteKeyCode={null}
                selectionKeyCode={null}
                multiSelectionKeyCode={null}
                disableKeyboardA11y
                connectOnClick={false}
                zoomOnDoubleClick={false}
                zoomOnScroll={false}
                elevateNodesOnSelect={false}
                elevateEdgesOnSelect={false}
                nodeDragThreshold={2}
                paneDragThreshold={CLICK_SLOP}
                connectionRadius={28}
                connectionLineComponent={ConnectionLine}
                proOptions={{ hideAttribution: true }}
                onNodesChange={onNodesChange}
                // 两头的连接点分工要对得上（见 model/connect.ts）：不连自己、资源不连资源、
                // 步骤右边只连步骤、步骤底边只连资源、资源只连步骤。
                isValidConnection={(connection) => linkAllowed(docRef.current, connection)}
                onConnect={(connection) => {
                  onEdit({ type: 'connect', source: connection.source, target: connection.target })
                }}
                onConnectEnd={(event, state) => {
                  // 线拖到空白处松手：就地加一个步骤并连上；从步骤底边拖出来的是新建一个放着产出文件的资源。
                  if (state.isValid === true || state.fromNode === null) return
                  if (state.fromHandle?.type !== 'source') return
                  const point = 'changedTouches' in event ? event.changedTouches[0] : event
                  if (point === undefined) return
                  const target = event.target
                  if (
                    !(target instanceof Element) ||
                    !target.classList.contains('react-flow__pane')
                  )
                    return
                  const client = { x: point.clientX, y: point.clientY }
                  const at = flow.screenToFlowPosition(client)
                  if (state.fromHandle.id === 'file' || state.fromHandle.id === 'fileUp') {
                    onEdit({
                      type: 'addResource',
                      data: outputResource({
                        path: freeFilePath(docRef.current, `${state.fromNode.id}.md`),
                      }),
                      // 松手处就是新资源卡左边的入口：线落在哪，卡就从哪接上。
                      position: { x: at.x, y: at.y - RES_H / 2 },
                      writer: state.fromNode.id,
                      select: true,
                    })
                    return
                  }
                  onRequestAdd({
                    client,
                    flow: { x: at.x, y: at.y - NODE_H / 2 },
                    from: state.fromNode.id,
                  })
                }}
                onNodeClick={(_event, node) => onSelect({ kind: 'node', id: node.id })}
                // 拖动的卡片松手时才选中：选中会打开右侧面板、给全图的线换一遍高亮，大图上是一次整页重算样式；
                // 放在按下拖动的那一下，卡片头几帧跟不上鼠标。
                onNodeDragStop={(_event, node) => onSelect({ kind: 'node', id: node.id })}
                onEdgeMouseEnter={(_event, edge) => setHoverEdge(edge.id)}
                onEdgeMouseLeave={() => setHoverEdge(null)}
                onEdgeClick={(_event, edge) => {
                  onSelect({ kind: 'edge', id: edge.id })
                  // 连线是 SVG，点它之后焦点会掉到 body：收回画布，Delete / Esc 才有人接。
                  focusCanvas()
                }}
                onPaneClick={() => {
                  onSelect(null)
                  focusCanvas()
                }}
                onMoveStart={(event) => {
                  if (event !== null) setPointerPanning(true)
                  setCanvasMoving(true)
                }}
                onMoveEnd={(event, viewport) => {
                  setCanvasMoving(false)
                  reportReadiness(true, viewport.zoom)
                  // `--wl-zoom` 只写到连线层且等连续滚轮停稳后再写，不让卡片子树跟着重算样式。
                  whenStill(() => {
                    const edgesLayer =
                      wrapRef.current?.querySelector('.react-flow__edges') ?? wrapRef.current
                    publishZoom(edgesLayer, flow.getViewport().zoom)
                  })
                  // 只记人动的视口；程序触发的移动（看全图、定位）事件参数是 null。
                  // 视口只记在浏览器里：浏览不改图，不会变成「待保存」。
                  if (event !== null && viewKey !== undefined) rememberViewport(viewKey, viewport)
                }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={20}
                  size={1.6}
                  color="var(--wl-dot)"
                />
              </ReactFlow>
            </StreaksMode.Provider>
          </DragInfo.Provider>
        </DisplayContext.Provider>
      </LabelLayer.Provider>

      {doc.nodes.length === 0 && (
        <div className={css.empty} data-testid="wl-empty">
          <div className={cx(ui.panel, css.emptyCard, ui.rise)}>
            <p className={css.emptyTitle}>{t('canvas.emptyTitle')}</p>
            <p className={css.emptyBody}>{t('canvas.emptyBody')}</p>
            {props.onStarter !== undefined && <StarterMenu t={t} onPick={props.onStarter} />}
          </div>
        </div>
      )}
    </div>
  )
}, keepFrozenCanvas)

/**
 * 拖线时给两头的卡片挂上类：起点那张藏起别的点（不能连自己），能连的目标那张整张亮起来。
 * 只换这两张卡的节点对象，React Flow 只重画它们；不用 `:has()` 去问"卡里有没有正在拖的点"：
 * 那样的规则让画布里每插、拔一个元素都要多查一遍。
 */
function markDragEnds(nodes: FlowNode[], from: string | null, to: string | null): FlowNode[] {
  if (from === null && to === null) return nodes
  return nodes.map((node) => {
    const mark = node.id === from ? css.dragFrom : node.id === to ? css.dropOn : undefined
    return mark === undefined ? node : { ...node, className: mark }
  })
}

/** 空态的「插入示例流程」：一个按钮，点开选插哪张示例。 */
function StarterMenu(props: { t: T; onPick(id: StarterId): void }): React.JSX.Element {
  const { t } = props
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const onKeyDown = useRadioMenu(open, list)
  const close = (): void => {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <Popover
      open={open}
      onClose={close}
      label={t('canvas.starter')}
      trigger={
        <button
          ref={trigger}
          type="button"
          className={cx(ui.btn, ui.soft)}
          data-testid="wl-starter"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="play" size={13} />
          {t('canvas.starter')}
          <Icon name="chevronDown" size={12} />
        </button>
      }
    >
      <div ref={list} role="menu" aria-label={t('canvas.starter')} onKeyDown={onKeyDown}>
        {STARTERS.map((example) => (
          <button
            key={example.id}
            type="button"
            role="menuitem"
            className={ui.menuItem}
            data-testid={`wl-starter-${example.id}`}
            onClick={() => {
              close()
              props.onPick(example.id)
            }}
          >
            <span className={ui.menuLabel}>{t(example.labelKey)}</span>
          </button>
        ))}
      </div>
    </Popover>
  )
}
