/**
 * dsh-workflow-lite — 展示模式的速看卡：点一个步骤或一个停靠条，在它旁边列出配置。
 *
 * - 步骤：在做什么、读写什么（藏起来的类型也列全）。
 * - 资料 / 记忆 / 执行前提问：里面每一项是什么（路径、网址、Skill、自定义的开头几行，实例里写没写出来）、
 *   问题的方式与回答，以及哪几步读它、哪几步写它。
 *
 * 底下是去改它（模板：在编辑模式打开）或看详情（实例：右栏）的入口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowPeek
 */

import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey, isInput, isResource, isStep } from '../../../shared/model.ts'
import { edgeKind, nodeIndex, resourceGraph, stepResources } from '../../../shared/resources.ts'
import type {
  InputAnswer,
  InputNode,
  ResourceNode,
  WorkflowDocument,
  WorkflowNode,
} from '../../../shared/types.ts'
import { findMemory } from '../../app/memories.ts'
import type { T } from '../../i18n.ts'
import type { RunNodeDecor } from '../canvas/Canvas.tsx'
import tints from '../faces/kindTint.module.css'
import { RUN_ICON, RUN_TEXT } from '../faces/runFace.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { itemLocation, itemName, KIND_ICON, KIND_LABEL } from '../kit/resourceUi.ts'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import ui from '../kit/ui.module.css'
import { dockFace } from './ShowDockBox.tsx'
import css from './show.module.css'
import { answerText, descOf, labelOf, nodeTitle } from './showText.ts'

/** 速看卡的宽度（摆位时要用）。 */
export const PEEK_W = 300

interface Named {
  id: string
  text: string
  answer?: string
}

export interface ShowPeekProps {
  t: T
  doc: WorkflowDocument
  /** 点开的是哪一张（步骤、资料、提问的节点 id）。 */
  id: string
  /** 点的是资源组拆开的一条：第几项（在清单里标出来）；其余是 `null`。 */
  item: number | null
  run: RunNodeDecor | undefined
  /** 实例里每个文件写没写出来（按资源 id）。 */
  files: Readonly<Record<string, readonly (boolean | null)[]>> | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  at: { left: number; top: number }
  action: string
  onAction(): void
  onClose(): void
}

export function ShowPeek(props: ShowPeekProps): React.JSX.Element | null {
  const node = props.doc.nodes.find((one) => one.id === props.id)
  if (node === undefined) return null
  if (isStep(node)) return <StepPeek {...props} node={node} />
  if (isResource(node) || isInput(node)) return <ItemPeek {...props} node={node} />
  return null
}

/** 一节：左边小标题，右边一列名字。 */
function Section(props: { label: string; list: readonly Named[] }): React.ReactNode {
  if (props.list.length === 0) return null
  return (
    <div className={css.peekRow}>
      <span className={css.peekLabel}>{props.label}</span>
      <span className={css.peekList}>
        {props.list.map((item) => (
          <span key={item.id} className={css.peekItem} data-wl-tip={item.text}>
            {item.text}
            {item.answer !== undefined && item.answer !== '' && (
              <span className={css.peekAnswer}> · {item.answer}</span>
            )}
          </span>
        ))}
      </span>
    </div>
  )
}

/** 速看卡的外壳：标题行（记号、名字、状态、关闭）、正文、底下的入口。 */
function PeekFrame(props: {
  t: T
  title: string
  mark: React.ReactNode
  status?: React.ReactNode
  at: { left: number; top: number }
  action: string
  actionIcon: 'pencil' | 'panel'
  onAction(): void
  onClose(): void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = props
  return (
    <div
      className={cx(ui.panel, css.peek)}
      style={{ left: props.at.left, top: props.at.top, width: PEEK_W }}
      role="dialog"
      aria-label={props.title}
      data-testid="wl-show-peek"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={css.peekHead}>
        {props.mark}
        <span className={css.peekTitle}>{props.title}</span>
        {props.status}
        <button
          type="button"
          className={cx(ui.btn, ui.icon, ui.small)}
          aria-label={t('show.peek.close')}
          data-wl-tip={t('show.peek.close')}
          onClick={props.onClose}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      {props.children}
      <div className={css.peekFoot}>
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.soft)}
          data-testid="wl-show-peek-action"
          onClick={props.onAction}
        >
          <Icon name={props.actionIcon} size={13} />
          {props.action}
        </button>
      </div>
    </div>
  )
}

