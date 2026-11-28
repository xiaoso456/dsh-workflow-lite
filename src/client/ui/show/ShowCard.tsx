/**
 * dsh-workflow-lite — 展示模式的悬停卡片：指着步骤、停靠条弹出一张短卡，是什么、在什么状态、连着谁一眼看完。
 *
 * 一张卡分几区，区与区之间一条线：标题行 → 内容区 → 底部「连着谁」。
 * - 步骤：实例里的结果（失败原因或摘要，下面一行用时、轮次）、提示词；底部读、写、问、记忆。
 * - 资源：一项一行（图标、名字、一个最要紧的信息，实例里写没写出来）；底部谁读、谁写。
 * - 资源组拆开的一条：只讲这一项（名字、位置），标出属于哪个资源组和组的说明，旁边直接弹它的预览。
 * - 执行前提问：选项（回答了的标出来）；底部谁问。记忆：说明；底部谁读、谁写。
 *
 * 长文字（提示词、摘要、失败原因）和右栏同一块：只露两行，点它或小眼睛弹窗看全文。
 * 指着卡里的一项或一个小签，旁边弹它的内容预览（{@link ShowItemPreview}）；点它打开完整的查看框，网址直接在浏览器开。
 * 预览弹着时，离开那一项不收（往预览挪的路上会经过空白和别的项）：往预览去的路上扫过别的项不换，停在哪一项才换成哪一项；
 * 离开整张卡（连同预览）才收。
 * 卡片只给看，不放编辑入口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowCard
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey, isInput, isResource, isStep } from '../../../shared/model.ts'
import { edgeKind, nodeIndex, resourceGraph, stepResources } from '../../../shared/resources.ts'
import type { NodeRunState } from '../../../shared/runState.ts'
import type {
  InputAnswer,
  InputNode,
  ResourceItem,
  ResourceNode,
  StepNode,
  WorkflowDocument,
} from '../../../shared/types.ts'
import type { Desktop } from '../../app/desktop.ts'
import type { HostAccess } from '../../app/host.ts'
import { findMemory } from '../../app/memories.ts'
import type { T } from '../../i18n.ts'
import { durationText } from '../../model/time.ts'
import type { RunNodeDecor } from '../canvas/Canvas.tsx'
import tints from '../faces/kindTint.module.css'
import { RUN_ICON, RUN_TEXT } from '../faces/runFace.ts'
import { PreviewCard } from '../files/PreviewCard.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { itemLocation, itemName, KIND_ICON, KIND_LABEL } from '../kit/resourceUi.ts'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import ui from '../kit/ui.module.css'
import { dockFace } from './ShowDockBox.tsx'
import { hasPreview, PREVIEW_W, ShowItemPreview } from './ShowItemPreview.tsx'
import css from './showCard.module.css'
import { answerText, labelOf, nodeTitle } from './showText.ts'
import type { Aim } from './useAim.ts'
import { useHoverIntent } from './useHoverIntent.ts'

/** 短卡的宽度（摆位时要用）。 */
export const CARD_W = 272
/** 卡片上沿最高到哪（让开顶栏）。 */
export const CARD_TOP = 64
/** 卡片和预览之间的缝。 */
const GAP = 8
/** 预览框大约多高（标题行 + 内容区），摆位时不让它出视图。 */
const PREVIEW_H = 254

/** 内容预览的时机：比短卡快些（已经在卡里了）。 */
const PREVIEW_TIMING = { open: 200, close: 200, warm: 400 }

/**
 * 内容预览摆在短卡哪儿：`right` / `left` 是挨着卡片的那一侧；两边都放不下时叠在卡片下面（下面不够就上面），
 * `stack-right` 往右伸（卡片在指着的那张右边）、`stack-left` 往左伸。都不压住指着的那张。
 */
export type PreviewSide = 'left' | 'right' | 'stack-right' | 'stack-left'

/** 卡里的一项预览：哪个资源的第几项，摆在多高（相对卡片顶边）。 */
interface PreviewAt {
  node: string
  item: number
  top: number
}

