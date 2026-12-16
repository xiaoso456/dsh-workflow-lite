/**
 * dsh-workflow-lite — 展示模式的悬停卡片：指着步骤、停靠条弹出一张短卡，是什么、在什么状态、连着谁一眼看完。
 *
 * 一张卡分几区，区与区之间一条线：标题行 → 内容区 → 底部「连着谁」。
 * - 步骤：实例里的结果（失败原因或摘要，下面一行用时、轮次）、提示词；底部读、写、问、记忆。
 * - 资源：一项一行（图标、名字、一个最要紧的信息，实例里写没写出来）；底部谁读、谁写。
 * - 资源组拆开的一条：只讲这一项（名字、位置），标出属于哪个资源组和组的说明，卡片底部直接摆出它的预览。
 * - 执行前提问：选项（回答了的标出来）；底部谁问。记忆：说明；底部谁读、谁写。
 * - 触发卡：触发方式、当前状态、最近一次触发，卡底去工作流中心（{@link triggerCard}）。
 *
 * 长文字（提示词、摘要、失败原因）和右栏同一块：只露两行，点它或小眼睛弹窗看全文。
 * 指着卡里的一项或一个小签，旁边另开一张预览卡（{@link ShowItemPreview}）：卡里项多，接在下面太占高度。
 * 拆开的一条卡片本来就短，预览直接接在卡片底部（摆位时先留出地方，展开时卡片不跳；放不下就矮一些）。
 * 预览开着时离开那一项不收（往预览挪的路上会经过空白和别的项），往预览去的路上扫过别的项不换，
 * 停在哪一项才换成哪一项；离开整张卡（连同预览）才收。点预览的小眼睛打开完整的查看框，网址直接在浏览器开。
 * 指着别的换一张时还是这一张卡：内容就地换、位置滑过去，不先收再弹（收起再弹会露一下底下的画布）。
 * 卡片只给看，不放编辑入口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowCard
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { McpCatalog } from '../../../shared/mcp/catalog.ts'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { idKey, isInput, isResource, isStep, isTrigger } from '../../../shared/model.ts'
import { edgeKind, nodeIndex, resourceGraph, stepResources } from '../../../shared/resources.ts'
import type { InstanceOrigin, NodeRunState } from '../../../shared/runState.ts'
import type {
  InputAnswer,
  InputNode,
  ResourceItem,
  ResourceNode,
  StepNode,
  WorkflowDocument,
  WorkflowEntry,
} from '../../../shared/types.ts'
import type { Desktop } from '../../app/desktop.ts'
import type { HostAccess } from '../../app/host.ts'
import { findMemory } from '../../app/memories.ts'
import type { T } from '../../i18n.ts'
import { mcpItemView } from '../../model/mcpStatus.ts'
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
import { McpStatus } from '../resources/McpStatus.tsx'
import { dockFace } from './ShowDockBox.tsx'
import { hasPreview, OpenButton, ShowItemPreview } from './ShowItemPreview.tsx'
import type { ShowPoint } from './ShowScene.tsx'
import { triggerCard } from './ShowTriggerCard.tsx'
import css from './showCard.module.css'
import { answerText, labelOf, nodeTitle } from './showText.ts'
import type { Aim } from './useAim.ts'
import { useHoverIntent } from './useHoverIntent.ts'
import { useLeaving } from './useLeaving.ts'
import { type SeatOrigin, useSeatMotion } from './useSeatMotion.ts'
import { useSwapIn } from './useSwapIn.ts'

/** 短卡的宽度（摆位时要用）。 */
export const CARD_W = 272
/** 卡片上沿最高到哪（让开顶栏）。 */
export const CARD_TOP = 64
/** 旁边那张预览卡的宽、内容区高，整张大约多高（摆位时不让它出视图）。 */
export const PREVIEW_W = 336
const SIDE_BODY = 216
const SIDE_H = 254
/** 卡片和旁边的预览之间的缝。 */
const GAP = 8
/** 接在卡片底部的预览：内容区缺省多高、最矮多高。 */
const INLINE_BODY = 200
const INLINE_MIN = 120

/** 内容预览的时机：比短卡快些（已经在卡里了）。 */
const PREVIEW_TIMING = { open: 200, close: 200, warm: 400 }
/** 预览收起后多挂多久放退场（和样式里 `cardOut` 一致）。 */
const PREVIEW_EXIT_MS = 120

/**
 * 旁边的预览卡摆在短卡哪儿：`right` / `left` 是挨着卡片的那一侧；两边都放不下时叠在卡片下面（下面不够就上面），
 * `stack-right` 往右伸（卡片在指着的那张右边）、`stack-left` 往左伸。都不压住指着的那张。
 */
