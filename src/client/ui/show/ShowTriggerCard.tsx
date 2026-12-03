/**
 * dsh-workflow-lite — 展示模式里点开触发卡的短卡：标题行（图标、名字、状态小标）→ 触发方式 → 当前状态 → 最近触发 → 卡底。
 *
 * - 触发方式：一句说明；检查命令、监听命令、HTTP 地址另起一行等宽字（最多两行）。
 * - 当前状态：按触发源给一两个字段，出了问题换成红字原因，关着一句话（{@link triggerCardNow}）。
 * - 最近触发：只一条（时刻、结果、原因），建出了实例的行尾「查看实例」；打开时还没看过的失败铺浅红底。
 * - 卡底「在工作流中心查看」：打开工作流中心「触发」页并选中这张卡。
 *
 * 打开即算看过：卡上的红点跟着消失（浅红底按打开那一刻算，不跟着褪）。
 * 实例视图没有本机现场：当前状态只说本实例是不是由它触发的，没有最近触发和卡底。
 * 只给看，不放开关和「立即触发」。
 *
 * 标题行和内容区各是一个组件（要读触发现场），由 ShowCard 摆进它的骨架。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowTriggerCard
 */

import { useEffect, useState } from 'react'
import type { InstanceOrigin } from '../../../shared/runState.ts'
import type { TriggerNode, TriggerSource, WorkflowEntry } from '../../../shared/types.ts'
import type { FireRecord, TriggerView } from '../../../shared/wire/trigger.ts'
import { useFireSeen } from '../../app/fireSeen.ts'
import type { T } from '../../i18n.ts'
import { FIRE_KIND_TEXT, fireKind, fireWhy } from '../../model/fireView.ts'
import { pastTime } from '../../model/time.ts'
import { type NowRow, triggerCardNow } from '../../model/triggerCardNow.ts'
import { presentTriggerSource, sourceFace, sourceText } from '../../model/triggerText.ts'
import { RunStatusBadge } from '../chrome/RunStatusBadge.tsx'
import { tipWhenCut } from '../kit/cutTip.ts'
import { cx } from '../kit/cx.ts'
import fires from '../trigger/fires.module.css'
import { TriggerStatePill } from '../trigger/TriggerCardParts.tsx'
import { TriggerMark } from '../trigger/TriggerMark.tsx'
import { type TriggerEnv, useTriggerEnv } from '../trigger/triggerEnv.ts'
import css from './showCard.module.css'
import { nodeTitle } from './showText.ts'
import own from './showTriggerCard.module.css'
import { showTriggerStatus } from './triggerStatus.ts'

export interface TriggerCardInput {
  t: T
  /** 接续触发等的工作流叫什么（实例视图没有现场时按它翻名字）。 */
  workflows: readonly WorkflowEntry[] | undefined
  /** 实例视图：本实例从哪来；模板视图不给。 */
  runOrigin: InstanceOrigin | undefined
}

/** 短卡的标题行与内容区。 */
export function triggerCard(
  input: TriggerCardInput,
  node: TriggerNode,
): [React.ReactNode, React.ReactNode] {
  // 换一张卡：内容区从头来（「打开那一刻看过没有」按新的一张算）。
  return [
    <TriggerCardHead key={node.id} t={input.t} node={node} />,
    <TriggerCardBody key={node.id} {...input} node={node} />,
  ]
}

function TriggerCardHead(props: { t: T; node: TriggerNode }): React.JSX.Element {
  const { t, node } = props
  const status = showTriggerStatus(t, useTriggerEnv(), node)
  return (
    <>
      <TriggerMark kind={node.data.source.kind} size={14} className={own.mark} />
      <span className={css.title}>{nodeTitle(node, null)}</span>
      <TriggerStatePill
        t={t}
        env={null}
        node={node.id}
        lastFailure={undefined}
        tone={status.tone}
        badge={status.badge}
        testId="wl-show-trigger-card-state"
      />
    </>
  )
}

function TriggerCardBody(props: TriggerCardInput & { node: TriggerNode }): React.JSX.Element {
  const env = useTriggerEnv()
  const view = env?.triggers.view(props.node.id)
  return (
    <>
      <HowSection {...props} view={view} />
      {env === null ? (
        <FromHere t={props.t} node={props.node} origin={props.runOrigin} />
      ) : (
        <LiveSections t={props.t} node={props.node} env={env} view={view} />
      )}
    </>
  )
}

/** 触发方式：一句说明 + 命令或地址。 */
function HowSection(props: {
  t: T
  node: TriggerNode
  workflows: readonly WorkflowEntry[] | undefined
  view: TriggerView | undefined
}): React.JSX.Element {
  const { t, node, view } = props
  const { source } = node.data
  const brief = sourceText(
    t,
    presentTriggerSource(source, view?.upstreamWorkflow ?? props.workflows),
  )
  const code = sourceCode(source, view)
  return (
    <div className={css.section}>
      <span className={css.key}>{t('show.trigger.card.how')}</span>
      <p className={own.how}>{brief}</p>
      {code !== undefined && (
        <code
          className={own.code}
          onPointerOverCapture={(event) => tipWhenClamped(event.currentTarget, code)}
        >
          {code}
        </code>
      )}
    </div>
  )
}

