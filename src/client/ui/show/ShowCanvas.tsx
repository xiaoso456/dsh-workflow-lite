/**
 * dsh-workflow-lite — 展示模式的画布：只读，步骤排成骨架、其余停靠在步骤上下、看板摆成展台（见 model/showLayout.ts）。
 *
 * - 平移、缩放沿用编辑画布的手势（同一个 React Flow，不交节点给它，画的东西挂在它的视口层里）。
 * - 指着步骤、停靠条：停一会儿旁边弹出短卡（{@link ShowCard}），扫过去直接换，往短卡挪的路上扫过别的不换；
 *   点一下不等直接弹，点空白、Esc、挪画布收起。左右键按步骤先后走一遍（短卡跟着）。双击空白回编辑模式（交给外面）。
 * - 看板：单击进入交互，Esc 或点别处退出；双击放大查看。
 * - 切过来时步骤、停靠条、看板从编辑画布上的位置滑到展示位置，线淡入；只动 transform 和 opacity。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowCanvas
 */

import {
  Background,
  BackgroundVariant,
  getViewportForBounds,
  ReactFlow,
  ReactFlowProvider,
  useOptionsStore,
  useReactFlow,
  ViewportPortal,
} from '@xyflow/react'
import {
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { GraphAnalysis } from '../../../shared/graph.ts'
import type { McpCatalog } from '../../../shared/mcp/catalog.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource } from '../../../shared/model.ts'
import type { InstanceOrigin, NodeRunState } from '../../../shared/runState.ts'
import type {
  InputAnswer,
  Viewport,
  WorkflowDocument,
  WorkflowEntry,
} from '../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import type { Desktop } from '../../app/desktop.ts'
import { useDisplayLook } from '../../app/displayLook.ts'
import type { HostAccess } from '../../app/host.ts'
import { PAN_TRANSITION } from '../../app/reveal.ts'
import type { T } from '../../i18n.ts'
import { CULL_MIN_NODES } from '../../model/cull.ts'
import { measurePath } from '../../model/pathSample.ts'
import { chipWidth } from '../../model/showLanes.ts'
import type { Box, ShowLayout, ShowLine, ShowPick, ShowView } from '../../model/showLayout.ts'
import { cachedShowLayout } from '../../model/showLayoutCache.ts'
import { type ShowLegendKey, showLegendKeys } from '../../model/showLegend.ts'
import type { RunDecor } from '../canvas/Canvas.tsx'
import { fitPadding } from '../canvas/hooks/useCanvasGeometry.ts'
import { useCullRegion } from '../canvas/hooks/useCulling.ts'
import {
  CLICK_SLOP,
  MAX_ZOOM,
  MIN_ZOOM,
  publishZoom,
  useWheelZoom,
} from '../canvas/hooks/useWheelZoom.ts'
import type { FlowEdge, FlowNode } from '../canvas/types.ts'
import { DisplayContext, type DisplayEnv } from '../display/displayEnv.ts'
import { cx } from '../kit/cx.ts'
import ui from '../kit/ui.module.css'
import {
  expectCanvasMove,
  resetCanvasMoving,
  setCanvasMoving,
  setPointerPanning,
  whenStill,
} from '../motion/canvasMoving.ts'
import {
  keepFrozenCanvas,
  useCanvasReadiness,
  useCanvasSession,
  useCanvasZoomBridge,
} from '../motion/canvasSession.tsx'
import { SkillPreview } from '../resources/SkillPreview.tsx'
import { CARD_TOP, CARD_W, PREVIEW_W, type PreviewSide, ShowCard } from './ShowCard.tsx'
import { dockWidthOf } from './ShowDockBox.tsx'
import {
  type Around,
  type LineCardSide,
  lineAnchor,
  placeLineCard,
  ShowLineCard,
} from './ShowLineCard.tsx'
import { type ShowPoint, ShowScene } from './ShowScene.tsx'
import css from './show.module.css'
import { useAim } from './useAim.ts'
import { useLeaving } from './useLeaving.ts'
import { ENTER_DONE_MS, useLineStages } from './useLineStages.ts'
import { SHRINK_MS } from './useSeatMotion.ts'

const REDUCED = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
/** 看全图时最多放到多大（再大字发虚、看不全）。 */
const FIT_MAX = 1
/** 等卡片量完尺寸最多等多久（量一遍两百多毫秒，留够余量）。 */
const PLACE_MAX_MS = 1500

/** 视口平移落在整像素（设备像素）上：落在半像素时，每张卡 1px 的描边都跨两个像素，糊成两道浅线。 */
function crisp(view: Viewport): Viewport {
  const ratio = globalThis.devicePixelRatio || 1
  const snap = (value: number): number => Math.round(value * ratio) / ratio
  return { x: snap(view.x), y: snap(view.y), zoom: view.zoom }
}
const NO_NODES: FlowNode[] = []
const NO_EDGES: FlowEdge[] = []

/** 短卡收起后多挂多久放退场（和样式里 `cardOut` 一致）。 */
const CARD_EXIT_MS = SHRINK_MS + 20

/** 短卡开着的是哪一张（步骤、停靠条，或一条线）、摆在哪（相对展示画布）、旁边的预览摆在哪、底下还有多少地方。 */
interface CardAt {
  id: string
  kind: 'node' | 'line'
  left: number
  top: number
  side: PreviewSide
  room: number
  /** 短卡从哪个点长出来、缩回哪个点（相对展示画布）。 */
  origin: { x: number; y: number }
  /** 线的短卡：摆在线下面时 `top` 是离画布顶的距离，摆在上面时改用离画布底的距离（贴着底边往上长）。 */
  bottom?: number | undefined
  /** 线的短卡摆在线的哪一边。 */
  lineSide?: LineCardSide
}

export interface ShowCanvasProps {
  t: T
  doc: WorkflowDocument
  analysis: GraphAnalysis
  pick: ShowPick
  /** 换了一份图（打开 / 重新加载 / 换实例）就变：重新看全图。 */
  loadKey: string
  /** 看全图时四周要让开的浮层宽度。 */
  insets: { left: number; right: number }
  /** 实例视图：步骤状态、走过的线、文件在不在、改状态的菜单。 */
  run?: RunDecor | undefined
  /** 实例里每一步的运行记录（短卡上的摘要、失败原因、用时）。 */
  steps?: Readonly<Record<string, NodeRunState>> | undefined
  /** 实例里执行前提问的回答。 */
  answers?: Readonly<Record<string, InputAnswer>> | undefined
  /** 实例从哪来（触发卡的短卡说本实例是不是它触发的）。 */
  runOrigin?: InstanceOrigin | undefined
  memories?: readonly MemoryEntry[] | null | undefined
  /** 这台 DSH 的 MCP 服务清单（停靠条、短卡写 MCP 的状态）；没读到是 `null`。 */
  mcp?: McpCatalog | null | undefined
  workflows?: readonly WorkflowEntry[] | undefined
  /** 预设、模型清单：小机器人的提示里写名字；没读到是 `null`（写 id）。 */
  agents?: HostAgentsResponse | null | undefined
  display: Omit<DisplayEnv, 't'>
  /** Skill 的说明（短卡里的预览、查看框）。 */
  host?: HostAccess | undefined
  desktop?: Desktop | undefined
  /** 切过来之前编辑画布的视口：卡片从编辑时的位置滑过来；`null` = 直接摆好、淡入。 */
  from: Viewport | null
  /** 双击空白：回编辑模式。 */
  onExit(): void
  /** 「看全图」交给外面（缩放条、F 键）。 */
  fitRef: MutableRefObject<(() => void) | null>
  /** 这张图上有哪几种线、小脸（左下角图例只写这些）；图变了才报。 */
  onLegend?: ((keys: readonly ShowLegendKey[]) => void) | undefined
  /** 这一份图摆进视口之后（和编辑画布的同名回调一样，外面据此结束「正在打开」）。 */
  onSettled?: (() => void) | undefined
  /** 正在切回编辑模式（保留给飞回动画读取位置，不占主 `wl-show` 标识与缩放条）。 */
  exiting?: boolean | undefined
  /**
   * 复用仍在 DOM 里的展示画布（从编辑中途切回展示）时，交给外面的连线重长句柄：
   * 传入本次展示卡片滑入的时长，线先收住并在卡片快到位时重新长出，长完再报 `onEntered`。
   */
  enterRef?: MutableRefObject<((flyMs: number) => void) | null> | undefined
  /** 外层容器尺寸（编辑切过来时直接给出，首帧就能算折行布局和初始视口）。 */
  initialSize?: { width: number; height: number } | null | undefined
  /** 首次摆好并准备露面时回调（通知模式切换控制器揭开旧编辑画布）。 */
  onReady?: (() => void) | undefined
  /**
   * 进场放完时回调：首次露面后（从编辑切过来时卡片滑入、连线长出；没有进场就紧跟在 `onReady` 之后），
   * 和每次藏过又露出来、线重新长完之后（模式切换控制器据此卸掉藏着的旧编辑画布）。
   */
  onEntered?: (() => void) | undefined
  /** 当前仅作切走时的退场旧层：冻结让边，避免新模式开侧栏时触发重排与 400 卡重算。 */
  frozen?: boolean | undefined
}

type Offsets = ReadonlyMap<string, { dx: number; dy: number }>

interface GlideState {
  phase: 'a' | 'b'
  delay: number
  offsets: Offsets
}

export function ShowCanvas(props: ShowCanvasProps): React.JSX.Element {
  return (
    <ReactFlowProvider
      initialWidth={props.initialSize?.width}
      initialHeight={props.initialSize?.height}
    >
      <ShowCanvasInner {...props} />
    </ReactFlowProvider>
  )
}

const ShowCanvasInner = memo(function ShowCanvasInner(props: ShowCanvasProps): React.JSX.Element {
  const { t, doc, analysis, pick, run } = props
  const frozenInsetsRef = useRef(props.insets)
  if (props.frozen !== true) frozenInsetsRef.current = props.insets
  const insets = props.frozen === true ? frozenInsetsRef.current : props.insets
  const flow = useReactFlow<FlowNode, FlowEdge>()
  const canvasSession = useCanvasSession()
  const reportReadiness = useCanvasReadiness()
  useCanvasZoomBridge(props.exiting !== true)
  useEffect(() => () => resetCanvasMoving(), [])
  const wrapRef = useRef<HTMLDivElement>(null)
  useWheelZoom({ wrapRef, flow, settle: crisp })
  const dockWidth = useMemo(
    () => dockWidthOf(doc, props.memories, props.answers),
    [doc, props.memories, props.answers],
  )
  const { view, sizeRef: containerSizeRef } = useViewSize(wrapRef, insets, props.initialSize)
  // 看板没选外观时跟着设置：镂空的虚线框画在卡外，悬停虚线要接到框上。
  const look = useDisplayLook()
  const layout = useMemo(
    () =>
      view === null
        ? null
        : cachedShowLayout({
            doc,
            analysis,
            pick,
            dockWidth,
            view,
            look,
            memories: props.memories,
            answers: props.answers,
          }),
    [doc, analysis, pick, dockWidth, view, look, props.memories, props.answers],
  )
  const legendKeys = useMemo(() => (layout === null ? null : showLegendKeys(layout)), [layout])
  const reportLegend = useRef(props.onLegend)
  reportLegend.current = props.onLegend
  // 键一样就不重报：布局重排（换显示类型）不一定换了图例。
  const legendSig = legendKeys?.join() ?? null
  useEffect(() => {
    if (legendKeys !== null) reportLegend.current?.(legendKeys)
  }, [legendSig])
  /** 这一刻画布量出来的大小（和上面比变化用的 `viewRef` 不同，这个是实时的）。 */
  const viewNow = useRef(view)
  viewNow.current = view
  const layoutRef = useRef(layout)
  const docRef = useRef(doc)
  docRef.current = doc
  layoutRef.current = layout

  /** 短卡里指着的资源（短卡收起时它自己报 `null`）。 */
  const [point, setPoint] = useState<ShowPoint | null>(null)
  /** 指针往哪去：从短卡里的一项往旁边的预览挪的路上扫过别的项，不换预览、不收。 */
  const aim = useAim()
  const cardRef = useRef<HTMLDivElement>(null)
  /** 点开的短卡（点步骤、停靠条或键盘走到）；点空白、按 Esc、挪画布才收，指针离开不收。 */
  const [peek, setCard] = useState<CardAt | null>(null)
  const peekRef = useRef(peek)
  peekRef.current = peek
  /** 画着的短卡：收起后多挂一会儿放退场（高亮、键盘走位仍按 `peek`）。 */
  const { shown: card, leaving: cardLeaving } = useLeaving(peek, CARD_EXIT_MS)
  const [skill, setSkill] = useState<string | null>(null)
  const [live, setLive] = useState<string | null>(null)
  /** 换布局时线的先后（先收、卡片滑、再长出来）。 */
  const { fx: lineFx, begin: beginLines, regrow: regrowLines } = useLineStages()
  /** 程序在挪视口（走到下一步、看全图）：这时的移动不收短卡。 */
  const steering = useRef(false)
  /** 这一次拖、缩放开始时的视口：挪得很少（手抖）不算动。 */
  const moveFrom = useRef<Viewport | null>(null)
  /** 正在拖拽画布（已超过 CLICK_SLOP）：关掉场景指针响应并清空悬停态，松手时还原。 */
  const panningRef = useRef(false)
  const clearHoverRef = useRef<(() => void) | null>(null)
  const closeCard = useCallback((): void => setCard(null), [])

  /** 把展示布局摆进画布里的视口：优先读 ResizeObserver 记下的容器尺寸，避免在 useLayoutEffect 里读 clientWidth 逼同步重排。 */
  const fitViewport = useCallback(
    (shown: ShowLayout): Viewport | null => {
      const cached = containerSizeRef.current
      if (cached !== null && cached.width > 0 && cached.height > 0) {
        return computeFitViewport(shown, cached, insets)
      }
      const wrap = wrapRef.current
      if (wrap === null) return null
      return computeFitViewport(
        shown,
        { width: wrap.clientWidth, height: wrap.clientHeight },
        insets,
      )
    },
    [containerSizeRef, insets],
  )

  const fitAll = useCallback((): void => {
    const currentLayout = layoutRef.current
    if (currentLayout === null) return
    const next = fitViewport(currentLayout)
    if (next === null) return
    steering.current = true
    closeCard()
    const duration = REDUCED ? 0 : 320
    if (duration > 0) expectCanvasMove(1000, { flight: true })
    void flow.setViewport(next, duration > 0 ? { duration, ...PAN_TRANSITION } : undefined)
  }, [fitViewport, flow, closeCard])
  props.fitRef.current = fitAll

  // 首次挂载且外层已给出尺寸：直接算出首帧视口与进场位移，ZoomPane 挂载即用 `defaultViewport` 落定，无需二轮重排。
  const [mountFit] = useState<{ key: string; viewport: Viewport } | null>(() => {
    if (layout === null || props.initialSize == null) return null
    const vp = computeFitViewport(layout, props.initialSize, insets)
    return vp === null ? null : { key: props.loadKey, viewport: vp }
  })
  const showCullEnabled = layout !== null && layout.steps.length >= CULL_MIN_NODES
  const initialCullView =
    mountFit !== null && mountFit.key === props.loadKey && props.initialSize != null
      ? { viewport: mountFit.viewport, size: props.initialSize }
      : null
  const cullRegion = useCullRegion(showCullEnabled, initialCullView, props.loadKey)
  const mountAppliedRef = useRef(false)
  const [glide, setGlide] = useState<GlideState | null>(() => {
    if (mountFit === null || layout === null || props.from === null || REDUCED) return null
    return {
      phase: 'a',
      delay: 0,
      offsets: enterOffsets(doc, layout, props.from, mountFit.viewport),
    }
  })

  // 换了一份图：摆进视口；刚从编辑模式切过来时，卡片从编辑位置滑过来。
  const from = useRef(props.from)
  const settled = useRef(props.onSettled)
  settled.current = props.onSettled
  const fitViewportRef = useRef(fitViewport)
  fitViewportRef.current = fitViewport
  const [ready, setReady] = useState(false)
  const readyRef = useRef(ready)
  readyRef.current = ready
  /** 从编辑切过来的进场（线的先后）从什么时候开始；没有进场是 `null`。 */
  const enterStart = useRef<number | null>(null)
  const startEnter = useCallback((): number => {
    enterStart.current = performance.now()
    return beginLines(null, [])
  }, [beginLines])
  // 只在换图时摆一次（依赖只写 loadKey）。
  useEffect(() => {
    if (mountFit !== null && mountFit.key === props.loadKey && !mountAppliedRef.current) {
      mountAppliedRef.current = true
      if (from.current !== null && !REDUCED) startEnter()
      from.current = null
      setReady(true)
      reportReadiness(true, mountFit.viewport.zoom)
      settled.current?.()
      return
    }
    let alive = true
    let tries = 0
    const deadline = performance.now() + PLACE_MAX_MS
    let frame = 0
    const place = (): void => {
      if (!alive) return
      // 画布自己的尺寸得到位：量之前不排无界版。
      if (
        (viewNow.current === null || layoutRef.current === null) &&
        performance.now() < deadline
      ) {
        frame = requestAnimationFrame(place)
        return
      }
      const currentLayout = layoutRef.current
      const next = currentLayout === null ? null : fitViewportRef.current(currentLayout)
      // 视图还没量出尺寸：再等一帧（最多等十帧）。
      if (next === null && tries < 10) {
        tries += 1
        frame = requestAnimationFrame(place)
        return
      }
      const was = from.current
      if (next !== null && currentLayout !== null && was !== null && !REDUCED) {
        const delay = startEnter()
        setGlide({
          phase: 'a',
          delay,
          offsets: enterOffsets(docRef.current, currentLayout, was, next),
        })
      }
      from.current = null
      // 等视口真的写进去再露面：setViewport 落到画布上要一次提交，
      // 先露面那一帧会停在默认视口（100%），看着就是「先摆错、再跳一下」。
      const written = next === null ? Promise.resolve() : flow.setViewport(next)
      void written.then(() => {
        if (!alive) return
        setReady(true)
        reportReadiness(true, next?.zoom ?? flow.getViewport().zoom)
        // 换了一份图（切工作流、切实例）：场景早就露着，新的一份摆好了就揭掉盖着的幕布。
        // 第一次露出来的那回在下面「场景露出来的这次提交」里揭。
        if (readyRef.current) canvasSession.uncover(wrapRef.current?.parentElement)
        settled.current?.()
      })
    }
    frame = requestAnimationFrame(place)
    return () => {
      alive = false
      cancelAnimationFrame(frame)
    }
  }, [props.loadKey, canvasSession, reportReadiness, flow, startEnter, mountFit])
  // 告诉缩放条这份画布摆好了没有（换图时头几帧还停在缺省视口，这时不跟着走）。
  useLayoutEffect(() => {
    reportReadiness(ready, flow.getViewport().zoom)
  }, [ready, flow, reportReadiness])
  const onReadyRef = useRef(props.onReady)
  onReadyRef.current = props.onReady
  const onEnteredRef = useRef(props.onEntered)
  onEnteredRef.current = props.onEntered
  const notifiedReady = useRef(false)
  const enteredTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(enteredTimer.current), [])
  const portalReady = useOptionsStore((state) => state.domNode !== null)
  useLayoutEffect(() => {
    if (!ready || !portalReady) return
    canvasSession.uncover(wrapRef.current?.parentElement)
    if (!notifiedReady.current) {
      notifiedReady.current = true
      onReadyRef.current?.()
      const start = enterStart.current
      const left = start === null ? 0 : Math.max(0, start + ENTER_DONE_MS - performance.now())
      enteredTimer.current = window.setTimeout(() => onEnteredRef.current?.(), left)
    }
  }, [ready, portalReady, canvasSession])

  // 复用仍在 DOM 里的展示画布（编辑中途切回展示）：卡片由外部从编辑实时位置滑入，
  // 这里的线、小牌子先收住，等卡片快到位再按本次飞行时长重新长出，长完再报一次 `onEntered`。
  const triggerEnter = useCallback(
    (flyMs: number): void => {
      window.clearTimeout(enteredTimer.current)
      const left = REDUCED ? 0 : regrowLines(flyMs)
      enteredTimer.current = window.setTimeout(() => onEnteredRef.current?.(), left)
    },
    [regrowLines],
  )
  const enterRef = props.enterRef
  if (enterRef !== undefined) enterRef.current = triggerEnter
  useEffect(() => {
    if (enterRef === undefined) return
    enterRef.current = triggerEnter
    return () => {
      if (enterRef.current === triggerEnter) enterRef.current = null
    }
  }, [enterRef, triggerEnter])

  // 换了显示的类型、开关了说明：整张图的范围变了，重新看全图（新出来的触发、看板不会落在视图外面）。
  // 视口当场换成新的，两份布局里都有的卡片按 `@keyframes showGlideA/B` 从旧的屏幕位置直接滑到新位置。
  const pickRef = useRef(pick)
  /** 上一次渲染的布局（下面 `useLayoutEffect` 的顺序保证：换类型那次拿到的还是换之前的）。 */
  const shownBefore = useRef(layout)
  const keyRef = useRef(props.loadKey)
  useLayoutEffect(() => {
    const before = shownBefore.current
    shownBefore.current = layout
    // 整张图换了（切工作流、切实例，开关可能跟着变）：两份布局对不上，不滑；新图由上面「换了一份图」那段摆。
    if (keyRef.current !== props.loadKey) {
      keyRef.current = props.loadKey
      pickRef.current = pick
      setGlide(null)
      return
    }
    if (pickRef.current === pick) return
    pickRef.current = pick
    if (!ready || before === null || layout === null) return
    const next = fitViewport(layout)
    if (next === null) return
    closeCard()
    const was = flow.getViewport()
    void flow.setViewport(next)
    if (REDUCED) return
    const offsets = glideOffsets(before, layout, was, next)
    if ([...offsets.values()].some((one) => Math.abs(one.dx) >= 0.5 || Math.abs(one.dy) >= 0.5)) {
      // 旧布局的线在旧的屏幕位置上先收回去：画布坐标 = 旧坐标 × k + 位移。
      const k = was.zoom / next.zoom
      // 新布局里画成整条的线自己带着旧路径收回去；其余的（没了的、新布局里断开画的）留着旧线演完。
      const kept = new Set(layout.lines.filter((line) => line.cut === null).map((line) => line.id))
      const ghost =
        before.lines.length === 0
          ? null
          : {
              before,
              k,
              x: (was.x - next.x) / next.zoom,
              y: (was.y - next.y) / next.zoom,
              origin: { x: layout.bounds.x - 40, y: layout.bounds.y - 40 },
            }
      const delay = beginLines(
        ghost,
        before.lines.filter((line) => !kept.has(line.id)),
      )
      setGlide((prev) => ({
        phase: prev?.phase === 'a' ? 'b' : 'a',
        delay,
        offsets,
      }))
    }
  }, [pick, ready, layout, fitViewport, flow, closeCard, beginLines, props.loadKey])

  // 视图变了大小（窗口、两边的面板）：折行跟着重挑，重新看全图。第一次量出来时还没摆，不用看。
  const viewRef = useRef(view)
  useEffect(() => {
    if (viewRef.current === view) return
    viewRef.current = view
    if (ready) fitAll()
  }, [view, ready, fitAll])

  // 图变了、短卡指着的步骤或停靠条没了：收起来。
  useEffect(() => {
    if (layout === null) return
    if (peek !== null && !shows(layout, peek)) closeCard()
    if (live !== null && !layout.boards.some((board) => board.id === live)) setLive(null)
  }, [layout, peek, live, closeCard])

  /**
   * 短卡摆在指着的那张旁边，预览卡摆在短卡外侧：两个都不压住指着的那张。
   * 先看右边放不放得下卡片连预览，再看左边；都不够时卡片挑放得下的一边，预览叠在卡片上下（往远离它的一侧伸）。
   * 拆开的一条预览接在卡片底部，只要放得下卡片。上沿和它对齐，夹在视图里。
   */
  const cardAt = useCallback(
    (id: string, viewport: Viewport): CardAt | null => {
      const wrap = wrapRef.current
      const currentLayout = layoutRef.current
      const step = currentLayout === null ? undefined : boxOf(currentLayout, id)
      if (wrap === null || currentLayout === null || step === undefined) return null
      const z = viewport.zoom
      const right = (step.x + step.w) * z + viewport.x + 12
      const leftEdge = step.x * z + viewport.x - 12
      const min = insets.left + 12
      const limit = wrap.clientWidth - insets.right - 12
      const one = cardItem(docRef.current, currentLayout, id) !== null
      const both = one ? CARD_W : CARD_W + 8 + PREVIEW_W
      let raw: number
      let side: PreviewSide
      if (right + both <= limit) [raw, side] = [right, 'right']
      else if (leftEdge - both >= min) [raw, side] = [leftEdge - CARD_W, 'left']
      else if (right + CARD_W <= limit) [raw, side] = [right, 'stack-right']
      else [raw, side] = [leftEdge - CARD_W, 'stack-left']
      const left = Math.max(min, Math.min(raw, limit - CARD_W))
      const top = Math.max(CARD_TOP, Math.min(step.y * z + viewport.y, wrap.clientHeight - 240))
      // 从卡片挨着步骤、资料的那条边的中点长出来。
      const onRight = side === 'right' || side === 'stack-right'
      const origin = {
        x: onRight ? right - 12 : leftEdge + 12,
        y: (step.y + step.h / 2) * z + viewport.y,
      }
      return { id, kind: 'node', left, top, side, room: wrap.clientHeight - top - 12, origin }
    },
    [insets],
  )

  /** 点一条线：弹它的短卡，摆在这条线的锚点旁边（点线上哪一处都一样）。 */
  const showLineCard = useCallback(
    (id: string): void => {
      const wrap = wrapRef.current
      const currentLayout = layoutRef.current
      const line = currentLayout?.lines.find((one) => one.id === id)
      const anchor = line === undefined ? null : lineAnchor(line)
      if (wrap === null || currentLayout === null || anchor === null) return
      const view = flow.getViewport()
      const screen = { x: anchor.x * view.zoom + view.x, y: anchor.y * view.zoom + view.y }
      const place = placeLineCard(
        { ...anchor, ...screen },
        { w: wrap.clientWidth, h: wrap.clientHeight },
        insets,
        around(currentLayout, line, view),
      )
      setCard({
        id,
        kind: 'line',
        left: place.left,
        top: place.top ?? 0,
        bottom: place.bottom,
        side: 'right',
        lineSide: place.side,
        room: 0,
        origin: screen,
      })
      setLive(null)
      wrap.focus({ preventScroll: true })
    },
    [flow, insets],
  )

  /** 点一张、键盘走到一张：直接弹。 */
  const showCard = useCallback(
    (id: string, viewport: Viewport = flow.getViewport()): void => {
      const at = cardAt(id, viewport)
      if (at === null) return
      setCard(at)
      setLive(null)
      wrapRef.current?.focus({ preventScroll: true })
    },
    [cardAt, flow],
  )

  /** 左右键：走到前一步 / 后一步，把它挪到视图中间（给短卡留出右边）。 */
  const walk = useCallback(
    (dir: 1 | -1): void => {
      const wrap = wrapRef.current
      const shown = layoutRef.current
      if (wrap === null || shown === null || shown.order.length === 0) return
      // 开着的是停靠条：从它停的那一步接着走。
      const from = peek === null ? null : stepOf(shown, peek)
      const index =
        from === null ? (dir === 1 ? -1 : shown.order.length) : shown.order.indexOf(from)
      const id = shown.order[Math.max(0, Math.min(shown.order.length - 1, index + dir))] as string
      const step = shown.steps.find((one) => one.id === id)
      if (step === undefined) return
      const zoom = Math.max(flow.getZoom(), 0.8)
      const usable = wrap.clientWidth - insets.left - insets.right
      const cx = insets.left + usable / 2 - (CARD_W + 12) / 2
      const viewport = crisp({
        x: cx - (step.x + step.w / 2) * zoom,
        y: wrap.clientHeight / 2 - (step.y + step.h / 2) * zoom,
        zoom,
      })
      steering.current = true
      const duration = REDUCED ? 0 : 320
      if (duration > 0) expectCanvasMove()
      void flow.setViewport(viewport, duration > 0 ? { duration, ...PAN_TRANSITION } : undefined)
      showCard(id, viewport)
    },
    [flow, insets, peek, showCard],
  )

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Escape') {
      if (live !== null) setLive(null)
      else if (peek !== null) closeCard()
      else return
      event.stopPropagation()
      return
    }
    // 看板在交互：按键交给看板。
    if (live !== null) return
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      walk(event.key === 'ArrowRight' ? 1 : -1)
    }
  }

  const env = useMemo<DisplayEnv>(() => ({ t, ...props.display }), [t, props.display])
  const onStatus = useCallback(
    (id: string, anchor: Element): void => run?.onStatus(id, anchor),
    [run],
  )
  const onBoardOpen = useCallback(
    (id: string, item: number): void => props.display.open?.(id, item),
    [props.display],
  )
  const onBoard = useCallback(
    (id: string): void => {
      closeCard()
      setLive(id)
    },
    [closeCard],
  )
  /** 点步骤、停靠条、触发卡：直接弹它的短卡；点的就是开着的那一张，收起。 */
  const onPick = useCallback(
    (id: string): void =>
      peekRef.current?.id === id && peekRef.current.kind === 'node' ? closeCard() : showCard(id),
    [showCard, closeCard],
  )
  /** 点线、线上的牌子：弹它的短卡；点的就是开着的那一条，收起。 */
  const onLine = useCallback(
    (id: string): void =>
      peekRef.current?.id === id && peekRef.current.kind === 'line'
        ? closeCard()
        : showLineCard(id),
    [showLineCard, closeCard],
  )
  /** 短卡里打开一项：Skill 看 SKILL.md，其余交给查看框（网址是链接，不走这里）。 */
  const onOpenItem = useCallback(
    (node: string, item: number): void => {
      const found = doc.nodes.find((one) => one.id === node)
      const entry = found !== undefined && isResource(found) ? found.data.items[item] : undefined
      if (entry?.kind === 'skill') setSkill(entry.value.trim())
      else props.display.open?.(node, item)
    },
    [doc, props.display],
  )

  const peekId = peek?.kind === 'node' ? peek.id : null
  const peekLine = peek?.kind === 'line' ? peek.id : null
  const cardLine =
    card?.kind === 'line' && layout !== null
      ? layout.lines.find((line) => line.id === card.id)
      : undefined
  /** 短卡讲的是哪张卡：停靠条讲它所在的资源；只讲一项时（拆开的一条、只有一项的资源组）带上第几项。 */
  const peekDock =
    card === null || layout === null ? undefined : layout.docks.find((dock) => dock.id === card.id)
  const peekItem = card === null || layout === null ? null : cardItem(doc, layout, card.id)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 在这一层收展示画布里的按键（左右键、Esc）
    <div
      ref={wrapRef}
      className={css.wrap}
      tabIndex={-1}
      data-testid={props.exiting ? undefined : 'wl-show'}
      data-ready={(ready && portalReady) || undefined}
      onKeyDown={onKeyDown}
      onPointerMove={aim.track}
      onDoubleClick={(event) => {
        const target = event.target
        if (target instanceof Element && target.classList.contains('react-flow__pane')) {
          props.onExit()
        }
      }}
    >
      <DisplayContext.Provider value={env}>
        <ReactFlow<FlowNode, FlowEdge>
          nodes={NO_NODES}
          edges={NO_EDGES}
          defaultViewport={mountFit?.viewport}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          disableKeyboardA11y
          zoomOnDoubleClick={false}
          zoomOnScroll={false}
          paneDragThreshold={CLICK_SLOP}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
          onPaneClick={() => {
            closeCard()
            setLive(null)
            wrapRef.current?.focus({ preventScroll: true })
          }}
          onMoveStart={(event, view) => {
            moveFrom.current = view
            if (event !== null) setPointerPanning(true)
            setCanvasMoving(true)
          }}
          // 真的动了才收短卡：只按下（点步骤、点空白时画布也会报「开始」）、手抖一两像素不算——
          // 否则点开着的那一张会先淡出、再弹出来。
          onMove={(_event, view) => {
            const from = moveFrom.current
            const still =
              from !== null &&
              from.zoom === view.zoom &&
              Math.hypot(view.x - from.x, view.y - from.y) <= CLICK_SLOP
            if (!steering.current && !still) {
              closeCard()
              if (!panningRef.current) {
                panningRef.current = true
                clearHoverRef.current?.()
              }
            }
          }}
          onMoveEnd={(event, view) => {
            panningRef.current = false
            reportReadiness(true, view.zoom)
            setCanvasMoving(false)
            whenStill(() => {
              const linesLayer = wrapRef.current?.querySelector(`.${css.lines}`) ?? wrapRef.current
              publishZoom(linesLayer, flow.getViewport().zoom)
            })
            steering.current = false
            // 拖、触控板停下来时落在了半像素上（高分屏常见）：挪到最近的整像素（短卡在拖的时候已经收了）。
            // 只管用户手上的（`event` 有值）：程序放的过渡（滚轮缩放、飞到某一步）自己带整像素的目标；
            // 而且过渡被新的一下打断时也会报「停了」，这时再立刻 setViewport 会把正要起步的新过渡一起打断。
            if (event === null) return
            const snapped = crisp(view)
            if (snapped.x !== view.x || snapped.y !== view.y) void flow.setViewport(snapped)
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.6} color="var(--wl-dot)" />
          <ViewportPortal>
            {layout !== null && (
              <ShowScene
                t={t}
                doc={doc}
                layout={layout}
                desc={pick.desc}
                run={run}
                answers={props.answers}
                memories={props.memories}
                mcp={props.mcp ?? null}
                workflows={props.workflows}
                agents={props.agents ?? null}
                peek={peekId}
                peekLine={peekLine}
                point={point}
                live={live}
                enter={glide?.offsets ?? null}
                glidePhase={glide?.phase ?? null}
                glideDelay={glide?.delay ?? 0}
                fx={lineFx}
                cullRegion={cullRegion}
                clearHoverRef={clearHoverRef}
                onStep={onPick}
                onDock={onPick}
                onTrigger={onPick}
                onStatus={onStatus}
                onLine={onLine}
                onBoard={onBoard}
                onBoardOpen={onBoardOpen}
              />
            )}
          </ViewportPortal>
        </ReactFlow>

        {card?.kind === 'line' && cardLine !== undefined && (
          <ShowLineCard
            key={card.id}
            t={t}
            doc={doc}
            line={cardLine}
            memories={props.memories}
            taken={run === undefined ? undefined : run.taken.has(cardLine.id)}
            at={{
              left: card.left,
              top: card.bottom === undefined ? card.top : undefined,
              bottom: card.bottom,
              side: card.lineSide ?? 'below',
            }}
            cardRef={cardRef}
            origin={card.origin}
            leaving={cardLeaving}
          />
        )}
        {card?.kind === 'node' && (
          <ShowCard
            t={t}
            doc={doc}
            id={peekDock?.node ?? card.id}
            item={peekItem}
            run={run?.nodes[card.id]}
            state={props.steps?.[card.id]}
            files={run?.files}
            memories={props.memories}
            answers={props.answers}
            workflows={props.workflows}
            runOrigin={props.runOrigin}
            host={props.host}
            mcp={props.mcp ?? null}
            desktop={props.desktop}
            at={card}
            origin={card.origin}
            side={card.side}
            room={card.room}
            leaving={cardLeaving}
            aim={aim}
            cardRef={cardRef}
            onOpen={onOpenItem}
            onPoint={setPoint}
          />
        )}
      </DisplayContext.Provider>

      {skill !== null && props.host !== undefined && (
        <SkillPreview t={t} host={props.host} name={skill} onClose={() => setSkill(null)} />
      )}

      {layout !== null && layout.steps.length === 0 && (
        <div className={css.empty} data-testid="wl-show-empty">
          <div className={cx(ui.panel, css.emptyCard, ui.rise)}>
            <p className={css.emptyTitle}>{t('show.empty')}</p>
            <p className={css.emptyBody}>{t('show.emptyBody')}</p>
          </div>
        </div>
      )}
    </div>
  )
}, keepFrozenCanvas)

