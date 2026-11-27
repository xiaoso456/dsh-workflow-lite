/**
 * dsh-workflow-lite — 展示画布上画的东西：流程线与回边、入口、触发标签、步骤块、停靠条、看板展台、悬停时的虚线。
 *
 * 全部按 {@link ShowLayout} 的画布坐标摆（放在 React Flow 的视口层里，跟着平移缩放）。
 * 悬停、交互只改属性：悬停虚线、高亮预先都画好，平时透明（宿主页面插拔元素要整页重算样式）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowScene
 */

import { memo } from 'react'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource, isStep, isTrigger } from '../../../shared/model.ts'
import type { InputAnswer, WorkflowDocument, WorkflowEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { ShowLayout } from '../../model/showLayout.ts'
import { presentTriggerSource, sourceText } from '../../model/triggerText.ts'
import type { RunDecor } from '../canvas/Canvas.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { ACCESS_COLOR, WHEN_COLOR } from '../kit/lineColors.ts'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import { SwapIcon } from '../motion/swapText.tsx'
import { ShowBoard } from './ShowBoard.tsx'
import { DockBox } from './ShowDockBox.tsx'
import css from './show.module.css'
import { descOf, labelOf, lineText, nodeTitle, STATUS_ICON, STATUS_TEXT } from './showText.ts'

/** 悬停着什么：步骤、停靠条、看板（只改属性，不插拔）。 */
export interface ShowHover {
  step: string | null
  board: string | null
  dock: string | null
}

export const NO_HOVER: ShowHover = { step: null, board: null, dock: null }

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
  /** 速看卡开着的那一张（步骤或停靠条）。 */
  peek: string | null
  /** 正在交互的看板。 */
  live: string | null
  /** 进场：每个块从哪儿滑过来（画布坐标的位移）；`null` = 已经到位。 */
  enter: ReadonlyMap<string, { dx: number; dy: number }> | null
  onHover(hover: ShowHover): void
  onStep(id: string, anchor: HTMLElement): void
  /** 点停靠条：开它的速看卡。 */
  onDock(id: string): void
  onStatus(id: string, anchor: Element): void
  onBoard(id: string): void
  onBoardOpen(id: string, item: number): void
}