export interface ShowCardProps {
  t: T
  doc: WorkflowDocument
  /** 讲的是哪一张（步骤、资源、提问的节点 id）。 */
  id: string
  /** 指着的是资源组拆开的一条：第几项（卡片只讲这一项）；其余是 `null`。 */
  item: number | null
  run: RunNodeDecor | undefined
  /** 实例里这一步的运行记录（摘要、失败原因、起止时间）。 */
  state: NodeRunState | undefined
  /** 实例里每个文件写没写出来（按资源 id）。 */
  files: Readonly<Record<string, readonly (boolean | null)[]>> | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  host: HostAccess | undefined
  desktop: Desktop | undefined
  /** 卡片左上角（相对展示画布）；卡片太高、底下放不下时自己往上挪。 */
  at: { left: number; top: number }
  /** 预览弹在哪儿。 */
  side: PreviewSide
  /** 卡片顶边往下还有多少地方（预览不出视图）。 */
  room: number
  /** 指针往哪去（展示画布记着）：往预览去的路上不换预览。 */
  aim: Aim
  /** 卡片本身（展示画布据此判断指针是不是在往卡片去）。 */
  cardRef: React.RefObject<HTMLDivElement>
  /** 指针进了卡片（连同预览）：留住。 */
  onHold(): void
  /** 指针离开卡片：过一会儿收起。 */
  onLeave(): void
  /** 打开某个资源的某一项（查看框）。 */
  onOpen(node: string, item: number): void
}