const actionIcon = (run: boolean): 'pencil' | 'panel' => (run ? 'panel' : 'pencil')

// ─────────────────────────────────────────────────────────────
// 步骤
// ─────────────────────────────────────────────────────────────

interface StepRows {
  asks: Named[]
  reads: Named[]
  writes: Named[]
  memory: Named[]
}

function stepRows(
  doc: WorkflowDocument,
  id: string,
  memories: readonly MemoryEntry[] | null | undefined,
  answers: Readonly<Record<string, InputAnswer>> | undefined,
): StepRows {
  const nodes = nodeIndex(doc)
  const rows: StepRows = { asks: [], reads: [], writes: [], memory: [] }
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

function StepPeek(props: ShowPeekProps & { node: WorkflowNode }): React.JSX.Element | null {
  const { t, doc, node, run } = props
  if (!isStep(node)) return null
  const rows = stepRows(doc, node.id, props.memories, props.answers)
  const desc = descOf(node)
  return (
    <PeekFrame
      t={t}
      title={labelOf(node.id, node.data.label)}
      mark={<StepMark look={lookOf(node.id, node.data)} size={14} />}
      status={
        run !== undefined && (
          <span className={css.peekStatus} data-status={run.status}>
            <Icon name={RUN_ICON[run.status]} size={11} />
            {t(RUN_TEXT[run.status])}
            {run.round > 1 && ` · ${t('run.round').replace('{n}', String(run.round))}`}
          </span>
        )
      }
      at={props.at}
      action={props.action}
      actionIcon={actionIcon(run !== undefined)}
      onAction={props.onAction}
      onClose={props.onClose}
    >
      <p className={css.peekDesc}>{desc === '' ? t('node.noPrompt') : desc}</p>
      <Section label={t('show.peek.asks')} list={rows.asks} />
      <Section label={t('show.peek.reads')} list={rows.reads} />
      <Section label={t('show.peek.writes')} list={rows.writes} />
      <Section label={t('show.peek.memory')} list={rows.memory} />
    </PeekFrame>
  )
}

// ─────────────────────────────────────────────────────────────
// 资料、记忆、执行前提问
// ─────────────────────────────────────────────────────────────

/** 哪几步读它、哪几步写它（按步骤名）。 */
function users(
  doc: WorkflowDocument,
  node: ResourceNode | InputNode,
): { reads: Named[]; writes: Named[] } {
  const nodes = nodeIndex(doc)
  const step = (id: string): Named | null => {
    const one = nodes.get(idKey(id))
    return one !== undefined && isStep(one)
      ? { id: one.id, text: labelOf(one.id, one.data.label) }
      : null
  }
  const named = (ids: readonly string[]): Named[] =>
    [...new Set(ids)].map(step).filter((one): one is Named => one !== null)
  if (isInput(node)) {
    const askers = doc.edges
      .filter((edge) => idKey(edge.source) === idKey(node.id) && edgeKind(nodes, edge) === 'ask')
      .map((edge) => edge.target)
    return { reads: named(askers), writes: [] }
  }
  const info = resourceGraph(doc).get(node.id)
  return {
    reads: named(info?.readers ?? []),
    writes: named(info?.writers.map((writer) => writer.id) ?? []),
  }
}

/** 自定义文字的开头几行（去掉 Markdown 的行首记号）。 */
function excerpt(value: string): string {
  return value
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*(?:#{1,6}|[-*+>])\s+/u, '').trim())
    .filter((line) => line !== '')
    .slice(0, 4)
    .join('\n')
}

function ItemPeek(props: ShowPeekProps & { node: ResourceNode | InputNode }): React.JSX.Element {
  const { t, doc, node } = props
  const used = users(doc, node)
  const kind = isInput(node) ? 'input' : node.data.preset?.kind === 'memory' ? 'memory' : 'resource'
  const face = dockFace(kind, node, props.memories, props.answers?.[node.id])
  const inRun = props.files !== undefined
  let body: React.ReactNode = null
  let desc = ''
  if (isInput(node)) {
    desc = node.data.hint?.trim() ?? ''
    body = (
      <>
        <Section
          label={t('show.peek.way')}
          list={[{ id: 'way', text: t(`input.kind.${node.data.kind ?? 'text'}`) }]}
        />
        <Section
          label={t('show.peek.options')}
          list={(node.data.options ?? []).map((text, i) => ({ id: `o${i}`, text }))}
        />
        <Section
          label={t('show.peek.answer')}
          list={face.answer === '' ? [] : [{ id: 'answer', text: face.answer }]}
        />
      </>
    )
  } else if (kind === 'memory') {
    const preset = node.data.preset
    const entry =
      preset?.kind === 'memory' ? findMemory(props.memories ?? null, preset.memory) : undefined
    desc = entry?.description.trim() ?? node.data.description?.trim() ?? ''
    if (preset?.kind === 'memory') {
      body = (
        <Section
          label={t('show.peek.kind')}
          list={[{ id: 'type', text: t(`mem.type.${preset.type}`) }]}
        />
      )
    }
  } else {
    desc = node.data.description?.trim() ?? ''
    const made = props.files?.[node.id]
    const written = used.writes.length > 0
    body = (
      <ul className={css.peekItems}>
        {node.data.items.map((item, i) => {
          const where = itemLocation(item, undefined, written)
          const sub =
            item.kind === 'text'
              ? excerpt(item.value)
              : where.text !== ''
                ? where.text
                : t(KIND_LABEL[item.kind])
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: 一项的内容可能重复，按位置区分
              key={i}
              className={cx(css.peekEntry, tints.tint)}
              data-kind={item.kind}
              data-on={props.item === i || undefined}
            >
              <span className={css.peekKind}>
                <Icon name={KIND_ICON[item.kind]} size={12} />
              </span>
              <span className={css.peekEntryText}>
                <span className={css.peekEntryName}>
                  {itemName(item) || t(KIND_LABEL[item.kind])}
                </span>
                <span
                  className={css.peekEntrySub}
                  data-mono={where.mono || undefined}
                  data-wl-tip={sub}
                >
                  {sub}
                </span>
              </span>
              {inRun && written && typeof made?.[i] === 'boolean' && (
                <span
                  className={css.peekMade}
                  data-made={made?.[i] === true}
                  data-wl-tip={made?.[i] === true ? t('show.peek.made') : t('show.peek.notMade')}
                >
                  <Icon name={made?.[i] === true ? 'check' : 'clock'} size={11} />
                </span>
              )}
            </li>
          )
        })}
      </ul>
    )
  }
  return (
    <PeekFrame
      t={t}
      title={face.title}
      mark={
        <span className={cx(css.peekKind, tints.tint)} data-kind={face.item ?? kind}>
          <Icon name={face.icon} size={14} />
        </span>
      }
      at={props.at}
      action={props.action}
      actionIcon={actionIcon(inRun)}
      onAction={props.onAction}
      onClose={props.onClose}
    >
      {desc !== '' && <p className={css.peekDesc}>{desc}</p>}
      {body}
      <Section label={t('show.peek.readBy')} list={used.reads} />
      <Section label={t('show.peek.writtenBy')} list={used.writes} />
    </PeekFrame>
  )
}
