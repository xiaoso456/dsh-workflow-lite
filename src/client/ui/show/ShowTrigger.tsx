/**
 * dsh-workflow-lite — 展示画布上的一张触发卡片：和编辑画布的触发卡同一套状态口径。
 *
 * 模板视图从 {@link useTriggerEnv} 读本机现场：全部状态（已停用 / 等待中 / 检查中 / 接收中 / 重启中 / 出错 /
 * 设置不对 / 已自动停用 / 别处负责 / 无法触发 / 已暂停）、没看过的失败红点与悬停小卡、排队个数与状态说明；
 * 实例视图没有现场（`env === null`），只写图里当时的开关状态（开着 / 关着）与主动 / 被动小标。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowTrigger
 */

import { memo } from 'react'
import type { TriggerNode, WorkflowEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { ShowTrigger as TriggerBox } from '../../model/showLayout.ts'
import {
  presentTriggerSource,
  sourceFace,
  sourceText,
  stateBadge,
  stateNote,
  stateTone,
} from '../../model/triggerText.ts'
import face from '../faces/card.module.css'
import { tipWhenCut } from '../kit/cutTip.ts'
import { cx } from '../kit/cx.ts'
import { QueueMark } from '../trigger/QueueMark.tsx'
import tone from '../trigger/stateTone.module.css'
import { ModeChip, TriggerMark } from '../trigger/TriggerMark.tsx'
import { useTriggerEnv } from '../trigger/triggerEnv.ts'
import { UnseenFailures } from '../trigger/UnseenFailures.tsx'
import css from './show.module.css'
import { type EnterOffset, placed } from './showHover.ts'
import { nodeTitle } from './showText.ts'

export const ShowTrigger = memo(function ShowTrigger(props: {
  t: T
  box: TriggerBox
  node: TriggerNode
  workflows: readonly WorkflowEntry[] | undefined
  from: EnterOffset | undefined
}): React.JSX.Element {
  const { t, box, node } = props
  const env = useTriggerEnv()
  const view = env?.triggers.view(box.id)
  const faceKind = sourceFace(node.data.source)
  const on = node.data.enabled === true
  const state = view?.state ?? 'off'
  const queued = view?.queued ?? 0
  const note = env === null || queued > 0 ? '' : stateNote(t, view, faceKind)
  const brief = sourceText(t, presentTriggerSource(node.data.source, props.workflows))

  const pill =
    env !== null ? (
      <UnseenFailures t={t} env={env} node={box.id} lastFailure={view?.lastFailure}>
        <span
          className={cx(tone.pill, tone.tone)}
          data-tone={stateTone(state, faceKind)}
          data-testid="wl-show-trigger-state"
        >
          <span className={tone.dot} aria-hidden="true" />
          {stateBadge(t, view, faceKind)}
        </span>
      </UnseenFailures>
    ) : (
      <span
        className={cx(tone.pill, tone.tone)}
        data-tone={on ? 'armed' : 'off'}
        data-testid="wl-show-trigger-state"
      >
        <span className={tone.dot} aria-hidden="true" />
        {on ? t('show.trigger.on') : t('show.trigger.off')}
      </span>
    )

  return (
    <div
      className={cx(css.box, face.card, css.trigger)}
      style={placed(box, props.from)}
      data-on={on}
      data-state={env === null ? undefined : state}
      data-glide={props.from !== undefined ? '' : undefined}
      data-testid="wl-show-trigger"
      data-box={box.id}
    >
      <div className={cx(face.head, css.triggerHead)}>
        <TriggerMark kind={node.data.source.kind} />
        <span
          className={face.title}
          onPointerOverCapture={(event) =>
            tipWhenCut(event.currentTarget, event.currentTarget, nodeTitle(node, null))
          }
        >
          {nodeTitle(node, null)}
        </span>
        {pill}
      </div>
      <p className={css.triggerBrief} data-wl-tip={brief}>
        {brief}
      </p>
      <div className={css.triggerFoot}>
        <ModeChip t={t} kind={node.data.source.kind} />
        <QueueMark t={t} count={queued} label testId="wl-show-trigger-queued" />
        {/* 一直挂着（没话说时是空的）：轮询状态变了只换字，不插拔元素。 */}
        <span
          className={css.triggerNote}
          data-testid="wl-show-trigger-note"
          data-wl-tip={note === '' ? undefined : note}
        >
          {note}
        </span>
      </div>
    </div>
  )
})