export function ShowCard(props: ShowCardProps): React.JSX.Element | null {
  const node = props.doc.nodes.find((one) => one.id === props.id)
  const seat = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const preview = useHoverIntent<PreviewAt>(PREVIEW_TIMING, () =>
    props.aim.toward(previewRef.current?.getBoundingClientRect()),
  )
  // 底下放不下整张卡：往上挪到正好放下（最多挪到顶栏下面）；卡片内容变了（实例里刷新）再量。
  const [lift, setLift] = useState(0)
  const { cardRef, room } = props
  const top = props.at.top
  useLayoutEffect(() => {
    const card = cardRef.current
    if (card === null) return
    const measure = (): void => {
      const over = card.offsetHeight - room
      setLift(over > 0 ? Math.max(0, Math.min(over, top - CARD_TOP)) : 0)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(card)
    return () => watch.disconnect()
  }, [cardRef, room, top])

  // 拆开的一条：卡片一弹出来就把这一项的预览摆在旁边。
  const own = node !== undefined && isResource(node) && props.item !== null ? node : undefined
  const ownItem = props.item ?? 0
  const setPreview = preview.set
  useEffect(() => {
    if (own !== undefined && hasPreview(own, ownItem)) {
      setPreview({ node: own.id, item: ownItem, top: 0 })
    }
  }, [own, ownItem, setPreview])
  if (node === undefined) return null

  /** 指着卡里的一项：旁边弹它的预览，和它这一行对齐。 */
  const point = (resource: string, item: number, row: HTMLElement): void => {
    const top = row.getBoundingClientRect().top - (seat.current?.getBoundingClientRect().top ?? 0)
    preview.enter({ node: resource, item, top })
  }
  const shown = preview.value
  const target = shown === null ? undefined : resourceOf(props.doc, shown.node)
  // 卡片往上挪过：预览按挪过的位置摆。
  const placed = {
    ...props,
    at: { ...props.at, top: props.at.top - lift },
    room: props.room + lift,
  }
  const place = shown === null ? null : previewPlace(placed, shown.top)
  const env: CardEnv = {
    ...props,
    point: (resource, item, row) => {
      const found = resourceOf(props.doc, resource)
      if (found !== undefined && hasPreview(found, item)) point(resource, item, row)
      else preview.leave()
    },
    unpoint: preview.cancel,
    pointed: shown,
  }

  let head: React.ReactNode
  let body: React.ReactNode
  if (isStep(node)) [head, body] = stepCard(env, node)
  else if (isResource(node)) {
    ;[head, body] = props.item !== null ? itemCard(env, node, props.item) : resourceCard(env, node)
  } else if (isInput(node)) [head, body] = inputCard(env, node)
  else return null

  return (
    <div
      ref={seat}
      className={css.seat}
      style={{ left: placed.at.left, top: placed.at.top }}
      onPointerEnter={props.onHold}
      onPointerLeave={props.onLeave}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        ref={props.cardRef}
        className={cx(ui.panel, css.card)}
        style={{ width: CARD_W }}
        role="dialog"
        aria-label={nodeTitle(node, props.memories)}
        data-testid="wl-show-card"
      >
        <div className={css.head}>{head}</div>
        {body}
      </div>
      {shown !== null && target !== undefined && (
        <div ref={previewRef} className={css.previewSeat} style={place ?? undefined}>
          <ShowItemPreview
            key={`${shown.node}#${shown.item}`}
            t={props.t}
            node={target}
            item={shown.item}
            host={props.host}
            style={{ width: PREVIEW_W }}
            onOpen={() => props.onOpen(shown.node, shown.item)}
          />
        </div>
      )}
    </div>
  )
}

/** 预览相对卡片（座位）摆哪：挨着时和指着的那一行对齐，叠放时贴卡片下沿或上沿；都不出视图。 */
function previewPlace(props: ShowCardProps, rowTop: number): React.CSSProperties {
  const ceiling = -props.at.top + 8
  if (props.side === 'right' || props.side === 'left') {
    const top = Math.max(ceiling, Math.min(rowTop - 6, props.room - PREVIEW_H))
    return props.side === 'right' ? { top, left: CARD_W + GAP } : { top, right: CARD_W + GAP }
  }
  // 预览只在卡片挂上之后才弹：这时卡片已经量得出高。
  const height = props.cardRef.current?.offsetHeight ?? 0
  const below = height + GAP + PREVIEW_H <= props.room
  const top = below ? height + GAP : Math.max(ceiling, -GAP - PREVIEW_H)
  return props.side === 'stack-right' ? { top, left: 0 } : { top, right: 0 }
}

/** 各类卡片共用的东西：属性，加上「指着一项」。 */
interface CardEnv extends ShowCardProps {
  point(resource: string, item: number, row: HTMLElement): void
  unpoint(): void
  pointed: PreviewAt | null
}

function resourceOf(doc: WorkflowDocument, id: string): ResourceNode | undefined {
  const node = doc.nodes.find((one) => one.id === id)
  return node !== undefined && isResource(node) ? node : undefined
}

// ─────────────────────────────────────────────────────────────
// 底部「连着谁」
// ─────────────────────────────────────────────────────────────

/** 底部一行：左边小字（读、写、问），右边一排小签或名字。 */
function Band(props: { rows: readonly { label: string; body: React.ReactNode }[] }) {
  const rows = props.rows.filter((row) => row.body !== null)
  if (rows.length === 0) return null
  return (
    <div className={css.band}>
      {rows.map((row) => (
        <div key={row.label} className={css.bandRow}>
          <span className={css.bandLabel}>{row.label}</span>
          <span className={css.bandBody}>{row.body}</span>
        </div>
      ))}
    </div>
  )
}

/** 一串步骤名（底部「谁读」「谁写」）。 */
function stepNames(doc: WorkflowDocument, ids: readonly string[]): React.ReactNode {
  const nodes = nodeIndex(doc)
  const steps = [...new Set(ids)].flatMap((id) => {
    const one = nodes.get(idKey(id))
    return one !== undefined && isStep(one) ? [one] : []
  })
  if (steps.length === 0) return null
  return steps.map((step) => (
    <span key={step.id} className={css.name}>
      {labelOf(step.id, step.data.label)}
    </span>
  ))
}

/** 一个资源的小签：指着弹它（第一个能预览的项）的预览，点它打开；只有网址的直接链到浏览器。 */
function ResourceTag(props: { env: CardEnv; resource: ResourceNode; title: string }) {
  const { env, resource } = props
  const items = resource.data.items
  const item = Math.max(
    0,
    items.findIndex((_, index) => hasPreview(resource, index)),
  )
  const entry: ResourceItem | undefined = items[item]
  const face = dockFace(
    resource.data.preset?.kind === 'memory' ? 'memory' : 'resource',
    resource,
    env.memories,
    undefined,
  )
  const on = env.pointed?.node === resource.id
  const inner = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind={face.item ?? 'memory'}>
        <Icon name={face.icon} size={12} />
      </span>
      <span className={css.tagText}>{props.title}</span>
    </>
  )
  const hover = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) =>
      env.point(resource.id, item, event.currentTarget),
    onPointerLeave: env.unpoint,
  }
  if (entry?.kind === 'url') {
    return (
      <a
        className={css.tag}
        href={entry.value.trim()}
        target="_blank"
        rel="noopener noreferrer"
        data-wl-tip={env.t('show.card.openUrl')}
        {...hover}
      >
        {inner}
      </a>
    )
  }
  return (
    <button
      type="button"
      className={css.tag}
      data-on={on || undefined}
      onClick={() => env.onOpen(resource.id, item)}
      {...hover}
    >
      {inner}
    </button>
  )
}