/** 把展示布局摆进给定尺寸的视口（不读 DOM）。 */
function computeFitViewport(
  shown: ShowLayout,
  size: { width: number; height: number },
  insets: { left: number; right: number },
): Viewport | null {
  const b = shown.bounds
  if (size.width === 0 || size.height === 0 || b.w === 0) return null
  const pad = fitPadding(insets)
  return crisp(
    getViewportForBounds(
      { x: b.x, y: b.y, width: b.w, height: b.h },
      size.width,
      size.height,
      MIN_ZOOM,
      FIT_MAX,
      {
        top: `${pad.top}px`,
        right: `${pad.right}px`,
        bottom: `${pad.bottom}px`,
        left: `${pad.left}px`,
      },
    ),
  )
}

/** 视图量化到几像素（拖着改窗口大小时不每一像素都重排）。 */
const VIEW_STEP = 16

function viewFromSize(
  size: { width: number; height: number } | null | undefined,
  insets: { left: number; right: number },
): ShowView | null {
  if (size == null || size.width === 0 || size.height === 0) return null
  const pad = fitPadding(insets)
  const q = (n: number): number => Math.max(VIEW_STEP, Math.round(n / VIEW_STEP) * VIEW_STEP)
  return {
    w: q(size.width - pad.left - pad.right),
    h: q(size.height - pad.top - pad.bottom),
  }
}