/** 最多两行的字被截了：悬停写全（{@link tipWhenCut} 只看横向）。 */
function tipWhenClamped(element: HTMLElement, full: string): void {
  if (element.scrollHeight > element.clientHeight) element.dataset.wlTip = full
  else delete element.dataset.wlTip
}

/** 触发方式下面那行等宽字：检查命令、监听命令、HTTP 地址；别的没有。 */
function sourceCode(source: TriggerSource, view: TriggerView | undefined): string | undefined {
  if (source.kind === 'schedule') return source.check?.command
  if (source.kind === 'listen') return source.command
  if (source.kind === 'http') return view?.url
  return undefined
}

/** 实例视图的当前状态：本实例是它触发的才说，否则这一区不显示。 */
function FromHere(props: {
  t: T
  node: TriggerNode
  origin: InstanceOrigin | undefined
}): React.JSX.Element | null {
  const { t, origin } = props
  if (origin?.trigger?.id !== props.node.id || origin.firedAt === undefined) return null
  const time = pastTime(t, origin.firedAt, Date.now())
  return (
    <div className={css.section}>
      <span className={css.key}>{t('show.trigger.card.now')}</span>
      <p className={own.how}>{t('show.trigger.card.fromHere').replace('{time}', time)}</p>
    </div>
  )
}

/** 模板视图：当前状态、最近触发、卡底；打开即把失败记成看过。 */
function LiveSections(props: {
  t: T
  node: TriggerNode
  env: TriggerEnv
  view: TriggerView | undefined
}): React.JSX.Element {
  const { t, node, env, view } = props
  const [seen, markSeen] = useFireSeen(env.workflow, node.id)
  // 浅红底按打开那一刻算：记成看过以后不跟着褪。
  const [seenAtOpen] = useState(seen)
  const lastFailure = view?.lastFailure
  useEffect(() => {
    if (lastFailure !== undefined) markSeen(lastFailure)
  }, [lastFailure, markSeen])
  const now = triggerCardNow(t, view, sourceFace(node.data.source))
  return (
    <>
      {now.kind !== 'none' && (
        <div className={css.section} data-testid="wl-show-trigger-card-now">
          <span className={css.key}>{t('show.trigger.card.now')}</span>
          {now.kind === 'rows' && <NowRows t={t} rows={now.rows} env={env} />}
          {now.kind === 'problem' && <p className={own.problem}>{now.text}</p>}
          {now.kind === 'off' && <p className={own.quiet}>{now.text}</p>}
        </div>
      )}
      {view !== undefined && (
        <div className={css.section}>
          <span className={css.key}>{t('show.trigger.card.last')}</span>
          {view.last === undefined ? (
            <p className={own.quiet}>{t('show.trigger.card.none')}</p>
          ) : (
            <LastFire t={t} record={view.last} unseen={view.last.at > seenAtOpen} env={env} />
          )}
        </div>
      )}
      <div className={own.foot}>
        <button
          type="button"
          className={own.link}
          data-testid="wl-show-trigger-card-hub"
          onClick={() => env.openInHub(node.id)}
        >
          {t('trigger.openInHub')} ›
        </button>
      </div>
    </>
  )
}

function NowRows(props: { t: T; rows: readonly NowRow[]; env: TriggerEnv }): React.JSX.Element {
  return (
    <dl className={own.rows}>
      {props.rows.map((row) => (
        <div key={row.label} className={own.row}>
          <dt>{row.label}</dt>
          <dd
            className={cx(own.value, row.mono === true && own.mono)}
            onPointerOverCapture={(event) =>
              tipWhenCut(event.currentTarget, event.currentTarget, row.value)
            }
          >
            <NowValue t={props.t} row={row} env={props.env} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** 一个字段的值；接续的上游名字点了打开它最新的实例，后面挂它的状态。 */
function NowValue(props: { t: T; row: NowRow; env: TriggerEnv }): React.ReactNode {
  const { row } = props
  const { upstream } = row
  if (upstream === undefined) return row.value
  return (
    <>
      <button type="button" className={own.link} onClick={() => props.env.openRun(upstream.id)}>
        {row.value}
      </button>
      <RunStatusBadge t={props.t} status={upstream.status} />
    </>
  )
}

/** 最近一次触发：一行，时刻 · 结果（原因）· 查看实例。 */
function LastFire(props: {
  t: T
  record: FireRecord
  unseen: boolean
  env: TriggerEnv
}): React.JSX.Element {
  const { t, record, env } = props
  const kind = fireKind(record)
  const why = fireWhy(record)
  const outcome = t(FIRE_KIND_TEXT[kind])
  const text = why === undefined ? outcome : `${outcome} · ${why}`
  const { instance } = record
  return (
    <div
      className={own.fire}
      data-outcome={kind}
      data-new={(props.unseen && kind === 'failed') || undefined}
      data-testid="wl-show-trigger-card-last"
    >
      <span className={fires.dot} aria-hidden="true" />
      <span className={own.fireTime}>{pastTime(t, record.at, Date.now())}</span>
      <span
        className={own.fireText}
        onPointerOverCapture={(event) => tipWhenCut(event.currentTarget, event.currentTarget, text)}
      >
        {text}
      </span>
      {instance !== undefined && (
        <button type="button" className={own.link} onClick={() => env.openRun(instance)}>
          {t('show.trigger.card.openRun')} ›
        </button>
      )}
    </div>
  )
}