// ─────────────────────────────────────────────────────────────
// 步骤
// ─────────────────────────────────────────────────────────────

function stepCard(env: CardEnv, node: StepNode): [React.ReactNode, React.ReactNode] {
  const { t, doc, run, state } = env
  const name = labelOf(node.id, node.data.label)
  const badge = <StepMark look={lookOf(node.id, node.data)} size={15} />
  const head = (
    <>
      <StepMark look={lookOf(node.id, node.data)} size={14} />
      <span className={css.title}>{name}</span>
      {run !== undefined && (
        <span className={css.status} data-status={run.status}>
          <Icon name={RUN_ICON[run.status]} size={11} />
          {t(RUN_TEXT[run.status])}
          {run.round > 1 && ` · ${t('run.round').replace('{n}', String(run.round))}`}
        </span>
      )}
    </>
  )

  // 结果：失败的写失败原因，其余写摘要；标题行带状态图标和用时，左边一道状态色。
  const error = state?.error?.trim() ?? ''
  const summary = state?.summary?.trim() ?? ''
  const failed = run?.status === 'failed' && error !== ''
  const result = failed ? error : summary
  const took = tookOf(state)
  const prompt = node.data.prompt?.trim() ?? ''

  // 底部：读、写、问、记忆。
  const nodes = nodeIndex(doc)
  const own = stepResources(doc, node.id)
  const tag = (resource: ResourceNode) => (
    <ResourceTag
      key={resource.id}
      env={env}
      resource={resource}
      title={nodeTitle(resource, env.memories)}
    />
  )
  const memory = (resource: ResourceNode) => resource.data.preset?.kind === 'memory'
  const reads = own.reads.map((one) => one.resource).filter((one) => !memory(one))
  const writes = own.writes.map((one) => one.resource).filter((one) => !memory(one))
  const memories = [...own.reads, ...own.writes]
    .map((one) => one.resource)
    .filter((one, index, all) => memory(one) && all.indexOf(one) === index)
  const asks = doc.edges.flatMap((edge) => {
    if (idKey(edge.target) !== idKey(node.id) || edgeKind(nodes, edge) !== 'ask') return []
    const input = nodes.get(idKey(edge.source))
    return input !== undefined && isInput(input) ? [input] : []
  })
  const list = (items: React.ReactNode[]): React.ReactNode => (items.length === 0 ? null : items)

  const body = (
    <>
      {result !== '' && (
        <div className={cx(css.section, css.result)} data-status={run?.status}>
          <PreviewCard
            t={t}
            label={
              <span className={css.resultLabel}>
                {run !== undefined && <Icon name={RUN_ICON[run.status]} size={12} />}
                {t(failed ? 'run.error' : 'run.summary')}
                {took !== null && (
                  <span className={css.took}>
                    {t('show.card.took').replace('{d}', durationText(t, took))}
                  </span>
                )}
              </span>
            }
            text={result}
            name={name}
            badge={badge}
            meta={t(failed ? 'run.error' : 'run.summary')}
            copyLabel={t(failed ? 'run.copyError' : 'run.copySummary')}
            desktop={env.desktop}
            testId="wl-show-card-result"
            lines={2}
          />
        </div>
      )}
      {prompt !== '' && (
        <div className={css.section}>
          <PreviewCard
            t={t}
            label={t('ins.prompt')}
            text={prompt}
            name={name}
            badge={badge}
            meta={t('ins.prompt')}
            copyLabel={t('run.copyPrompt')}
            desktop={env.desktop}
            testId="wl-show-card-prompt"
            lines={2}
          />
        </div>
      )}
      <Band
        rows={[
          { label: t('show.card.reads'), body: list(reads.map(tag)) },
          { label: t('show.card.writes'), body: list(writes.map(tag)) },
          {
            label: t('show.card.asks'),
            body: list(
              asks.map((input) => {
                const answer = answerText(env.answers?.[input.id])
                return (
                  <span key={input.id} className={css.tag} data-static="">
                    <span className={cx(css.kind, tints.tint)} data-kind="input">
                      <Icon name="ask" size={12} />
                    </span>
                    <span className={css.tagText}>
                      {nodeTitle(input, env.memories)}
                      {answer !== '' && ` · ${answer}`}
                    </span>
                  </span>
                )
              }),
            ),
          },
          { label: t('show.card.memory'), body: list(memories.map(tag)) },
        ]}
      />
    </>
  )
  return [head, body]
}