export type PreviewSide = 'left' | 'right' | 'stack-right' | 'stack-left'

/** 卡里预览的是哪个资源的第几项，指着的那一行多高（相对卡片顶边，旁边的预览和它对齐）。 */
interface PreviewAt {
  /** 这份预览是哪一张卡的（卡换了，上一张的预览不算）。 */
  owner: string
  node: string
  item: number
  top: number
}

export interface ShowCardProps {
  t: T
  doc: WorkflowDocument
  /** 讲的是哪一张（步骤、资源、提问的节点 id）。 */
  id: string
  /** 卡片只讲资源组里的一项（拆开的一条、只有一项的组）：第几项；其余是 `null`。 */
  item: number | null
  run: RunNodeDecor | undefined
  /** 实例里这一步的运行记录（摘要、失败原因、起止时间）。 */
  state: NodeRunState | undefined
  /** 实例里每个文件写没写出来（按资源 id）。 */
  files: Readonly<Record<string, readonly (boolean | null)[]>> | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  /** 各工作流叫什么（触发卡的接续写上游名字）。 */
  workflows: readonly WorkflowEntry[] | undefined
  /** 实例视图：本实例从哪来（触发卡说是不是它触发的）；模板视图不给。 */
  runOrigin: InstanceOrigin | undefined
  host: HostAccess | undefined
  /** 这台 DSH 的 MCP 服务清单：MCP 那一项写状态；没读到是 `null`（不写）。 */
  mcp: McpCatalog | null
  desktop: Desktop | undefined
  /** 卡片左上角（相对展示画布）；卡片太高、底下放不下时自己往上挪。 */
  at: { left: number; top: number }
  /** 从哪个点长出来、缩回哪个点（卡片挨着步骤、资料的那条边的中点，相对展示画布）。 */
  origin: SeatOrigin
  /** 旁边的预览卡摆在哪儿。 */
  side: PreviewSide
  /** 卡片顶边往下还有多少地方（卡片、预览不出视图）。 */
  room: number
  /** 指针往哪去（展示画布记着）：往预览去的路上不换预览。 */
  aim: Aim
  /** 卡片本身（量高度，卡片太高时往上挪）。 */
  cardRef: React.RefObject<HTMLDivElement | null>
  /** 正在收起（退场动画放着）：不接指针。 */
  leaving: boolean
  /** 打开某个资源的某一项（查看框）。 */
  onOpen(node: string, item: number): void
  /** 卡片里指着（或键盘停在）哪个资源变了：画布上把它亮出来；卡片收起时报 `null`。 */
  onPoint(point: ShowPoint | null): void
}

