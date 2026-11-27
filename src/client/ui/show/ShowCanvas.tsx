/**
 * dsh-workflow-lite — 展示模式的画布：只读，步骤排成骨架、其余停靠在步骤上下、看板摆成展台（见 model/showLayout.ts）。
 *
 * - 平移、缩放沿用编辑画布的手势（同一个 React Flow，不交节点给它，画的东西挂在它的视口层里）。
 * - 点步骤、停靠条：旁边弹出速看卡（配置详情）；左右键按步骤先后走一遍；Esc 收起。双击空白回编辑模式（交给外面）。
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
  useReactFlow,
  ViewportPortal,
} from '@xyflow/react'
import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { GraphAnalysis } from '../../../shared/graph.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import type {
  InputAnswer,
  Viewport,
  WorkflowDocument,
  WorkflowEntry,
} from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import {
  type Box,
  type ShowLayout,
  type ShowPick,
  type ShowView,
  showLayout,
} from '../../model/showLayout.ts'
import type { RunDecor } from '../canvas/Canvas.tsx'
import { fitPadding } from '../canvas/hooks/useCanvasGeometry.ts'
import { MAX_ZOOM, MIN_ZOOM, useWheelZoom } from '../canvas/hooks/useWheelZoom.ts'
import type { FlowEdge, FlowNode } from '../canvas/types.ts'
import { DisplayContext, type DisplayEnv } from '../display/displayEnv.ts'
import { cx } from '../kit/cx.ts'
import ui from '../kit/ui.module.css'
import { setCanvasMoving } from '../motion/canvasMoving.ts'
import { dockWidthOf } from './ShowDockBox.tsx'
import { PEEK_W, ShowPeek } from './ShowPeek.tsx'
import { NO_HOVER, type ShowHover, ShowScene } from './ShowScene.tsx'
import css from './show.module.css'

const REDUCED = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
/** 看全图时最多放到多大（再大字发虚、看不全）。 */
const FIT_MAX = 1
const NO_NODES: FlowNode[] = []
const NO_EDGES: FlowEdge[] = []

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
  /** 实例里执行前提问的回答。 */
  answers?: Readonly<Record<string, InputAnswer>> | undefined
  memories?: readonly MemoryEntry[] | null | undefined
  workflows?: readonly WorkflowEntry[] | undefined
  display: Omit<DisplayEnv, 't'>
  /** 切过来之前编辑画布的视口：卡片从编辑时的位置滑过来；`null` = 直接摆好、淡入。 */
  from: Viewport | null
  /** 速看卡上那个按钮的字与动作（模板：在编辑模式打开；实例：查看详情）。 */
  peekAction: string
  onPeekAction(step: string): void
  /** 双击空白：回编辑模式。 */
  onExit(): void
  /** 「看全图」交给外面（缩放条、F 键）。 */
  fitRef: MutableRefObject<(() => void) | null>
  /** 这一份图摆进视口之后（和编辑画布的同名回调一样，外面据此结束「正在打开」）。 */
  onSettled?: (() => void) | undefined
}

type Offsets = ReadonlyMap<string, { dx: number; dy: number }>