/**
 * 摆展示布局用的视图大小：画布去掉看全图时四周让开的边（屏幕像素），跟着窗口、浮层变；
 * 给了 `initialSize` 时在首帧就直接有值（无需 `useLayoutEffect` 同步读 DOM），随后只跟 `ResizeObserver` 更新。
 */
function useViewSize(
  wrapRef: React.RefObject<HTMLDivElement | null>,
  insets: { left: number; right: number },
  initialSize?: { width: number; height: number } | null,
): {
  view: ShowView | null
  sizeRef: React.MutableRefObject<{ width: number; height: number } | null>
} {
  const rawRef = useRef<{ width: number; height: number } | null>(initialSize ?? null)
  const [view, setView] = useState<ShowView | null>(() => viewFromSize(initialSize, insets))
  const { left, right } = insets
  useEffect(() => {
    const apply = (size: { width: number; height: number }): void => {
      if (size.width === 0 || size.height === 0) return
      rawRef.current = size
      const next = viewFromSize(size, { left, right })
      if (next === null) return
      setView((was) => (was !== null && was.w === next.w && was.h === next.h ? was : next))
    }
    if (rawRef.current !== null) apply(rawRef.current)
    const wrap = wrapRef.current
    if (wrap === null) return
    if (typeof ResizeObserver === 'undefined') {
      if (rawRef.current === null) apply({ width: wrap.clientWidth, height: wrap.clientHeight })
      return
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect
      if (rect !== undefined)
        apply({ width: Math.round(rect.width), height: Math.round(rect.height) })
      else apply({ width: wrap.clientWidth, height: wrap.clientHeight })
    })
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [wrapRef, left, right])
  return { view, sizeRef: rawRef }
}