export function ShowCard(props: ShowCardProps): React.JSX.Element | null {
  const node = props.doc.nodes.find((one) => one.id === props.id)
  const seat = useRef<HTMLDivElement>(null)
  useSeatMotion(seat, props.origin, props.leaving)
  const mainRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const preview = useHoverIntent<PreviewAt>(PREVIEW_TIMING, () =>
    props.aim.toward(previewRef.current?.getBoundingClientRect()),
  )
  // 预览只算本卡的：卡换了（同一个组件接着画下一张），上一张的预览不带过来，也不放退场。
  const owner = `${props.id}#${props.item}`
  const live = preview.value?.owner === owner ? preview.value : null
  // 预览收起后多挂一会儿放退场（`shown` 是画的那一份，`live` 是此刻指着的）。
  const { shown, leaving: previewLeaving } = useLeaving(live, PREVIEW_EXIT_MS, owner)
  // 换一张卡、换一项预览：新内容淡入。
  useSwapIn(() => mainRef.current, node === undefined ? null : owner)
  useSwapIn(
    () => previewRef.current?.firstElementChild,
    shown === null ? null : `${shown.node}#${shown.item}`,
  )
  // 预览接在卡片底部（拆开的一条）、它又能预览：摆位时先把预览的地方留出来。
  const inline = props.item !== null
  const reserve =
    node !== undefined && isResource(node) && inline && hasPreview(node, props.item ?? 0)
      ? INLINE_BODY
      : 0
  // 底下放不下（卡片连同预览）：往上挪到正好放下（最多挪到顶栏下面）；卡片内容变了（实例里刷新）再量。
  // 记下挪了多少、预览上面那截多高（预览矮一些时要用）。
  const [fit, setFit] = useState({ lift: 0, main: 0 })
  const { room } = props
  const top = props.at.top
  useLayoutEffect(() => {
    const main = mainRef.current
    if (main === null) return
    const measure = (): void => {
      const height = main.offsetHeight
      const over = height + reserve - room
      const lift = over > 0 ? Math.max(0, Math.min(over, top - CARD_TOP)) : 0
      setFit((was) => (was.lift === lift && was.main === height ? was : { lift, main: height }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(main)
    return () => watch.disconnect()
  }, [reserve, room, top])

  // 换了讲的那一张：上一张的预览不带过来（画之前就换掉）；拆开的一条把这一项的预览直接摆在底部。
  const own = node !== undefined && isResource(node) && props.item !== null ? node : undefined
  const ownItem = props.item ?? 0
  const setPreview = preview.set
  useLayoutEffect(() => {
    setPreview(
      own !== undefined && hasPreview(own, ownItem)
        ? { owner, node: own.id, item: ownItem, top: 0 }
        : null,
    )
  }, [own, ownItem, owner, setPreview])
  // 指着（或键盘停在）的资源报给画布去亮；离开以后它的预览还开着（正在看）就还算它。
  const [touch, setTouch] = useState<{ now: ShowPoint | null; last: ShowPoint | null }>({
    now: null,
    last: null,
  })
  const viewing = live
  const point =
    touch.now ?? (viewing !== null && touch.last?.node === viewing.node ? touch.last : null)
  const pointNode = point?.node ?? null
  const pointItem = point?.item ?? null
  const { onPoint } = props
  useEffect(() => {
    onPoint(pointNode === null ? null : { node: pointNode, item: pointItem })
  }, [pointNode, pointItem, onPoint])
  useEffect(() => () => onPoint(null), [onPoint])
  // 刚弹出来时的摆位（量高、往上挪）不滑；摆好以后换一张、高度变了才滑过去。
  const [glide, setGlide] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setGlide(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  if (node === undefined) return null

  const target = shown === null ? undefined : resourceOf(props.doc, shown.node)
  const inlineHeight = Math.max(INLINE_MIN, Math.min(INLINE_BODY, room + fit.lift - fit.main))
  // 卡片往上挪过：旁边的预览按挪过的位置摆。
  const placed = {
    ...props,
    at: { ...props.at, top: props.at.top - fit.lift },
    room: room + fit.lift,
  }
  const env: CardEnv = {
    ...props,
    point: (resource, item, row) => {
      const found = resourceOf(props.doc, resource)
      if (found === undefined || !hasPreview(found, item)) {
        preview.leave()
        return
      }
      const top = row.getBoundingClientRect().top - (seat.current?.getBoundingClientRect().top ?? 0)
      preview.enter({ owner, node: resource, item, top })
    },
    unpoint: preview.cancel,
    pointed: live,
    touch: (target) => setTouch((was) => ({ now: target, last: target ?? was.last })),
  }

  let head: React.ReactNode
  let body: React.ReactNode
  if (isStep(node)) [head, body] = stepCard(env, node)
  else if (isResource(node)) {
    ;[head, body] = props.item !== null ? itemCard(env, node, props.item) : resourceCard(env, node)
  } else if (isInput(node)) [head, body] = inputCard(env, node)
  else if (isTrigger(node)) [head, body] = triggerCard(props, node)
  else return null

  const open = shown === null ? () => {} : () => props.onOpen(shown.node, shown.item)
  return (
    <div
      ref={seat}
      className={css.seat}
      style={{ translate: `${placed.at.left}px ${placed.at.top}px` }}
      data-glide={glide || undefined}
      data-side={props.side}
      data-leaving={props.leaving || undefined}
      aria-hidden={props.leaving || undefined}
      // 指针离开卡片连同预览：旁边的预览收起（卡片本身点空白才收）；拆开的一条的预览是它自己的一部分，不收。
      onPointerEnter={inline ? undefined : preview.hold}
      onPointerLeave={inline ? undefined : preview.leave}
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
        <div ref={mainRef} className={css.main}>
          <div className={css.head}>{head}</div>
          {body}
        </div>
        {inline && shown !== null && target !== undefined && (
          <div
            ref={previewRef}
            className={css.previewSeat}
            data-leaving={previewLeaving || undefined}
          >
            <ShowItemPreview
              key={`${shown.node}#${shown.item}`}
              t={props.t}
              node={target}
              item={shown.item}
              host={props.host}
              width={CARD_W}
              height={inlineHeight}
              titled={false}
              onOpen={open}
            />
          </div>
        )}
      </div>
      {!inline && shown !== null && target !== undefined && (
        <div
          ref={previewRef}
          className={cx(ui.panel, css.previewSide)}
          style={{ ...previewPlace(placed, shown.top), width: PREVIEW_W }}
          data-side={props.side}
          data-leaving={previewLeaving || undefined}
        >
          <ShowItemPreview
            key={`${shown.node}#${shown.item}`}
            t={props.t}
            node={target}
            item={shown.item}
            host={props.host}
            width={PREVIEW_W}
            height={SIDE_BODY}
            titled
            onOpen={open}
          />
        </div>
      )}
    </div>
  )
}

/** 旁边的预览卡相对卡片摆哪：挨着时和指着的那一行对齐，叠放时贴卡片下沿或上沿；都不出视图。 */
function previewPlace(props: ShowCardProps, rowTop: number): React.CSSProperties {
  const ceiling = -props.at.top + 8
  if (props.side === 'right' || props.side === 'left') {
    const top = Math.max(ceiling, Math.min(rowTop - 6, props.room - SIDE_H))
    return props.side === 'right'
      ? { translate: `0 ${top}px`, left: CARD_W + GAP }
      : { translate: `0 ${top}px`, right: CARD_W + GAP }
  }
  // 预览只在卡片挂上之后才弹：这时卡片已经量得出高。
  const height = props.cardRef.current?.offsetHeight ?? 0
  const below = height + GAP + SIDE_H <= props.room
  const top = below ? height + GAP : Math.max(ceiling, -GAP - SIDE_H)
  return props.side === 'stack-right'
    ? { translate: `0 ${top}px`, left: 0 }
    : { translate: `0 ${top}px`, right: 0 }
}

/** 各类卡片共用的东西：属性，加上「指着一项」。 */
interface CardEnv extends ShowCardProps {
  point(resource: string, item: number, row: HTMLElement): void
  unpoint(): void
  pointed: PreviewAt | null
  /** 指着（或键盘停在）一个资源、离开它：画布上跟着亮。 */
  touch(target: ShowPoint | null): void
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
  const target: ShowPoint = { node: resource.id, item: null }
  const hover = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      env.touch(target)
      env.point(resource.id, item, event.currentTarget)
    },
    onPointerLeave: () => {
      env.touch(null)
      env.unpoint()
    },
    onFocus: () => env.touch(target),
    onBlur: () => env.touch(null),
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
 * 资源组拆开的一条：标题是这一项，下面写它在哪（文件、文件夹、网址），再写属于哪个资源组、组的说明。
 * 不写谁读谁写：它就停在用它的那一步旁边，画布上已经看得出来。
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
  const note = entry.kind === 'text' ? '' : (entry.note?.trim() ?? '')
  const mcp = entry.kind === 'mcp' ? mcpItemView(t, env.mcp, entry.value) : null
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
      {hasPreview(node, index) && <OpenButton t={t} onOpen={() => env.onOpen(node.id, index)} />}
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
        {mcp !== null && <McpStatus view={mcp} className={css.mcp} testId="wl-show-card-mcp" />}
        {note !== '' && <p className={css.note}>{note}</p>}
        <p className={css.group}>
          <span className={css.groupLabel}>{t('show.card.group')}</span>
          <span className={cx(css.kind, tints.tint)} data-kind={group.item ?? 'many'}>
            <Icon name={group.icon} size={12} />
          </span>
          <span className={css.groupName}>{group.title}</span>
          {node.data.items.length > 1 && (
            <span className={css.count}>
              {t('show.card.items').replace('{n}', String(node.data.items.length))}
            </span>
          )}
        </p>
        {desc !== '' && <p className={css.desc}>{desc}</p>}
      </div>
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
      : item.kind === 'skill' || item.kind === 'mcp'
        ? t(KIND_LABEL[item.kind])
        : where.text
  const mcp = item.kind === 'mcp' ? mcpItemView(t, env.mcp, item.value) : null
  const on = (env.pointed?.node === node.id && env.pointed.item === index) || undefined
  const inner = (
    <>
      <span className={cx(css.kind, tints.tint)} data-kind={item.kind}>
        <Icon name={KIND_ICON[item.kind]} size={13} />
      </span>
      <span className={css.rowName}>{name}</span>
      {mcp !== null ? (
        // 组里的一行窄：只写状态，不带细节。
        <McpStatus view={{ tone: mcp.tone, text: mcp.text }} className={cx(css.rowSub, css.mcp)} />
      ) : (
        sub !== '' &&
        sub !== name && (
          <span className={css.rowSub} data-mono={where.mono || undefined}>
            {sub}
          </span>
        )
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
  const target: ShowPoint = { node: node.id, item: index }
  const hover = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      env.touch(target)
      env.point(node.id, index, event.currentTarget)
    },
    onPointerLeave: () => {
      env.touch(null)
      env.unpoint()
    },
    onFocus: () => env.touch(target),
    onBlur: () => env.touch(null),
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
      ) : item.kind === 'mcp' ? (
        // MCP 服务没有能看的内容：指着照样亮线，不给点。
        <div className={css.row} data-on={on} data-static="" {...hover}>
          {inner}
        </div>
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
