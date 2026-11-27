/**
 * dsh-workflow-lite — 「触发方式」对话框头部标题右边的一块：一句话说这张卡片什么时候执行（不加粗、不上色），
 * 下面一行小字写下一次（定时）或写得不对的原因；贴着 ✕ 一个小标记写现在怎样（等待中、接收中、有改动没保存）。
 *
 * 规则和现状分开放：改设置只换中间的字，状态变了只换右边的标记。一直挂着，只换字、换属性（不插拔元素）。
 * 换字都是新旧交接（SwapText）；第二行没字时也占着，换种类时第一行不上下跳；
 * 状态标记的宽度随字变，底面贴着右边滑着伸缩（useGlide），不是一下子变宽。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/trigger/source/SourceSummary
 */

import { nextFire, scheduleIssue } from '../../../../shared/schedule.ts'
import { sourceIssue } from '../../../../shared/trigger.ts'
import type { TriggerSource } from '../../../../shared/types.ts'
import type { TriggerView } from '../../../../shared/wire/trigger.ts'
import type { T } from '../../../i18n.ts'
import { sourceSay } from '../../../model/triggerSay.ts'
import {
  momentText,
  scheduleIssueText,
  sourceFace,
  sourceIssueText,
  stateText,
  stateTone,
} from '../../../model/triggerText.ts'
import { cx } from '../../kit/cx.ts'
import { useGlide } from '../../motion/exits.tsx'
import { SWAP_TEXT_MS, SwapText, useLast } from '../../motion/swapText.tsx'
import tone from '../stateTone.module.css'
import { triggerTint } from '../TriggerMark.tsx'
import css from './summary.module.css'

/** 草稿写得不对的一句话；没问题是 `null`。 */
export function draftProblem(t: T, source: TriggerSource): string | null {
  if (source.kind === 'schedule') {
    const issue = scheduleIssue(source.schedule)
    return issue === null ? null : scheduleIssueText(t, issue)
  }
  const issue = sourceIssue(source)
  return issue === null ? null : sourceIssueText(t, issue)
}

/** 卡片开着、排着队时宿主排好的下一次（「每隔多久」从这一次往后数）；别的时候 `undefined`。 */
export function armedNext(view: TriggerView | undefined): number | undefined {
  return view !== undefined && (view.state === 'waiting' || view.state === 'elsewhere')
    ? view.next
    : undefined
}

export function SourceSummary(props: {
  t: T
  /** 草稿。 */
  source: TriggerSource
  /** 现场（草稿改过时不给：现场是图里那条规则的）。 */
  view: TriggerView | undefined
  /** 草稿和图里的不一样。 */
  dirty: boolean
}): React.JSX.Element {
  const { t, source, view } = props
  const glide = useGlide(undefined, 'right')
  const now = Date.now()
  const say = sourceSay(t, source)
  const problem = draftProblem(t, source)
  const next =
    source.kind !== 'schedule'
      ? null
      : (armedNext(view) ?? nextFire(source.schedule, new Date(now))?.getTime() ?? null)
  const sub =
    problem ?? (next === null ? '' : t('trigger.next').replace('{time}', momentText(t, next, now)))
  // 问题（红字）和下一次（灰字）换的那一下，旧字按它原来的颜色淡掉。
  const { was: wasProblem } = useLast(problem !== null, SWAP_TEXT_MS)
  const state = props.dirty
    ? { tone: 'warn', text: t('trigger.say.saveFirst') }
    : view === undefined
      ? null
      : {
          tone: stateTone(view.state, sourceFace(source)),
          text: stateText(t, view, sourceFace(source), now, { next: false }),
        }
  return (
    <div
      className={css.summary}
      style={{ '--wl-kind': triggerTint(source.kind) } as React.CSSProperties}
      data-testid="wl-trigger-summary"
    >
      <div className={css.lines}>
        <p className={css.say} data-wl-tip={say} data-testid="wl-trigger-rule-title">
          <SwapText text={say} />
        </p>
        <p
          className={css.sub}
          data-problem={problem !== null}
          style={
            wasProblem === null
              ? undefined
              : ({
                  '--wl-swap-was': wasProblem ? 'var(--wl-danger)' : 'var(--wl-text-3)',
                } as React.CSSProperties)
          }
          data-testid="wl-trigger-preview"
        >
          <SwapText text={sub} />
        </p>
      </div>
      <span
        ref={glide}
        className={cx(css.state, tone.tone)}
        data-tone={state?.tone}
        data-shown={state !== null}
        data-testid="wl-trigger-summary-state"
      >
        <span className={css.stateSurface} data-glide-surface="" aria-hidden="true" />
        <span className={tone.dot} data-glide="" />
        <span className={css.stateText} data-glide="">
          <SwapText text={state?.text ?? ''} />
        </span>
      </span>
    </div>
  )
}