/** 这一步用了多久（开始、结束都有才算）。 */
function tookOf(state: NodeRunState | undefined): number | null {
  if (state?.startedAt === undefined || state.finishedAt === undefined) return null
  const ms = Date.parse(state.finishedAt) - Date.parse(state.startedAt)
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

// ─────────────────────────────────────────────────────────────
// 资源、记忆
// ─────────────────────────────────────────────────────────────

function resourceCard(env: CardEnv, node: ResourceNode): [React.ReactNode, React.ReactNode] {
  const { t, doc } = env
  const isMemory = node.data.preset?.kind === 'memory'
  const face = dockFace(isMemory ? 'memory' : 'resource', node, env.memories, undefined)
  const info = resourceGraph(doc).get(node.id)
  const written = (info?.writers.length ?? 0) > 0
  const items = node.data.items
  const made = env.files?.[node.id]
  const head = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind={face.item ?? 'memory'}>
        <Icon name={face.icon} size={14} />
      </span>
      <span className={css.title}>{face.title}</span>
      {!isMemory && items.length > 1 && (
        <span className={css.count}>
          {t('show.card.items').replace('{n}', String(items.length))}
        </span>
      )}
    </>
  )

  let desc = node.data.description?.trim() ?? ''
  if (isMemory && node.data.preset?.kind === 'memory') {
    desc = findMemory(env.memories ?? null, node.data.preset.memory)?.description.trim() ?? desc
  }

  const body = (
    <>
      {(desc !== '' || !isMemory) && (
        <div className={css.section}>
          {desc !== '' && <p className={css.desc}>{desc}</p>}
          {!isMemory && (
            <ul className={css.rows}>
              {items.map((item, index) => (
                <ItemRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: 资源里的一项没有自己的身份
                  key={index}
                  env={env}
                  node={node}
                  index={index}
                  item={item}
                  written={written}
                  made={made?.[index]}
                />
              ))}
            </ul>
          )}
        </div>
      )}
      <ReaderBand env={env} node={node} />
    </>
  )
  return [head, body]
}

/** 资源卡底部：谁读、谁写。 */
function ReaderBand(props: { env: CardEnv; node: ResourceNode }) {
  const { t, doc } = props.env
  const info = resourceGraph(doc).get(props.node.id)
  return (
    <Band
      rows={[
        { label: t('show.card.readBy'), body: stepNames(doc, info?.readers ?? []) },
        {
          label: t('show.card.writtenBy'),
          body: stepNames(doc, info?.writers.map((writer) => writer.id) ?? []),
        },
      ]}
    />
  )
}

/**
 * 资源组拆开的一条：标题是这一项，下面写它在哪（文件、文件夹、网址），再写属于哪个资源组、组的说明；底部谁读、谁写。
 * 内容不在卡里列：预览一弹出来就摆在旁边。
 */
function itemCard(
  env: CardEnv,
  node: ResourceNode,
  index: number,
): [React.ReactNode, React.ReactNode] {
  const { t, doc } = env
  const entry = node.data.items[index]
  if (entry === undefined) return resourceCard(env, node)
  const group = dockFace('resource', node, env.memories, undefined)
  const written = (resourceGraph(doc).get(node.id)?.writers.length ?? 0) > 0
  const name = itemName(entry) || t(KIND_LABEL[entry.kind])
  const where =
    entry.kind === 'file' || entry.kind === 'folder' || entry.kind === 'url'
      ? itemLocation(entry, undefined, written)
      : null
  const made = env.files?.[node.id]?.[index]
  const desc = node.data.description?.trim() ?? ''
  const head = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind={entry.kind}>
        <Icon name={KIND_ICON[entry.kind]} size={14} />
      </span>
      <span className={css.title}>{name}</span>
      {typeof made === 'boolean' && (
        <span
          className={css.made}
          data-made={made}
          data-wl-tip={t(made ? 'show.card.made' : 'show.card.notMade')}
        />
      )}
    </>
  )
  const body = (
    <>
      <div className={css.section}>
        {where !== null &&
          where.text !== '' &&
          where.text !== name &&
          (entry.kind === 'url' ? (
            <a
              className={css.where}
              href={entry.value.trim()}
              target="_blank"
              rel="noopener noreferrer"
              data-wl-tip={t('show.card.openUrl')}
            >
              {where.text}
            </a>
          ) : (
            <p className={css.where} data-mono={where.mono || undefined}>
              {where.text}
            </p>
          ))}
        <p className={css.group}>
          <span className={css.groupLabel}>{t('show.card.group')}</span>
          <span className={cx(css.kind, tints.tint)} data-kind={group.item ?? 'many'}>
            <Icon name={group.icon} size={12} />
          </span>
          <span className={css.groupName}>{group.title}</span>
          <span className={css.count}>
            {t('show.card.items').replace('{n}', String(node.data.items.length))}
          </span>
        </p>
        {desc !== '' && <p className={css.desc}>{desc}</p>}
      </div>
      <ReaderBand env={env} node={node} />
    </>
  )
  return [head, body]
}

