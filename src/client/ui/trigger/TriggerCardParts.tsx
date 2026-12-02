/**
 * dsh-workflow-lite — 触发卡片状态小标与底行（编辑画布 TriggerCard、展示画布 ShowTrigger 共用）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/trigger/TriggerCardParts
 */

import type { TriggerSourceKind } from '../../../shared/types.ts'
import type { TriggerState } from '../../../shared/wire/trigger.ts'
import type { T } from '../../i18n.ts'
import type { TriggerTone } from '../../model/triggerText.ts'
import { cx } from '../kit/cx.ts'
import { QueueMark } from './QueueMark.tsx'
import toneCss from './stateTone.module.css'
import { ModeChip } from './TriggerMark.tsx'
import css from './triggerCardParts.module.css'
import type { TriggerEnv } from './triggerEnv.ts'
import { UnseenFailures } from './UnseenFailures.tsx'

/** 标题行右侧的状态小标；有本机现场时包上未读失败红点与悬停小卡。 */
export function TriggerStatePill(props: {
  t: T
  env: TriggerEnv | null
  node: string
  lastFailure: number | undefined
  tone: TriggerTone
  badge: string
  testId?: string
}): React.JSX.Element {
  const pill = (
    <span
      className={cx(toneCss.pill, toneCss.tone)}
      data-tone={props.tone}
      data-testid={props.testId}
    >
      <span className={toneCss.dot} aria-hidden="true" />
      {props.badge}
    </span>
  )
  if (props.env === null) return pill
  return (
    <UnseenFailures t={props.t} env={props.env} node={props.node} lastFailure={props.lastFailure}>
      {pill}
    </UnseenFailures>
  )
}

/** 卡片底行：主动/被动或触发源小标 + 排队记号 + 一直挂着的状态说明（出错态自动染红）。 */
export function TriggerCardFoot(props: {
  t: T
  kind: TriggerSourceKind
  named?: boolean
  state: TriggerState | undefined
  queued: number
  note: string
  modeTestId?: string
  queuedTestId?: string
  noteTestId?: string
}): React.JSX.Element {
  const { t, kind, state, queued, note } = props
  return (
    <div className={css.foot} data-state={state}>
      <ModeChip
        t={t}
        kind={kind}
        {...(props.named === true ? { named: true } : {})}
        {...(props.modeTestId === undefined ? {} : { testId: props.modeTestId })}
      />
      <QueueMark
        t={t}
        count={queued}
        label
        {...(props.queuedTestId === undefined ? {} : { testId: props.queuedTestId })}
      />
      {/* 一直挂着（没话说时是空的）：状态变了只换字，不插拔元素。 */}
      <span
        className={css.note}
        data-testid={props.noteTestId}
        data-wl-tip={note === '' ? undefined : note}
      >
        {note}
      </span>
    </div>
  )
}
