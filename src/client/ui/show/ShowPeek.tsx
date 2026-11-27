/**
 * dsh-workflow-lite — 展示模式的速看卡：点一个步骤，在它旁边列出这一步在做什么、读写什么（藏起来的类型也列全），
 * 以及去改它（模板：在编辑模式打开）或看详情（实例：右栏）的入口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowPeek
 */

import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey, isInput, isStep } from '../../../shared/model.ts'
import { edgeKind, nodeIndex, stepResources } from '../../../shared/resources.ts'
import type { InputAnswer, WorkflowDocument } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { RunNodeDecor } from '../canvas/Canvas.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import ui from '../kit/ui.module.css'
import css from './show.module.css'
import { answerText, descOf, labelOf, nodeTitle, STATUS_ICON, STATUS_TEXT } from './showText.ts'

/** 速看卡的宽度（摆位时要用）。 */
export const PEEK_W = 300

interface PeekRows {
  asks: { id: string; text: string; answer: string }[]
  reads: { id: string; text: string }[]
  writes: { id: string; text: string }[]
  memory: { id: string; text: string }[]
}

function rowsOf(
  doc: WorkflowDocument,
  id: string,
  memories: readonly MemoryEntry[] | null | undefined,
  answers: Readonly<Record<string, InputAnswer>> | undefined,
): PeekRows {
  const nodes = nodeIndex(doc)
  const rows: PeekRows = { asks: [], reads: [], writes: [], memory: [] }
  for (const edge of doc.edges) {
    if (idKey(edge.target) !== idKey(id) || edgeKind(nodes, edge) !== 'ask') continue
    const input = nodes.get(idKey(edge.source))
    if (input === undefined || !isInput(input)) continue
    rows.asks.push({
      id: input.id,
      text: nodeTitle(input, memories),
      answer: answerText(answers?.[input.id]),
    })
  }
  const own = stepResources(doc, id)
  for (const { resource } of own.reads) {
    const into = resource.data.preset?.kind === 'memory' ? rows.memory : rows.reads
    into.push({ id: resource.id, text: nodeTitle(resource, memories) })
  }
  for (const { resource } of own.writes) {
    const into = resource.data.preset?.kind === 'memory' ? rows.memory : rows.writes
    into.push({ id: resource.id, text: nodeTitle(resource, memories) })
  }
  return rows
}

export function ShowPeek(props: {
  t: T
  doc: WorkflowDocument
  step: string
  run: RunNodeDecor | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  at: { left: number; top: number }
  action: string
  onAction(): void
  onClose(): void
}): React.JSX.Element | null {
  const { t, doc } = props
  const node = doc.nodes.find((one) => one.id === props.step)
  if (node === undefined || !isStep(node)) return null
  const rows = rowsOf(doc, node.id, props.memories, props.answers)
  const desc = descOf(node)
  const section = (
    label: string,
    list: readonly { id: string; text: string; answer?: string }[],
  ): React.ReactNode =>
    list.length === 0 ? null : (
      <div className={css.peekRow}>
        <span className={css.peekLabel}>{label}</span>
        <span className={css.peekList}>
          {list.map((item) => (
            <span key={item.id} className={css.peekItem} data-tip={item.text}>
              {item.text}
              {item.answer !== undefined && item.answer !== '' && (
                <span className={css.peekAnswer}> · {item.answer}</span>
              )}
            </span>
          ))}
        </span>
      </div>
    )
  return (
    <div
      className={cx(ui.panel, css.peek)}
      style={{ left: props.at.left, top: props.at.top, width: PEEK_W }}
      role="dialog"
      aria-label={labelOf(node.id, node.data.label)}
      data-testid="wl-show-peek"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={css.peekHead}>
        <StepMark look={lookOf(node.id, node.data)} size={14} />
        <span className={css.peekTitle}>{labelOf(node.id, node.data.label)}</span>
        {props.run !== undefined && (
          <span className={css.peekStatus} data-status={props.run.status}>
            <Icon name={STATUS_ICON[props.run.status]} size={11} />
            {t(STATUS_TEXT[props.run.status])}
            {props.run.round > 1 && ` · ${t('run.round').replace('{n}', String(props.run.round))}`}
          </span>
        )}
        <button
          type="button"
          className={cx(ui.btn, ui.icon, ui.small)}
          aria-label={t('show.peek.close')}
          data-tip={t('show.peek.close')}
          onClick={props.onClose}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      <p className={css.peekDesc}>{desc === '' ? t('node.noPrompt') : desc}</p>
      {section(t('show.peek.asks'), rows.asks)}
      {section(t('show.peek.reads'), rows.reads)}
      {section(t('show.peek.writes'), rows.writes)}
      {section(t('show.peek.memory'), rows.memory)}
      <div className={css.peekFoot}>
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.soft)}
          data-testid="wl-show-peek-action"
          onClick={props.onAction}
        >
          <Icon name={props.run === undefined ? 'pencil' : 'panel'} size={13} />
          {props.action}
        </button>
      </div>
    </div>
  )
}