export function ShowCanvas(props: ShowCanvasProps): React.JSX.Element {
  const { t, doc, analysis, pick, run, insets } = props
  const flow = useReactFlow<FlowNode, FlowEdge>()
  const wrapRef = useRef<HTMLDivElement>(null)
  useWheelZoom({ wrapRef, flow })
  const dockWidth = useMemo(
    () => dockWidthOf(doc, props.memories, props.answers),
    [t, doc, props.memories, props.answers],
  )
  const view = useViewSize(wrapRef, insets)
  const layout = useMemo(
    () => showLayout(doc, analysis, pick, dockWidth, view ?? undefined),
    [doc, analysis, pick, dockWidth, view],
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const [hover, setHover] = useState<ShowHover>(NO_HOVER)
  const [peek, setPeek] = useState<{ id: string; at: { left: number; top: number } } | null>(null)
  const [live, setLive] = useState<string | null>(null)
  const [enter, setEnter] = useState<Offsets | null>(null)
  /** 程序在挪视口（走到下一步、看全图）：这时的移动不收速看卡。 */
  const steering = useRef(false)

  /** 把展示布局摆进画布里的视口。 */
  const fitViewport = useCallback(
    (shown: ShowLayout): Viewport | null => {
      const wrap = wrapRef.current
      if (wrap === null) return null
      const width = wrap.clientWidth
      const height = wrap.clientHeight
      const b = shown.bounds
      if (width === 0 || height === 0 || b.w === 0) return null
      const pad = fitPadding(insets)
      return getViewportForBounds(
        { x: b.x, y: b.y, width: b.w, height: b.h },
        width,
        height,
        MIN_ZOOM,
        FIT_MAX,
        {
          top: `${pad.top}px`,
          right: `${pad.right}px`,
          bottom: `${pad.bottom}px`,
          left: `${pad.left}px`,
        },
      )
    },
    [insets],
  )

  const fitAll = useCallback((): void => {
    const next = fitViewport(layoutRef.current)
    if (next === null) return
    steering.current = true
    setPeek(null)
    void flow.setViewport(next, { duration: REDUCED ? 0 : 320 })
  }, [fitViewport, flow])
  props.fitRef.current = fitAll

  // 换了一份图：摆进视口；刚从编辑模式切过来时，卡片从编辑位置滑过来。
  // React Flow 挂上之后自己会定一次视口，所以隔一帧再摆（和编辑画布恢复视角一样）；摆好之前整层藏着。
  const from = useRef(props.from)
  const settled = useRef(props.onSettled)
  settled.current = props.onSettled
  const [ready, setReady] = useState(false)
  // 只在换图时摆一次（依赖只写 loadKey）。
  useEffect(() => {
    let tries = 0
    let frame = 0
    const place = (): void => {
      const next = fitViewport(layoutRef.current)
      // 视图还没量出尺寸：再等一帧（最多等十帧）。
      if (next === null && tries < 10) {
        tries += 1
        frame = requestAnimationFrame(place)
        return
      }
      if (next !== null) {
        void flow.setViewport(next)
        const was = from.current
        if (was !== null && !REDUCED) setEnter(enterOffsets(doc, layoutRef.current, was, next))
      }
      from.current = null
      setReady(true)
      settled.current?.()
    }
    frame = requestAnimationFrame(place)
    return () => cancelAnimationFrame(frame)
  }, [props.loadKey])
  useEffect(() => {
    if (enter === null) return
    // 先按编辑位置画一帧，下一帧去掉位移，过渡把它们带到展示位置。
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setEnter(null))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [enter])

  // 换了显示的类型、开关了说明：整张图的范围变了，重新看全图（新出来的触发、看板不会落在视图外面）。
  const pickRef = useRef(pick)
  useEffect(() => {
    if (pickRef.current === pick) return
    pickRef.current = pick
    if (ready) fitAll()
  }, [pick, ready, fitAll])

  // 视图变了大小（窗口、两边的面板）：折行跟着重挑，重新看全图。第一次量出来时还没摆，不用看。
  const viewRef = useRef(view)
  useEffect(() => {
    if (viewRef.current === view) return
    viewRef.current = view
    if (ready) fitAll()
  }, [view, ready, fitAll])

  // 图变了、速看卡指着的步骤或停靠条没了：收起来。
  useEffect(() => {
    if (peek !== null && boxOf(layout, peek.id) === undefined) setPeek(null)
    if (live !== null && !layout.boards.some((board) => board.id === live)) setLive(null)
  }, [layout, peek, live])

  /** 速看卡摆在点开的那张旁边：右边放得下放右边，否则放左边；上沿和它对齐，夹在视图里。 */
  const peekAt = useCallback(
    (id: string, viewport: Viewport): { left: number; top: number } | null => {
      const wrap = wrapRef.current
      const step = boxOf(layoutRef.current, id)
      if (wrap === null || step === undefined) return null
      const z = viewport.zoom
      const right = (step.x + step.w) * z + viewport.x + 12
      const room = wrap.clientWidth - insets.right - 12
      const left = right + PEEK_W <= room ? right : step.x * z + viewport.x - 12 - PEEK_W
      const top = step.y * z + viewport.y
      return {
        left: Math.max(insets.left + 12, Math.min(left, room - PEEK_W)),
        top: Math.max(64, Math.min(top, wrap.clientHeight - 300)),
      }
    },
    [insets],
  )

  const openPeek = useCallback(
    (id: string): void => {
      const at = peekAt(id, flow.getViewport())
      if (at !== null) setPeek({ id, at })
      setLive(null)
      wrapRef.current?.focus({ preventScroll: true })
    },
    [peekAt, flow],
  )

  /** 左右键：走到前一步 / 后一步，把它挪到视图中间（给速看卡留出右边）。 */
  const walk = useCallback(
    (dir: 1 | -1): void => {
      const wrap = wrapRef.current
      const shown = layoutRef.current
      if (wrap === null || shown.order.length === 0) return
      // 开着的是停靠条：从它停的那一步接着走。
      const from =
        peek === null ? null : (shown.docks.find((dock) => dock.id === peek.id)?.step ?? peek.id)
      const index =
        from === null ? (dir === 1 ? -1 : shown.order.length) : shown.order.indexOf(from)
      const id = shown.order[Math.max(0, Math.min(shown.order.length - 1, index + dir))] as string
      const step = shown.steps.find((one) => one.id === id)
      if (step === undefined) return
      const zoom = Math.max(flow.getZoom(), 0.8)
      const usable = wrap.clientWidth - insets.left - insets.right
      const cx = insets.left + usable / 2 - (PEEK_W + 12) / 2
      const viewport = {
        x: cx - (step.x + step.w / 2) * zoom,
        y: wrap.clientHeight / 2 - (step.y + step.h / 2) * zoom,
        zoom,
      }
      steering.current = true
      void flow.setViewport(viewport, { duration: REDUCED ? 0 : 320 })
      const at = peekAt(id, viewport)
      if (at !== null) setPeek({ id, at })
      setLive(null)
    },
    [flow, insets, peek, peekAt],
  )

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Escape') {
      if (live !== null) setLive(null)
      else if (peek !== null) setPeek(null)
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
  const onBoard = useCallback((id: string): void => {
    setPeek(null)
    setLive(id)
  }, [])
  const onStep = useCallback(
    (id: string): void => {
      if (peek?.id === id) setPeek(null)
      else openPeek(id)
    },
    [peek, openPeek],
  )

  const onDock = useCallback(
    (id: string): void => {
      if (peek?.id === id) setPeek(null)
      else openPeek(id)
    },
    [peek, openPeek],
  )

  const peekId = peek === null ? null : peek.id
  /** 速看卡讲的是哪张卡：点的是拆开的一条时是它所在的资源，并标出是第几项。 */
  const peekDock = peek === null ? undefined : layout.docks.find((dock) => dock.id === peek.id)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 在这一层收展示画布里的按键（左右键、Esc）
    <div
      ref={wrapRef}
      className={css.wrap}
      tabIndex={-1}
      data-testid="wl-show"
      data-ready={ready || undefined}
      onKeyDown={onKeyDown}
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
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          disableKeyboardA11y
          zoomOnDoubleClick={false}
          zoomOnScroll={false}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
          onPaneClick={() => {
            setPeek(null)
            setLive(null)
            wrapRef.current?.focus({ preventScroll: true })
          }}
          onMoveStart={() => {
            setCanvasMoving(true)
            if (!steering.current) setPeek(null)
          }}
          onMoveEnd={() => {
            setCanvasMoving(false)
            steering.current = false
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.6} color="var(--wl-dot)" />
          <ViewportPortal>
            <ShowScene
              t={t}
              doc={doc}
              layout={layout}
              desc={pick.desc}
              run={run}
              answers={props.answers}
              memories={props.memories}
              workflows={props.workflows}
              hover={hover}
              peek={peekId}
              live={live}
              enter={enter}
              onHover={setHover}
              onStep={onStep}
              onDock={onDock}
              onStatus={onStatus}
              onBoard={onBoard}
              onBoardOpen={onBoardOpen}
            />
          </ViewportPortal>
        </ReactFlow>
      </DisplayContext.Provider>

      {peek !== null && (
        <ShowPeek
          key={peek.id}
          t={t}
          doc={doc}
          id={peekDock?.node ?? peek.id}
          item={peekDock?.item ?? null}
          run={run?.nodes[peek.id]}
          files={run?.files}
          memories={props.memories}
          answers={props.answers}
          at={peek.at}
          action={props.peekAction}
          onAction={() => props.onPeekAction(peek.id)}
          onClose={() => setPeek(null)}
        />
      )}

      {layout.steps.length === 0 && (
        <div className={css.empty} data-testid="wl-show-empty">
          <div className={cx(ui.panel, css.emptyCard, ui.rise)}>
            <p className={css.emptyTitle}>{t('show.empty')}</p>
            <p className={css.emptyBody}>{t('show.emptyBody')}</p>
          </div>
        </div>
      )}
    </div>
  )
}

/** 视图量化到几像素（拖着改窗口大小时不每一像素都重排）。 */
const VIEW_STEP = 16

/**
 * 摆展示布局用的视图大小：画布去掉看全图时四周让开的边（屏幕像素），跟着窗口、浮层变；
 * 挂上时在绘制前先量一次（第一次摆进视口就按它折行）。还没量出来是 `null`。
 */
function useViewSize(
  wrapRef: React.RefObject<HTMLDivElement | null>,
  insets: { left: number; right: number },
): ShowView | null {
  const [view, setView] = useState<ShowView | null>(null)
  const { left, right } = insets
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (wrap === null) return
    const measure = (): void => {
      const pad = fitPadding({ left, right })
      const q = (n: number): number => Math.max(VIEW_STEP, Math.round(n / VIEW_STEP) * VIEW_STEP)
      const w = q(wrap.clientWidth - pad.left - pad.right)
      const h = q(wrap.clientHeight - pad.top - pad.bottom)
      if (wrap.clientWidth === 0 || wrap.clientHeight === 0) return
      setView((was) => (was !== null && was.w === w && was.h === h ? was : { w, h }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [wrapRef, left, right])
  return view
}

/** 一张步骤或停靠条在展示布局里的框。 */
function boxOf(shown: ShowLayout, id: string): Box | undefined {
  return shown.steps.find((one) => one.id === id) ?? shown.docks.find((one) => one.id === id)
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