/** 资源里的一项：图标、名字、后面一小段（位置、Skill、几行），实例里写出来的带一个点。 */
function ItemRow(props: {
  env: CardEnv
  node: ResourceNode
  index: number
  item: ResourceItem
  written: boolean
  made: boolean | null | undefined
}) {
  const { env, node, index, item } = props
  const { t } = env
  const name = itemName(item) || t(KIND_LABEL[item.kind])
  const where = itemLocation(item, undefined, props.written)
  const sub =
    item.kind === 'text'
      ? t('show.card.lines').replace('{n}', String(item.value.split(/\r?\n/u).length))
      : item.kind === 'skill'
        ? t(KIND_LABEL.skill)
        : where.text
  const on = (env.pointed?.node === node.id && env.pointed.item === index) || undefined
  const inner = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind={item.kind}>
        <Icon name={KIND_ICON[item.kind]} size={13} />
      </span>
      <span className={css.rowName}>{name}</span>
      {sub !== '' && sub !== name && (
        <span className={css.rowSub} data-mono={where.mono || undefined}>
          {sub}
        </span>
      )}
      {typeof props.made === 'boolean' && (
        <span
          className={css.made}
          data-made={props.made}
          data-wl-tip={t(props.made ? 'show.card.made' : 'show.card.notMade')}
        />
      )}
    </>
  )
  const hover = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) =>
      env.point(node.id, index, event.currentTarget),
    onPointerLeave: env.unpoint,
  }
  return (
    <li>
      {item.kind === 'url' ? (
        <a
          className={css.row}
          href={item.value.trim()}
          target="_blank"
          rel="noopener noreferrer"
          data-wl-tip={t('show.card.openUrl')}
          {...hover}
        >
          {inner}
        </a>
      ) : (
        <button
          type="button"
          className={css.row}
          data-on={on}
          onClick={() => env.onOpen(node.id, index)}
          {...hover}
        >
          {inner}
        </button>
      )}
    </li>
  )
}

// ─────────────────────────────────────────────────────────────
// 执行前提问
// ─────────────────────────────────────────────────────────────

function inputCard(env: CardEnv, node: InputNode): [React.ReactNode, React.ReactNode] {
  const { t, doc } = env
  const face = dockFace('input', node, env.memories, env.answers?.[node.id])
  const nodes = nodeIndex(doc)
  const askers = doc.edges
    .filter((edge) => idKey(edge.source) === idKey(node.id) && edgeKind(nodes, edge) === 'ask')
    .map((edge) => edge.target)
  const options = node.data.options ?? []
  const hint = node.data.hint?.trim() ?? ''
  const head = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind="input">
        <Icon name={face.icon} size={14} />
      </span>
      <span className={css.title}>{face.title}</span>
      <span className={css.count}>{t(`input.kind.${node.data.kind ?? 'text'}`)}</span>
    </>
  )
  const picked = new Set(face.answer.split(/[,，、]\s*/u))
  const body = (
    <>
      {(hint !== '' || options.length > 0 || face.answer !== '') && (
        <div className={css.section}>
          {hint !== '' && <p className={css.desc}>{hint}</p>}
          {options.length > 0 ? (
            <div className={css.tags}>
              {options.map((option) => (
                <span
                  key={option}
                  className={css.tag}
                  data-static=""
                  data-on={picked.has(option) || undefined}
                >
                  <span className={css.tagText}>{option}</span>
                </span>
              ))}
            </div>
          ) : (
            face.answer !== '' && <p className={css.answer}>{face.answer}</p>
          )}
        </div>
      )}
      <Band rows={[{ label: t('show.card.askedBy'), body: stepNames(doc, askers) }]} />
    </>
  )
  return [head, body]
}
