/**
 * dsh-workflow-lite — 展示画布上的一张触发卡片：和编辑画布的触发卡同一套状态口径。
 *
 * 状态小标（{@link TriggerStatePill}）与底行（{@link TriggerCardFoot}）与编辑画布共用：
 * 模板视图从 {@link useTriggerEnv} 读本机现场；实例视图没有现场，状态回退为开关快照（开着 / 关着）。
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
  triggerCardStatus,
} from '../../model/triggerText.ts'
import face from '../faces/card.module.css'
import { tipWhenCut } from '../kit/cutTip.ts'
import { cx } from '../kit/cx.ts'
import { TriggerCardFoot, TriggerStatePill } from '../trigger/TriggerCardParts.tsx'
import { TriggerMark } from '../trigger/TriggerMark.tsx'
import { useTriggerEnv } from '../trigger/triggerEnv.ts'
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
  const on = node.data.enabled === true
  const status = triggerCardStatus(t, sourceFace(node.data.source), view, {
    hasEnv: env !== null,
    enabled: on,
  })
  const brief = sourceText(t, presentTriggerSource(node.data.source, props.workflows))

  return (
    <div
      className={cx(css.box, face.card, css.trigger)}
      style={placed(box, props.from)}
      data-on={on}
      data-state={status.state}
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
        <TriggerStatePill
          t={t}
          env={env}
          node={box.id}
          lastFailure={view?.lastFailure}
          tone={status.tone}
          badge={status.badge}
          testId="wl-show-trigger-state"
        />
      </div>
      <p className={css.triggerBrief} data-wl-tip={brief}>
        {brief}
      </p>
      <TriggerCardFoot
        t={t}
        kind={node.data.source.kind}
        state={status.state}
        queued={status.queued}
        note={status.note}
        queuedTestId="wl-show-trigger-queued"
        noteTestId="wl-show-trigger-note"
      />
    </div>
  )
})