/**
 * 停靠条的短卡只讲一项时是第几项：拆开的一条是它那一项；没拆开、资源组里本来只有一项的也只讲这一项。
 * 其余（步骤、提问、记忆、多项的组）是 `null`。
 */
function cardItem(doc: WorkflowDocument, shown: ShowLayout, id: string): number | null {
  const dock = shown.docks.find((one) => one.id === id)
  if (dock === undefined) return null
  if (dock.item !== null) return dock.item
  const node = doc.nodes.find((one) => one.id === dock.node)
  if (node === undefined || !isResource(node) || node.data.preset?.kind === 'memory') return null
  return node.data.items.length === 1 ? 0 : null
}

/** 线的短卡要躲开的东西，换算成展示画布里的屏幕坐标：这条线本身、各条线上的小字、步骤和资料的框。 */
function around(shown: ShowLayout, line: ShowLine | undefined, view: Viewport): Around {
  const screen = (x: number, y: number): { x: number; y: number } => ({
    x: x * view.zoom + view.x,
    y: y * view.zoom + view.y,
  })
  const boxes = [...shown.steps, ...shown.docks, ...shown.boards, ...shown.triggers].map((box) => ({
    ...screen(box.x, box.y),
    w: box.w * view.zoom,
    h: box.h * view.zoom,
  }))
  const marks = shown.lines.flatMap((one) => {
    if (one.chip === null) return []
    const w = (chipWidth(one) ?? 24) * view.zoom
    const h = 22 * view.zoom
    const at = screen(one.chip.x, one.chip.y)
    return [{ x: at.x - w / 2, y: at.y - h / 2, w, h }]
  })
  const points = line === undefined ? [] : (measurePath(line.path)?.sample(60) ?? [])
  return { boxes, marks, line: points.map((point) => screen(point.x, point.y)) }
}