export const ShowScene = memo(function ShowScene(props: ShowSceneProps): React.JSX.Element {
  const { t, doc, layout, run, hover } = props
  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  const lit = new Set<string>()
  if (hover.step !== null) {
    lit.add(hover.step)
    for (const link of layout.links) if (link.step === hover.step) lit.add(link.to)
  }
  if (hover.board !== null) {
    lit.add(hover.board)
    for (const link of layout.links) if (link.to === hover.board) lit.add(link.step)
  }
  // 悬停一条停靠条：同一个资源拆出来的几条一起亮，连同停着的那一步和其他用它的步骤。
  const group = new Set<string>()
  if (hover.dock !== null) {
    const node = layout.docks.find((one) => one.id === hover.dock)?.node
    for (const dock of layout.docks) {
      if (dock.node !== node) continue
      group.add(dock.id)
      for (const id of [dock.id, dock.step, ...dock.others]) lit.add(id)
    }
  }
  /** 悬停虚线亮不亮：悬停的步骤连出去的、连到悬停的停靠条（同一组）或看板的。 */
  const linkOn = (link: ShowLayout['links'][number]): boolean =>
    hover.step === link.step || hover.board === link.to || group.has(link.to)
  /** 摆到 (x, y)；进场时先加上从编辑位置过来的位移。 */
  const at = (id: string, x: number, y: number, w: number, h: number): React.CSSProperties => {
    const from = props.enter?.get(id)
    const dx = from?.dx ?? 0
    const dy = from?.dy ?? 0
    return { transform: `translate(${x + dx}px, ${y + dy}px)`, width: w, height: h }
  }
  const b = layout.bounds
  return (
    <div className={css.scene} data-entering={props.enter !== null || undefined}>
      <svg
        className={css.lines}
        style={{ left: b.x - 40, top: b.y - 40, width: b.w + 80, height: b.h + 80 }}
        viewBox={`${b.x - 40} ${b.y - 40} ${b.w + 80} ${b.h + 80}`}
        aria-hidden="true"
      >
        <defs>
          {(['always', 'pass', 'fail', 'custom'] as const).map((kind) => (
            <marker
              key={kind}
              id={`wl-show-arrow-${kind}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path
                d="M1,1.5 L9,5 L1,8.5"
                fill="none"
                stroke={WHEN_COLOR[kind]}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </marker>
          ))}
        </defs>
        {layout.lines.map((line) => {
          const walked = run === undefined || run.taken.has(line.id)
          return (
            <path
              key={line.id}
              className={css.line}
              d={line.path}
              data-back={line.back || undefined}
              data-walked={walked}
              data-lit={
                hover.step !== null && (line.source === hover.step || line.target === hover.step)
              }
              style={{ stroke: WHEN_COLOR[line.when] }}
              markerEnd={`url(#wl-show-arrow-${line.when})`}
            />
          )
        })}
        {layout.entries.map((entry) => (
          <g key={entry.step} className={css.entry}>
            <line x1={entry.x + 5} y1={entry.y} x2={entry.x + 52} y2={entry.y} />
            <circle cx={entry.x} cy={entry.y} r={5} />
          </g>
        ))}
      </svg>

      {layout.lines.map((line) => {
        if (line.chip === null) return null
        const text = lineText(t, line)
        if (text === '') return null
        const round = line.back ? (run?.nodes[line.target]?.round ?? 0) : 0
        return (
          <span
            key={`chip-${line.id}`}
            className={css.chip}
            style={{
              transform: `translate(${line.chip.x}px, ${line.chip.y}px) translate(-50%, -50%)`,
              color: WHEN_COLOR[line.when],
            }}
            data-walked={run === undefined || run.taken.has(line.id)}
            data-wl-tip={text}
          >
            {line.back && <Icon name="loop" size={11} />}
            <span className={css.chipText}>{text}</span>
            {round > 1 && (
              <span className={css.chipRound}>{t('run.round').replace('{n}', String(round))}</span>
            )}
          </span>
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
            className={cx(css.box, css.trigger)}
            style={at(box.id, box.x, box.y, box.w, box.h)}
            data-on={on}
            data-wl-tip={`${nodeTitle(node, null)} · ${on ? t('show.trigger.on') : t('show.trigger.off')}`}
            data-testid="wl-show-trigger"
            data-box={box.id}
          >
            <span className={css.triggerDot} />
            <Icon name="bolt" size={12} />
            <span className={css.triggerName}>{nodeTitle(node, null)}</span>
            <span className={css.triggerBrief}>{brief}</span>
          </div>
        )
      })}

      {layout.docks.map((dock) => (
        <DockBox
          key={dock.id}
          t={t}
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
        const desc = props.desc ? descOf(node) : ''
        const marks = step.marks
        return (
          <div
            key={step.id}
            role="button"
            tabIndex={-1}
            className={cx(css.box, css.step)}
            style={at(step.id, step.x, step.y, step.w, step.h)}
            data-step={step.id}
            data-lit={lit.has(step.id)}
            data-peek={props.peek === step.id}
            data-run={state?.status}
            data-mark={state?.mark}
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
            <StepMark look={lookOf(node.id, node.data)} size={14} className={css.stepMark} />
            <span className={css.stepText}>
              <span className={css.stepTitle}>{labelOf(node.id, node.data.label)}</span>
              {props.desc && <span className={css.stepDesc}>{desc}</span>}
            </span>
            {(marks.memory || marks.files > 0) && (
              <span className={css.marks}>
                {marks.memory && (
                  <span
                    className={css.mark}
                    data-wl-tip={t('show.mark.memory')}
                    style={{ color: 'var(--wl-memory)' }}
                  >
                    <Icon name="memory" size={12} />
                  </span>
                )}
                {marks.files > 0 && (
                  <span
                    className={css.mark}
                    data-wl-tip={t('show.mark.files').replace('{n}', String(marks.files))}
                    style={{ color: 'var(--wl-file)' }}
                  >
                    <Icon name="file" size={12} />
                    {marks.files}
                  </span>
                )}
              </span>
            )}
            {state !== undefined && (
              <button
                type="button"
                className={css.status}
                data-status={state.status}
                data-edited={state.edited || undefined}
                data-wl-tip={
                  state.round > 1
                    ? `${t(STATUS_TEXT[state.status])} · ${t('run.round').replace('{n}', String(state.round))}`
                    : t(STATUS_TEXT[state.status])
                }
                aria-label={t(STATUS_TEXT[state.status])}
                aria-haspopup="menu"
                data-testid="wl-show-status"
                onClick={(event) => {
                  event.stopPropagation()
                  props.onStatus(step.id, event.currentTarget)
                }}
              >
                <SwapIcon name={STATUS_ICON[state.status]} size={12} />
              </button>
            )}
            {state !== undefined && state.status === 'running' && state.round > 1 && (
              <span className={css.round}>
                {t('run.round').replace('{n}', String(state.round))}
              </span>
            )}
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
        {layout.links.map((link) => (
          <path
            key={link.id}
            className={css.link}
            d={link.path}
            data-on={linkOn(link)}
            style={{
              stroke: link.access === 'board' ? 'var(--wl-accent)' : ACCESS_COLOR[link.access],
            }}
          />
        ))}
      </svg>
    </div>
  )
})
