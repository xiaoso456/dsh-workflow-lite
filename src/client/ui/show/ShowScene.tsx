/**
 * dsh-workflow-lite — 展示画布上画的东西：流程线与回边（换排的大回环断开画）、入口、触发标签、步骤块、停靠条、
 * 看板展台、悬停时的虚线。线和编辑画布同一副样子：实心箭头，活起来（悬停、实例里通往正在执行的步骤）时
 * 描粗、垫光晕、跑光带。
 *
 * 全部按 {@link ShowLayout} 的画布坐标摆（放在 React Flow 的视口层里，跟着平移缩放）。
 * 悬停、交互只改属性：悬停虚线、高亮预先都画好，平时透明（宿主页面插拔元素要整页重算样式）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowScene
 */

import { memo, useId, useMemo, useState } from 'react'
import type { StepColor } from '../../../shared/appearance.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource, isStep, isTrigger } from '../../../shared/model.ts'
import type { NodeStatus } from '../../../shared/runState.ts'
import type { InputAnswer, WorkflowDocument, WorkflowEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import { markParts } from '../../model/showLanes.ts'
import { SHOW_GEO, type ShowLayout, type ShowLine } from '../../model/showLayout.ts'
import { presentTriggerSource, sourceText } from '../../model/triggerText.ts'
import type { RunDecor } from '../canvas/Canvas.tsx'
import face from '../faces/card.module.css'
import { FlowArrowDefs } from '../faces/FlowArrows.tsx'
import { FlowStreaks } from '../faces/FlowStreaks.tsx'
import { LabelLayer } from '../faces/LabelLayer.tsx'
import lineFace from '../faces/line.module.css'
import { RunChip } from '../faces/RunChip.tsx'
import { RUN_TEXT } from '../faces/runFace.ts'
import { tintStyle } from '../faces/tint.ts'
import { tipWhenCut } from '../kit/cutTip.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import { FadeRing } from '../motion/marks.tsx'
import tone from '../trigger/stateTone.module.css'
import { TriggerMark } from '../trigger/TriggerMark.tsx'
import { growable, type LinePaint, linePaint, linkColor, tintedBy } from './linePaint.ts'
import { ShowBoard } from './ShowBoard.tsx'
import { ShowCutLine } from './ShowCutLine.tsx'
import { DockBox } from './ShowDockBox.tsx'
import { ShowLineMark } from './ShowLineMark.tsx'
import css from './show.module.css'
import { chipText, descOf, labelOf, nodeTitle } from './showText.ts'
import type { LineFx } from './useLineStages.ts'

/** 步骤卡的描边层：运行中 / 失败 / 等待用户各一色（和编辑画布的步骤卡一样）。 */
function ringOf(status: NodeStatus | undefined): string | undefined {
  return status === 'running' || status === 'failed' || status === 'waiting' ? status : undefined
}

/** 悬停着什么：步骤、停靠条、看板、断开画的线（只改属性，不插拔）。 */
export interface ShowHover {
  step: string | null
  board: string | null
  dock: string | null
  line: string | null
}

export const NO_HOVER: ShowHover = { step: null, board: null, dock: null, line: null }

/** 短卡里指着的资源：节点 id，指着的是其中一项时带上第几项（整个资源是 `null`）。 */
export interface ShowPoint {
  node: string
  item: number | null
}

export interface ShowSceneProps {
  t: T
  doc: WorkflowDocument
  layout: ShowLayout
  desc: boolean
  run: RunDecor | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  memories: readonly MemoryEntry[] | null | undefined
  /** 工作流目录（接续触发写上游的名字）。 */
  workflows: readonly WorkflowEntry[] | undefined
  hover: ShowHover
  /** 短卡开着的那一张（步骤或停靠条）。 */
  peek: string | null
  /** 短卡开着的那条线。 */
  peekLine: string | null
  /** 短卡里指着的资源：画布上把它亮出来。 */
  point: ShowPoint | null
  /** 正在交互的看板。 */
  live: string | null
  /** 进场：每个块从哪儿滑过来（画布坐标的位移）；`null` = 已经到位。 */
  enter: ReadonlyMap<string, { dx: number; dy: number }> | null
  /** 换布局时线的先后（先收、再长）。 */
  fx: LineFx
  onHover(hover: ShowHover): void
  onStep(id: string, anchor: HTMLElement): void
  /** 点停靠条：直接弹它的短卡。 */
  onDock(id: string): void
  onStatus(id: string, anchor: Element): void
  /** 点一条线或线上的牌子：弹它的短卡，`at` 是点的位置（屏幕坐标）；点的是牌子时 `gap` 是牌子的半宽（卡片不压住它）。 */
  onLine(id: string, at: { x: number; y: number; gap?: number }): void
  onBoard(id: string): void
  onBoardOpen(id: string, item: number): void
}

export const ShowScene = memo(function ShowScene(props: ShowSceneProps): React.JSX.Element {
  const { t, doc, layout, run, hover } = props
  // 遮罩 id 放进 url(#…) 里：只留字母数字。
  const maskBase = `wl-show${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  /** 步骤的颜色（线跟着出发那一步的颜色）。 */
  const colorOf = (id: string): StepColor | undefined => {
    const node = byId.get(id)
    return node !== undefined && isStep(node) ? lookOf(node.id, node.data).color : undefined
  }
  const paintOf = (line: ShowLine): LinePaint => linePaint(line, colorOf(line.source))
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
  const lineHover = (id: string) => (on: boolean) =>
    props.onHover(on ? { ...NO_HOVER, line: id } : NO_HOVER)
  /** 线上能点的地方（线身的宽判定区、牌子）：弹这条线的短卡。 */
  const lineClick = (id: string) => (event: React.MouseEvent) => {
    event.stopPropagation()
    // 牌子（HTML 元素）：以它的中心为准，卡片摆在它旁边；线身（SVG）按点的位置，键盘按下没有位置时也用中心。
    const box = event.currentTarget.getBoundingClientRect()
    const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    if (event.currentTarget instanceof HTMLElement) {
      props.onLine(id, { ...center, gap: box.width / 2 + 8 })
    } else {
      props.onLine(id, event.detail === 0 ? center : { x: event.clientX, y: event.clientY })
    }
  }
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
  const linkOn = (link: ShowLayout['links'][number]): boolean =>
    hover.step === link.step ||
    hover.board === link.to ||
    group.has(link.to) ||
    (pointed.has(link.to) && link.step === props.peek)
  /**
   * 摆到 (x, y)；进场时先加上从编辑位置过来的位移。
   * 位置、尺寸取整：排版里按一半居中的会落在半像素上，1px 的描边就跨两个像素、糊成两道浅线。
   */
  const at = (id: string, x: number, y: number, w: number, h: number): React.CSSProperties => {
    const from = props.enter?.get(id)
    const dx = Math.round(x + (from?.dx ?? 0))
    const dy = Math.round(y + (from?.dy ?? 0))
    return { transform: `translate(${dx}px, ${dy}px)`, width: Math.round(w), height: Math.round(h) }
  }
  const b = layout.bounds
  /** 不断开画的线（断开画的自己带遮罩）。 */
  const plain = layout.lines.filter((line) => line.cut === null)
  /** 步骤在第几列：线从哪一列起，就按几列错开着长。 */
  const columnOf = new Map(layout.steps.map((step) => [step.id, step.column]))
  /** 换布局之前每条线画在哪（同一条线的 id 不变）；没有的是这次才有的线。 */
  const oldDrawn = useMemo(
    () => new Map(props.fx.before?.lines.map((line) => [line.id, line.drawn])),
    [props.fx.before],
  )
  /** 一条不断开的线：光晕 + 本体。`old` 是它换布局之前的路径；`leaving` 是新布局里已经没有、只为演完收回去才留着的。 */
  const drawLine = (
    line: ShowLine,
    old: string | undefined,
    leaving = false,
  ): React.JSX.Element => {
    const walked = run === undefined || run.taken.has(line.id)
    const { color, arrow } = paintOf(line)
    return (
      <g
        key={leaving ? `gone-${line.id}` : line.id}
        className={css.line}
        data-walked={walked}
        style={{ '--wl-i': Math.min(columnOf.get(line.source) ?? 0, 6) } as React.CSSProperties}
      >
        <path
          className={cx(lineFace.halo, css.lineHalo)}
          d={line.drawn}
          data-active={lineActive(line)}
          style={{ stroke: color }}
        />
        <path
          className={cx(
            lineFace.flow,
            line.back && lineFace.back,
            line.orderOnly && lineFace.orderOnly,
            css.line,
          )}
          d={line.drawn}
          pathLength={growable(line) ? 1 : undefined}
          data-grow={growable(line) || undefined}
          data-back={line.back || undefined}
          data-lit={lineLit(line)}
          data-fresh={old === undefined || undefined}
          data-leaving={leaving || undefined}
          style={
            {
              stroke: color,
              '--wl-d-old': old === undefined ? undefined : `path("${old}")`,
            } as React.CSSProperties
          }
          markerEnd={arrow}
        />
        {!leaving && (
          // biome-ignore lint/a11y/noStaticElementInteractions: 线身上的宽判定区，键盘走线上的牌子和步骤
          <path
            className={css.lineHit}
            d={line.drawn}
            onPointerEnter={() => lineHover(line.id)(true)}
            onPointerLeave={() => lineHover(line.id)(false)}
            onClick={lineClick(line.id)}
          />
        )}
      </g>
    )
  }
  return (
    <div
      ref={props.fx.attach}
      className={css.scene}
      data-entering={props.enter !== null || undefined}
    >
      <svg
        className={css.lines}
        style={{ left: b.x - 40, top: b.y - 40, width: b.w + 80, height: b.h + 80 }}
        viewBox={`${b.x - 40} ${b.y - 40} ${b.w + 80} ${b.h + 80}`}
        aria-hidden="true"
      >
        <FlowArrowDefs />
        {layout.lines.map((line, index) => {
          if (line.cut === null) return null
          const walked = run === undefined || run.taken.has(line.id)
          return (
            <ShowCutLine
              key={line.id}
              line={line}
              cut={line.cut}
              maskId={`${maskBase}-cut-${index}`}
              paint={paintOf(line)}
              area={{ x: b.x - 40, y: b.y - 40, w: b.w + 80, h: b.h + 80 }}
              walked={walked}
              lit={lineLit(line)}
              active={lineActive(line)}
              open={lineLit(line)}
              onHover={lineHover(line.id)}
              onClick={lineClick(line.id)}
            />
          )
        })}
        {/* 换布局时线的先后（useLineStages.ts）：线上带着旧布局的路径，`retract` 阶段改画旧路径；新布局里没有的线留着演完。 */}
        <g className={css.lineGroup}>
          {plain.map((line) => drawLine(line, oldDrawn.get(line.id)))}
          {props.fx.leaving.map((line) => drawLine(line, line.drawn, true))}
        </g>
        {layout.triggers.map((trigger) =>
          trigger.feed === '' ? null : (
            <path key={`feed-${trigger.id}`} className={css.feed} d={trigger.feed} />
          ),
        )}
        {layout.entries.map((entry) => (
          <g key={entry.step} className={css.entry}>
            <line x1={entry.x + 5} y1={entry.y} x2={entry.x + SHOW_GEO.entry} y2={entry.y} />
            <circle cx={entry.x} cy={entry.y} r={5} />
          </g>
        ))}
      </svg>

      {/* 光带：线活起来才挂上（断开画的线补上中段以后才跑）；只管先后的线不跑（什么都不交）。 */}
      <div ref={setStreakLayer} className={css.streakLayer} />
      <LabelLayer.Provider value={streakLayer}>
        {layout.lines.map((line) => (
          <FlowStreaks
            key={`streak-${line.id}`}
            path={line.path}
            color={paintOf(line).color}
            active={!line.orderOnly && lineActive(line) && (line.cut === null || lineLit(line))}
          />
        ))}
      </LabelLayer.Provider>

      {layout.lines.map((line) => {
        if (line.chip === null) return null
        const text = chipText(t, line)
        const round = line.back ? (run?.nodes[line.target]?.round ?? 0) : 0
        const parts = markParts(line)
        const open = line.id === hover.line || line.id === props.peekLine
        // 只有交接气泡（没条件、没名字、不回头）：平时不画，悬停这条线（或它的短卡开着）才弹出来。
        const bubbleOnly = line.note !== undefined && text === '' && !line.back
        const fold = bubbleOnly ? (open ? 'shown' : 'hidden') : undefined
        return (
          <ShowLineMark
            key={`chip-${line.id}`}
            className={css.chip}
            style={
              {
                translate: `calc(${line.chip.x}px - 50%) calc(${line.chip.y}px - 50%)`,
                '--wl-chip': paintOf(line).color,
              } as React.CSSProperties
            }
            face={parts.face}
            text={text}
            fold={parts.fold}
            back={line.back}
            note={line.note !== undefined}
            open={open}
            selected={line.id === props.peekLine}
            round={round > 1 ? t('run.round').replace('{n}', String(round)) : undefined}
            // 折着的字悬停就展开，不用再弹提示。
            tip={text === '' || parts.fold ? undefined : text}
            attrs={{
              'data-walked': run === undefined || run.taken.has(line.id),
              'data-fold': fold,
              'data-testid': 'wl-show-chip',
              'data-line': line.id,
            }}
            onHover={lineHover(line.id)}
            onClick={lineClick(line.id)}
          />
        )
      })}

      {layout.triggers.map((box) => {
        const node = byId.get(box.id)
        if (node === undefined || !isTrigger(node)) return null
        const brief = sourceText(t, presentTriggerSource(node.data.source, props.workflows))
        const on = node.data.enabled === true
        return (
          <div
            key={box.id}
            className={cx(css.box, face.card, css.trigger)}
            style={at(box.id, box.x, box.y, box.w, box.h)}
            data-on={on}
            data-testid="wl-show-trigger"
            data-box={box.id}
          >
            {/* 和编辑画布的触发卡同一副样子：触发源的图标块、名字、开关状态的小标，下面一行是怎么触发。 */}
            <div className={face.head}>
              <TriggerMark kind={node.data.source.kind} />
              <span
                className={face.title}
                onPointerOverCapture={(event) =>
                  tipWhenCut(event.currentTarget, event.currentTarget, nodeTitle(node, null))
                }
              >
                {nodeTitle(node, null)}
              </span>
              <span className={cx(tone.pill, tone.tone)} data-tone={on ? 'armed' : 'off'}>
                <span className={tone.dot} aria-hidden="true" />
                {on ? t('show.trigger.on') : t('show.trigger.off')}
              </span>
            </div>
            <p className={cx(face.body, css.stepDesc)} data-wl-tip={brief}>
              {brief}
            </p>
          </div>
        )
      })}

      {layout.wide !== null && (
        <div
          className={css.wideBox}
          style={{
            transform: `translate(${layout.wide.x}px, ${layout.wide.y}px)`,
            width: layout.wide.w,
            height: layout.wide.h,
          }}
          data-testid="wl-show-wide"
        >
          <span className={css.wideLabel}>{t('show.wide')}</span>
        </div>
      )}

      {layout.docks.map((dock) => (
        <DockBox
          key={dock.id}
          dock={dock}
          node={byId.get(dock.node)}
          memories={props.memories}
          answer={props.answers?.[dock.node]}
          made={run?.files[dock.node]}
          lit={lit.has(dock.id)}
          peek={props.peek === dock.id}
          style={at(dock.id, dock.x, dock.y, dock.w, dock.h)}
          onHover={(on) => props.onHover(on ? { ...NO_HOVER, dock: dock.id } : NO_HOVER)}
          onOpen={() => props.onDock(dock.id)}
        />
      ))}

      {layout.steps.map((step) => {
        const node = byId.get(step.id)
        if (node === undefined || !isStep(node)) return null
        const state = run?.nodes[step.id]
        const marks = step.marks
        const title = labelOf(node.id, node.data.label)
        const look = lookOf(node.id, node.data)
        return (
          <div
            key={step.id}
            role="button"
            tabIndex={-1}
            className={cx(css.box, face.card, css.step)}
            style={{ ...at(step.id, step.x, step.y, step.w, step.h), ...tintStyle(look.color) }}
            data-step={step.id}
            data-lit={lit.has(step.id)}
            data-peek={props.peek === step.id}
            data-out-lit={outLit.has(step.id) || undefined}
            data-run={state?.status}
            data-testid="wl-show-step"
            data-box={step.id}
            onPointerEnter={() => props.onHover({ ...NO_HOVER, step: step.id })}
            onPointerLeave={() => props.onHover(NO_HOVER)}
            onClick={(event) => {
              event.stopPropagation()
              props.onStep(step.id, event.currentTarget)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              props.onStep(step.id, event.currentTarget)
            }}
          >
            {/* 运行态的描边和执行位置的外圈：和编辑画布的步骤卡同一套。 */}
            <FadeRing ring={ringOf(state?.status)} className={face.ring} />
            <FadeRing ring={state?.mark} className={face.markRing} />
            <span className={css.num} data-testid="wl-show-step-num">
              <svg className={css.numShape} aria-hidden="true">
                <path className={css.numFill} />
                <path className={css.numEdge} />
              </svg>
              {step.num}
            </span>
            {tails.has(step.id) && (
              <>
                <span className={css.numTail} data-walked={tails.get(step.id)} aria-hidden="true" />
                <span
                  className={css.numJoint}
                  data-walked={tails.get(step.id)}
                  aria-hidden="true"
                />
              </>
            )}
            <div className={cx(face.head, css.stepHead)}>
              <StepMark look={look} />
              {/* 名字被省略时不另弹提示：悬停弹出的短卡里写全。 */}
              <span className={face.title}>{title}</span>
              {(marks.memory || marks.files > 0) && (
                <span className={css.marks}>
                  {marks.memory && (
                    <span
                      className={css.mark}
                      role="img"
                      aria-label={t('show.mark.memory')}
                      style={{ color: 'var(--wl-memory)' }}
                    >
                      <Icon name="memory" size={12} />
                    </span>
                  )}
                  {marks.files > 0 && (
                    <span
                      className={css.mark}
                      role="img"
                      aria-label={t('show.mark.files').replace('{n}', String(marks.files))}
                      style={{ color: 'var(--wl-kind-file)' }}
                    >
                      <Icon name="file" size={12} />
                      {marks.files}
                    </span>
                  )}
                </span>
              )}
              {state !== undefined && (
                <RunChip
                  status={state.status}
                  label={t(RUN_TEXT[state.status])}
                  round={
                    state.round > 1 ? t('run.round').replace('{n}', String(state.round)) : undefined
                  }
                  rounds={state.round}
                  edited={state.edited}
                  place="dot"
                  testId="wl-show-status"
                  onOpen={(anchor) => props.onStatus(step.id, anchor)}
                />
              )}
            </div>
            {props.desc && <p className={cx(face.body, css.stepDesc)}>{descOf(node)}</p>}
          </div>
        )
      })}

      {layout.boards.map((board) => {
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
            lit={lit.has(board.id)}
            live={props.live === board.id}
            style={at(board.id, board.x, board.y, board.w, board.h)}
            onHover={(on) => props.onHover(on ? { ...NO_HOVER, board: board.id } : NO_HOVER)}
            onClick={() => props.onBoard(board.id)}
            onOpen={() => props.onBoardOpen(board.id, board.display.item)}
          />
        )
      })}

      {/* 悬停虚线画在所有块上面：从停靠条、步骤之间穿过去时不被盖住。 */}
      <svg
        className={cx(css.lines, css.links)}
        style={{ left: b.x - 40, top: b.y - 40, width: b.w + 80, height: b.h + 80 }}
        viewBox={`${b.x - 40} ${b.y - 40} ${b.w + 80} ${b.h + 80}`}
        aria-hidden="true"
      >
        {/* 悬停的虚线：顺着东西流动的方向长出来（读：资料 → 步骤；产出：步骤 → 资料），移开时从流入的一头沿着线收回去。每条线自己一块遮罩（共用一块的话，长到一条时旁边
            挤在一起的几条也会露出一截）；只改属性，不插拔元素。 */}
        {layout.links.map((link, index) => {
          const on = linkOn(link)
          const mask = `${maskBase}-link-${index}`
          return (
            <g key={link.id} style={{ '--wl-reach': link.reach } as React.CSSProperties}>
              <mask
                id={mask}
                maskUnits="userSpaceOnUse"
                x={b.x - 40}
                y={b.y - 40}
                width={b.w + 80}
                height={b.h + 80}
              >
                <path className={css.linkReveal} d={link.path} pathLength={1} data-on={on} />
              </mask>
              <path
                className={css.link}
                d={link.path}
                data-on={on}
                mask={`url(#${mask})`}
                style={{ stroke: linkColor(link.access) }}
              />
            </g>
          )
        })}
      </svg>
    </div>
  )
})