/** 短卡指着的东西还在不在（图变了、步骤或线没了就收起来）。 */
function shows(shown: ShowLayout, at: CardAt): boolean {
  return at.kind === 'line'
    ? shown.lines.some((line) => line.id === at.id)
    : boxOf(shown, at.id) !== undefined
}

/** 左右键从哪一步接着走：停靠条停在哪一步、一条线从哪一步出发。 */
function stepOf(shown: ShowLayout, at: CardAt): string {
  if (at.kind === 'line') return shown.lines.find((line) => line.id === at.id)?.source ?? at.id
  return shown.docks.find((dock) => dock.id === at.id)?.step ?? at.id
}

/** 一张步骤、停靠条或触发卡在展示布局里的框（能弹短卡的那几样）。 */
function boxOf(shown: ShowLayout, id: string): Box | undefined {
  return (
    shown.steps.find((one) => one.id === id) ??
    shown.docks.find((one) => one.id === id) ??
    shown.triggers.find((one) => one.id === id)
  )
}

/**
 * 换显示类型时的位移：两份布局里都有的块，旧布局在旧视口下的屏幕位置换算到新布局的坐标，减去新位置。
 * 新布局里才有的不在表里，直接淡入。
 */
function glideOffsets(
  before: ShowLayout,
  after: ShowLayout,
  was: Viewport,
  now: Viewport,
): Offsets {
  const boxes = (shown: ShowLayout): (Box & { id: string })[] => [
    ...shown.steps,
    ...shown.boards,
    ...shown.triggers,
    ...shown.docks,
  ]
  const old = new Map(boxes(before).map((box) => [box.id, box]))
  const out = new Map<string, { dx: number; dy: number }>()
  for (const box of boxes(after)) {
    const from = old.get(box.id)
    if (from === undefined) continue
    out.set(box.id, {
      dx: (from.x * was.zoom + was.x - now.x) / now.zoom - box.x,
      dy: (from.y * was.zoom + was.y - now.y) / now.zoom - box.y,
    })
  }
  return out
}

