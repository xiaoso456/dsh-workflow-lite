/**
 * dsh-workflow-lite — 展示画布上画的东西：流程线与回边（换排的大回环断开画）、入口、触发卡（多了框在流程上方）、步骤块、停靠条、
 * 看板展台、悬停时的虚线。线和编辑画布同一副样子：实心箭头，活起来（悬停、实例里通往正在执行的步骤）时
 * 描粗、垫光晕、跑光带。
 *
 * 全部按 {@link ShowLayout} 的画布坐标摆（放在 React Flow 的视口层里，跟着平移缩放）。
 * 悬停、交互只改属性：悬停虚线、高亮预先都画好，平时透明（宿主页面插拔元素要整页重算样式）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowScene
 */

import {
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { StepColor } from '../../../shared/appearance.ts'
import type { McpCatalog } from '../../../shared/mcp/catalog.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource, isStep, isTrigger } from '../../../shared/model.ts'
import type {
  InputAnswer,
  WorkflowDocument,
  WorkflowEntry,
  WorkflowNode,
} from '../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import type { T } from '../../i18n.ts'
import type { Viewbox } from '../../model/cull.ts'
import { executorTip } from '../../model/executorTip.ts'
import { type McpStatusView, mcpItemView } from '../../model/mcpStatus.ts'
import { cullShowLayout, type ShowCullPins } from '../../model/showCull.ts'
import { markParts } from '../../model/showLanes.ts'
import { SHOW_GEO, type ShowLayout, type ShowLine } from '../../model/showLayout.ts'
import type { RunDecor } from '../canvas/Canvas.tsx'
import { FlowArrowDefs } from '../faces/FlowArrows.tsx'
import { FlowStreaks } from '../faces/FlowStreaks.tsx'
import { LabelLayer } from '../faces/LabelLayer.tsx'
import { prewarmStreakPool } from '../faces/streakPool.ts'
import { cx } from '../kit/cx.ts'
import { lookOf } from '../kit/StepMark.tsx'
import { isCanvasMoving } from '../motion/canvasMoving.ts'
import { type LinePaint, linePaint, tintedBy } from './linePaint.ts'
import { ShowBoard } from './ShowBoard.tsx'
import { ShowCutLine } from './ShowCutLine.tsx'
import { DockBox } from './ShowDockBox.tsx'
import { ShowFlowLine } from './ShowFlowLine.tsx'
import { ShowLineMark } from './ShowLineMark.tsx'
import { ShowLinkPool } from './ShowLinkPool.tsx'
import { ShowStep } from './ShowStep.tsx'
import { ShowTrigger } from './ShowTrigger.tsx'
import { ShowTriggerBand } from './ShowTriggerBand.tsx'
import css from './show.module.css'
import { NO_HOVER, type ShowHover } from './showHover.ts'
import { chipText } from './showText.ts'
import type { LineFx } from './useLineStages.ts'

export { NO_HOVER, type ShowHover } from './showHover.ts'

/** 短卡里指着的资源：节点 id，指着的是其中一项时带上第几项（整个资源是 `null`）。 */
export interface ShowPoint {
  node: string
  item: number | null
}

/** 一条停靠条是一项 MCP 服务时，它在这台 DSH 上的状态；整组（多项）、别的种类、说不准是 `null`。 */
function dockMcp(
  t: T,
  catalog: McpCatalog | null,
  node: WorkflowNode | undefined,
  item: number | null,
): McpStatusView | null {
  if (node === undefined || !isResource(node)) return null
  const piece = item ?? (node.data.items.length === 1 ? 0 : null)
  const entry = piece === null ? undefined : node.data.items[piece]
  return entry?.kind === 'mcp' ? mcpItemView(t, catalog, entry.value) : null
}

export interface ShowSceneProps {
  t: T
  doc: WorkflowDocument
  layout: ShowLayout
  desc: boolean
  run: RunDecor | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  memories: readonly MemoryEntry[] | null | undefined
  /** 这台 DSH 的 MCP 服务清单（MCP 那几条用不上时淡一些）；没读到是 `null`。 */
  mcp: McpCatalog | null
  /** 工作流目录（接续触发写上游的名字）。 */
  workflows: readonly WorkflowEntry[] | undefined
  /** 预设、模型清单：小机器人的提示里写名字；没读到是 `null`。 */
  agents: HostAgentsResponse | null
  /** 短卡开着的那一张（步骤、停靠条或触发卡）。 */
  peek: string | null
  /** 短卡开着的那条线。 */
  peekLine: string | null
  /** 短卡里指着的资源：画布上把它亮出来。 */
  point: ShowPoint | null
  /** 正在交互的看板。 */
  live: string | null
  /** 进场：每个块从哪儿滑过来（画布坐标的位移）；`null` = 不滑（新图淡入）。 */
  enter: ReadonlyMap<string, { dx: number; dy: number }> | null
  /** 滑动关键帧阶段（`'a' | 'b'` 交替触发 CSS `@keyframes`，无需二次渲染）。 */
  glidePhase: 'a' | 'b' | null
  /** 滑动起步延迟（毫秒，重排时先等旧线收起）。 */
  glideDelay: number
  /** 换布局时线的先后（先收、再长）。 */
  fx: LineFx
  /** 大图放大时只挂视口附近的块与线；`null` 表示全挂。 */
  cullRegion?: Viewbox | null | undefined
  /** 画布开始拖动时由外面清空悬停态，避免拖行中触发悬停重渲染。 */
  clearHoverRef?: MutableRefObject<(() => void) | null> | undefined
  onStep(id: string, anchor: HTMLElement): void
  /** 点停靠条：直接弹它的短卡。 */
  onDock(id: string): void
  /** 点触发卡：弹它的短卡。 */
  onTrigger(id: string): void
  onStatus(id: string, anchor: Element): void
  /** 点一条线或线上的牌子：弹它的短卡（卡片摆在固定的地方）。 */
  onLine(id: string): void
  onBoard(id: string): void
  onBoardOpen(id: string, item: number): void
}

function stepColor(byId: ReadonlyMap<string, WorkflowNode>, id: string): StepColor | undefined {
  const node = byId.get(id)
  return node !== undefined && isStep(node) ? lookOf(node.id, node.data).color : undefined
}

/**
 * 同一类展示元素在图之间复用 DOM 槽位：同 id 保留原槽，消失的 id 释放，新 id 取最小空槽。
 * 只给内容完全由 props 决定、没有跨图动画状态的元素用；宿主的一次插拔会触发整页样式重算。
 */
function useSlots(items: readonly { id: string }[]): ReadonlyMap<string, number> {
  const previousRef = useRef<ReadonlyMap<string, number>>(new Map())
  const slots = useMemo(() => {
    const previous = previousRef.current
    const map = new Map<string, number>()
    const used = new Set<number>()
    for (const item of items) {
      const slot = previous.get(item.id)
      if (slot === undefined) continue
      map.set(item.id, slot)
      used.add(slot)
    }
    let next = 0
    for (const item of items) {
      if (map.has(item.id)) continue
      while (used.has(next)) next += 1
      map.set(item.id, next)
      used.add(next)
    }
    return map
  }, [items])
  useLayoutEffect(() => {
    previousRef.current = slots
  }, [slots])
  return slots
}

const EMPTY_IDS: ReadonlySet<string> = new Set()

/**
 * 悬停的状态放在这一层：指针在块、线上扫过时只有这一层和里面真的变了的块重渲染，
 * 外面的画布（短卡、视口）和没亮起、没熄灭的块都不动。
 */
export const ShowScene = memo(function ShowScene(props: ShowSceneProps): React.JSX.Element {
  const [hover, setHover] = useState<ShowHover>(NO_HOVER)
  const onHover = useCallback((next: ShowHover): void => {
    if (isCanvasMoving()) return
    setHover(next)
  }, [])
  const clearHover = useCallback((): void => {
    setHover((prev) => (prev === NO_HOVER ? prev : NO_HOVER))
  }, [])
  const { clearHoverRef } = props
  useEffect(() => {
    if (clearHoverRef === undefined) return
    clearHoverRef.current = clearHover
    return () => {
      if (clearHoverRef.current === clearHover) clearHoverRef.current = null
    }
  }, [clearHoverRef, clearHover])
  return <Scene {...props} hover={hover} onHover={onHover} />
})

const Scene = memo(function Scene(
  props: ShowSceneProps & { hover: ShowHover; onHover(hover: ShowHover): void },
): React.JSX.Element {
  const { t, doc, layout, run, hover } = props
  // 遮罩 id 放进 url(#…) 里：只留字母数字。
  const maskBase = `wl-show${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const byId = useMemo(() => new Map(doc.nodes.map((node) => [node.id, node])), [doc])
  /** 步骤的颜色（线跟着出发那一步的颜色）。 */
  const colorOf = (id: string): StepColor | undefined => stepColor(byId, id)
  /** 每条线的颜色和箭头：对象在图不变时保持同一个，线才能不跟着悬停重渲染。 */
  const paints = useMemo(
    () =>
      new Map(layout.lines.map((line) => [line.id, linePaint(line, stepColor(byId, line.source))])),
    [byId, layout],
  )
  const paintOf = (line: ShowLine): LinePaint => paints.get(line.id) ?? linePaint(line, undefined)
  /** 接出去的线跟着自己颜色的步骤：序号角片顺着描边接到线头上；实例里线都没走到时跟着一起淡。 */
  const tails = new Map<string, boolean>()
  for (const line of layout.lines) {
    if (!tintedBy(line, colorOf(line.source))) continue
    const walked = run === undefined || run.taken.has(line.id)
    tails.set(line.source, (tails.get(line.source) ?? false) || walked)
  }
  const lit = new Set<string>()
  // 悬停断开画的线：两头的步骤一起亮。
  for (const line of layout.lines) {
    if (line.id !== hover.line && line.id !== props.peekLine) continue
    lit.add(line.source)
    lit.add(line.target)
  }
  /** 线描粗：悬停的步骤连着的、悬停的断线本身。 */
  const lineLit = (line: ShowLine): boolean =>
    line.id === hover.line ||
    line.id === props.peekLine ||
    (hover.step !== null && (line.source === hover.step || line.target === hover.step))
  /** 线活起来（描粗、光晕、光带）：亮着的，或实例里通往正在执行的步骤（走过的）。 */
  const lineActive = (line: ShowLine): boolean =>
    lineLit(line) ||
    (run?.taken.has(line.id) === true && run.nodes[line.target]?.status === 'running')
  /** 接出去的、跟着自己颜色的线描粗了的步骤：序号角片的底边跟着线的下沿往下挪。 */
  const outLit = new Set(
    layout.lines
      .filter((line) => tintedBy(line, colorOf(line.source)) && lineLit(line))
      .map((line) => line.source),
  )
  /** 光带挂的那一层（和编辑画布的标签层一样，画布坐标）。 */
  const [streakLayer, setStreakLayer] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (streakLayer !== null) prewarmStreakPool(streakLayer)
  }, [streakLayer])
  // 触发卡的短卡开着：它连到入口的线（顶带里是整组那根）和第一步一起亮。
  const peekTrigger =
    props.peek !== null && layout.triggers.some((box) => box.id === props.peek) ? props.peek : null
  const firstStep = layout.entries[0]?.step
  if (peekTrigger !== null && firstStep !== undefined) lit.add(firstStep)
  if (hover.step !== null) {
    lit.add(hover.step)
    for (const link of layout.links) if (link.step === hover.step) lit.add(link.to)
  }
  if (hover.board !== null) {
    lit.add(hover.board)
    for (const link of layout.links) if (link.to === hover.board) lit.add(link.step)
  }
  // 悬停一条停靠条：它亮，连同停着的那一步和其他用它的步骤；资源组拆开时只亮指着的那一项，不带同组的其他几条。
  const group = new Set<string>()
  if (hover.dock !== null) {
    const hovered = layout.docks.find((one) => one.id === hover.dock)
    for (const dock of layout.docks) {
      if (dock.node !== hovered?.node || (hovered.item !== null && dock.item !== hovered.item)) {
        continue
      }
      group.add(dock.id)
      for (const id of [dock.id, dock.step, ...dock.others]) lit.add(id)
    }
  }
  // 短卡里指着一个资源：它的停靠条（拆开的只亮指着的那一项）或看板亮起来，从短卡那一步连过去的虚线也亮。
  const pointed = new Set<string>()
  const point = props.point
  if (point !== null) {
    for (const dock of layout.docks) {
      if (dock.node !== point.node) continue
      if (point.item === null || dock.item === null || dock.item === point.item)
        pointed.add(dock.id)
    }
    for (const board of layout.boards) if (board.id === point.node) pointed.add(board.id)
    for (const id of pointed) lit.add(id)
  }
  /** 悬停虚线亮不亮：悬停的步骤连出去的、连到悬停的停靠条（同一组）或看板的、短卡那一步连到它里面指着的资源的。 */
  const hasLinkActivity =
    hover.step !== null ||
    hover.board !== null ||
    group.size > 0 ||
    (pointed.size > 0 && props.peek !== null)
  const activeLinkIds = useMemo<ReadonlySet<string>>(() => {
    if (!hasLinkActivity) return EMPTY_IDS
    const next = new Set<string>()
    for (const link of layout.links) {
      if (
        hover.step === link.step ||
        hover.board === link.to ||
        group.has(link.to) ||
        (pointed.has(link.to) && link.step === props.peek)
      ) {
        next.add(link.id)
      }
    }
    return next
  }, [hasLinkActivity, layout, hover.step, hover.board, hover.dock, props.peek, props.point])
  const cullPins = useMemo<ShowCullPins>(() => {
    const steps = new Set<string>()
    const docks = new Set<string>()
    const boards = new Set<string>()
    const triggers = new Set<string>()
    const lines = new Set<string>()
    if (props.peek !== null) {
      steps.add(props.peek)
      docks.add(props.peek)
      triggers.add(props.peek)
    }
    if (props.peekLine !== null) lines.add(props.peekLine)
    if (props.live !== null) boards.add(props.live)
    if (hover.step !== null) steps.add(hover.step)
    if (hover.dock !== null) docks.add(hover.dock)
    if (hover.board !== null) boards.add(hover.board)
    if (hover.line !== null) lines.add(hover.line)
    return { steps, docks, boards, triggers, lines }
  }, [props.peek, props.peekLine, props.live, hover])
  const visible = useMemo(
    () => cullShowLayout(layout, props.cullRegion ?? null, cullPins),
    [layout, props.cullRegion, cullPins],
  )
  const b = layout.bounds
  const area = useMemo(() => ({ x: b.x - 40, y: b.y - 40, w: b.w + 80, h: b.h + 80 }), [b])
  /** 不断开画的线（断开画的自己带遮罩）。 */
  const plain = visible.lines.filter((line) => line.cut === null)
  /** 步骤在第几列：线从哪一列起，就按几列错开着长。 */
  const columnOf = useMemo(
    () => new Map(layout.steps.map((step) => [step.id, step.column])),
    [layout.steps],
  )
  /** 换布局之前每条线画在哪（同一条线的 id 不变；断开画的只剩两头，收回去从断开处起）；没有的是这次才有的线。 */
  const oldDrawn = useMemo(
    () => new Map(props.fx.before?.lines.map((line) => [line.id, line.cut?.retract ?? line.drawn])),
    [props.fx.before],
  )
  /** 换布局之前断开画的线（旧路径只有两头）。 */
  const oldStub = useMemo(
    () => new Set(props.fx.before?.lines.filter((line) => line.cut !== null).map((l) => l.id)),
    [props.fx.before],
  )
  const lineSlots = useSlots(visible.lines)
  const dockSlots = useSlots(visible.docks)
  const triggerSlots = useSlots(visible.triggers)
  /** 顶带框上数各状态几个用的触发卡（图不变时保持同一个数组，框不跟着悬停重渲染）。 */
  const triggerNodes = useMemo(
    () =>
      layout.triggers.flatMap((box) => {
        const node = byId.get(box.id)
        return node !== undefined && isTrigger(node) ? [node] : []
      }),
    [byId, layout.triggers],
  )
  /** 一条不断开的线。`old` 是它换布局之前的路径；`leaving` 是新布局里已经没有、只为演完收回去才留着的。 */
  const drawLine = (
    line: ShowLine,
    old: string | undefined,
    stub: boolean,
    leaving = false,
  ): React.JSX.Element => {
    const { color, arrow } = paintOf(line)
    return (
      <ShowFlowLine
        key={leaving ? `gone-${line.id}` : `line-${lineSlots.get(line.id) ?? line.id}`}
        line={line}
        color={color}
        arrow={arrow}
        column={columnOf.get(line.source) ?? 0}
        old={old}
        stub={stub}
        leaving={leaving}
        walked={run === undefined || run.taken.has(line.id)}
        lit={lineLit(line)}
        active={lineActive(line)}
        onHover={props.onHover}
        onLine={props.onLine}
      />
    )
  }
  return (
    <div
      ref={props.fx.attach}
      className={css.scene}
      data-glide={props.glidePhase ?? undefined}
      style={
        props.glideDelay > 0
          ? ({ '--wl-glide-delay': `${props.glideDelay}ms` } as React.CSSProperties)
          : undefined
      }
    >
      <svg
        className={css.lines}
        style={{ left: b.x - 40, top: b.y - 40, width: b.w + 80, height: b.h + 80 }}
        viewBox={`${b.x - 40} ${b.y - 40} ${b.w + 80} ${b.h + 80}`}
        aria-hidden="true"
      >
        <FlowArrowDefs />
        {visible.lines.map((line) => {
          if (line.cut === null) return null
          const slot = lineSlots.get(line.id) ?? line.id
          const walked = run === undefined || run.taken.has(line.id)
          return (
            <ShowCutLine
              key={`cut-${slot}`}
              line={line}
              cut={line.cut}
              maskId={`${maskBase}-cut-${slot}`}
              paint={paintOf(line)}
              area={area}
              walked={walked}
              lit={lineLit(line)}
              active={lineActive(line)}
              // 换排回环始终展开：折叠成「只画两头」会被当成「线没连上」（用户反馈）。
              // 悬停仍会加粗/垫光晕，只是中段不再藏起来。
              open
              onHover={props.onHover}
              onLine={props.onLine}
            />
          )
        })}
        {/* 换布局时线的先后（useLineStages.ts）：线上带着旧布局的路径，`retract` 阶段改画旧路径；新布局里没有的线留着演完。 */}
        <g className={css.lineGroup}>
          {plain.map((line) => drawLine(line, oldDrawn.get(line.id), oldStub.has(line.id)))}
          {props.fx.leaving.map((line) =>
            drawLine(line, line.cut?.retract ?? line.drawn, line.cut !== null, true),
          )}
        </g>
        {visible.triggers.map((trigger) =>
          trigger.feed === '' ? null : (
            <path
              key={`feed-${triggerSlots.get(trigger.id) ?? trigger.id}`}
              className={css.feed}
              d={trigger.feed}
              data-lit={trigger.id === peekTrigger}
            />
          ),
        )}
        {visible.triggerBand !== null && visible.triggerBand.feed !== '' && (
          <path className={css.feed} d={visible.triggerBand.feed} data-lit={peekTrigger !== null} />
        )}
        {visible.entries.map((entry) => (
          <g key={entry.step} className={css.entry}>
            <line x1={entry.x + 5} y1={entry.y} x2={entry.x + SHOW_GEO.entry} y2={entry.y} />
            <circle cx={entry.x} cy={entry.y} r={5} />
          </g>
        ))}
      </svg>

      {/* 光带：线活起来才借槽位（断开画的线补上中段以后才跑）；只管先后的线不跑（什么都不交）。 */}
      <div ref={setStreakLayer} className={css.streakLayer} />
      <LabelLayer.Provider value={streakLayer}>
        {visible.lines.map((line) => (
          <FlowStreaks
            key={`streak-${line.id}`}
            path={line.path}
            color={paintOf(line).color}
            active={!line.orderOnly && lineActive(line) && (line.cut === null || lineLit(line))}
          />
        ))}
      </LabelLayer.Provider>

      {visible.lines.map((line) => {
        if (line.chip === null) return null
        const text = chipText(t, line)
        const round = line.back ? (run?.nodes[line.target]?.round ?? 0) : 0
        const parts = markParts(line)
        return (
          <ShowLineMark
            key={`chip-${lineSlots.get(line.id) ?? line.id}`}
            line={line}
            color={paintOf(line).color}
            walked={run === undefined || run.taken.has(line.id)}
            face={parts.face}
            text={text}
            fold={parts.fold}
            back={line.back}
            note={line.note !== undefined}
            open={line.id === hover.line || line.id === props.peekLine}
            selected={line.id === props.peekLine}
            round={round > 1 ? t('run.round').replace('{n}', String(round)) : undefined}
            // 折着的字悬停就展开，不用再弹提示。
            tip={text === '' || parts.fold ? undefined : text}
            onHover={props.onHover}
            onLine={props.onLine}
          />
        )
      })}

      {visible.triggers.map((box) => {
        const node = byId.get(box.id)
        if (node === undefined || !isTrigger(node)) return null
        return (
          <ShowTrigger
            key={`trigger-${triggerSlots.get(box.id) ?? box.id}`}
            t={t}
            box={box}
            node={node}
            workflows={props.workflows}
            from={props.enter?.get(box.id)}
            peek={props.peek === box.id}
            onOpen={props.onTrigger}
          />
        )
      })}

      {visible.triggerBand !== null && (
        <ShowTriggerBand t={t} box={visible.triggerBand.box} nodes={triggerNodes} />
      )}

      {visible.wide !== null && (
        <div
          className={css.groupBox}
          style={{
            transform: `translate(${visible.wide.x}px, ${visible.wide.y}px)`,
            width: visible.wide.w,
            height: visible.wide.h,
          }}
          data-testid="wl-show-wide"
        >
          <span className={css.groupLabel}>{t('show.wide')}</span>
        </div>
      )}

      {visible.docks.map((dock) => {
        const node = byId.get(dock.node)
        const mcp = dockMcp(t, props.mcp, node, dock.item)
        return (
          <DockBox
            key={`dock-${dockSlots.get(dock.id) ?? dock.id}`}
            dock={dock}
            node={node}
            memories={props.memories}
            answer={props.answers?.[dock.node]}
            made={run?.files[dock.node]}
            mcpTone={mcp?.tone}
            mcpText={mcp?.text}
            lit={lit.has(dock.id)}
            peek={props.peek === dock.id}
            from={props.enter?.get(dock.id)}
            onHover={props.onHover}
            onOpen={props.onDock}
          />
        )
      })}

      {visible.steps.map((step) => {
        const node = byId.get(step.id)
        if (node === undefined || !isStep(node)) return null
        return (
          <ShowStep
            key={step.id}
            t={t}
            step={step}
            node={node}
            state={run?.nodes[step.id]}
            desc={props.desc}
            lit={lit.has(step.id)}
            peek={props.peek === step.id}
            outLit={outLit.has(step.id)}
            tail={tails.get(step.id)}
            executor={step.marks.executor ? executorTip(t, props.agents, node.data, false) : null}
            from={props.enter?.get(step.id)}
            onHover={props.onHover}
            onStep={props.onStep}
            onStatus={props.onStatus}
          />
        )
      })}

      {visible.boards.map((board) => {
        const node = byId.get(board.id)
        if (node === undefined || !isResource(node)) return null
        const item = node.data.items[board.display.item]
        if (item === undefined) return null
        const writer = board.step === null ? undefined : byId.get(board.step)
        return (
          <ShowBoard
            key={board.id}
            t={t}
            board={board}
            node={node}
            item={item}
            writer={writer !== undefined && isStep(writer) ? writer : null}
            writing={board.writers.some((id) => run?.nodes[id]?.status === 'running')}
            made={run?.files[board.id]?.[board.display.item] ?? null}
            lit={lit.has(board.id)}
            live={props.live === board.id}
            from={props.enter?.get(board.id)}
            onHover={props.onHover}
            onClick={props.onBoard}
            onOpen={props.onBoardOpen}
          />
        )
      })}

      {/* 悬停虚线画在所有块上面：从停靠条、步骤之间穿过去时不被盖住；大图走复用槽位池。 */}
      <svg
        className={cx(css.lines, css.links)}
        style={{ left: b.x - 40, top: b.y - 40, width: b.w + 80, height: b.h + 80 }}
        viewBox={`${b.x - 40} ${b.y - 40} ${b.w + 80} ${b.h + 80}`}
        aria-hidden="true"
      >
        <ShowLinkPool
          links={layout.links}
          activeIds={activeLinkIds}
          maskBase={maskBase}
          area={area}
        />
      </svg>
    </div>
  )
})