/**
 * 进场位移：每块在编辑画布上的屏幕位置换算到展示画布的坐标，减去展示位置。
 * 编辑画布上没有对应卡片的（入口、线）不在表里，直接淡入。
 */
function enterOffsets(
  doc: WorkflowDocument,
  shown: ShowLayout,
  was: Viewport,
  now: Viewport,
): Offsets {
  const at = new Map(doc.nodes.map((node) => [node.id, node.position]))
  const out = new Map<string, { dx: number; dy: number }>()
  const put = (id: string, x: number, y: number): void => {
    const p = at.get(id)
    if (p === undefined) return
    const sx = p.x * was.zoom + was.x
    const sy = p.y * was.zoom + was.y
    out.set(id, { dx: (sx - now.x) / now.zoom - x, dy: (sy - now.y) / now.zoom - y })
  }
  for (const box of [...shown.steps, ...shown.boards, ...shown.triggers]) put(box.id, box.x, box.y)
  // 拆开的几条都从同一张卡的位置滑出来（按停靠条自己的 id 记位移）。
  for (const dock of shown.docks) {
    const p = at.get(dock.node)
    if (p === undefined) continue
    out.set(dock.id, {
      dx: (p.x * was.zoom + was.x - now.x) / now.zoom - dock.x,
      dy: (p.y * was.zoom + was.y - now.y) / now.zoom - dock.y,
    })
  }
  return out
}
