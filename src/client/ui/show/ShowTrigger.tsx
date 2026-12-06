/**
 * dsh-workflow-lite — 展示画布上的一张触发卡片：和步骤卡同高的双行条。
 *
 * - 左边触发源的图标块；有还没看过的失败时右上角亮红点，悬停看是哪几次（{@link UnseenFailures}，和编辑画布同一个）；
 * - 上行名字，排着队时行尾挂一张取号小票、不止一个时右下角写 ×N（{@link QueueMark} 的小脸）；悬停名字看全名和怎么触发；
 * - 下行「● 状态 · 说明」：状态字和编辑画布的状态小标同一套口径，说明是下一次 / 上次检查 / 启动时刻 / 出错原因
 *   （{@link triggerCardStatus}），出了问题、停着等人处理时说明跟着状态色；截断了悬停看全。
 *
 * 模板视图从 {@link useTriggerEnv} 读本机现场；实例视图没有现场，状态回退为开关快照（开着 / 关着）、没有说明（{@link showTriggerStatus}）。
 * 多了排到流程上方时外面还有一框（ShowTriggerBand），卡片本身不变。
 * 点卡片弹它的短卡（ShowTriggerCard），开着时描边是选中态。
 * 状态、个数跟着轮询变时只换字和属性，不插拔元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowTrigger
 */

import { memo } from 'react'
import type { TriggerNode, WorkflowEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { ShowTrigger as TriggerBox } from '../../model/showLayout.ts'
import { presentTriggerSource, sourceText } from '../../model/triggerText.ts'
import face from '../faces/card.module.css'
import { tipWhenCut } from '../kit/cutTip.ts'
import { cx } from '../kit/cx.ts'
import { QueueMark } from '../trigger/QueueMark.tsx'
import toneCss from '../trigger/stateTone.module.css'
import { TriggerMark } from '../trigger/TriggerMark.tsx'
import { useTriggerEnv } from '../trigger/triggerEnv.ts'
import { UnseenFailures } from '../trigger/UnseenFailures.tsx'
import css from './show.module.css'
import { type EnterOffset, placed } from './showHover.ts'
import { nodeTitle } from './showText.ts'
import { showTriggerStatus } from './triggerStatus.ts'

export const ShowTrigger = memo(function ShowTrigger(props: {
  t: T
  box: TriggerBox
  node: TriggerNode
  workflows: readonly WorkflowEntry[] | undefined
  from: EnterOffset | undefined
  /** 短卡开着的就是它。 */
  peek: boolean
  onOpen(id: string): void
}): React.JSX.Element {
  const { t, box, node } = props
  const env = useTriggerEnv()
  const view = env?.triggers.view(box.id)
  const on = node.data.enabled === true
  const status = showTriggerStatus(t, env, node)
  const title = nodeTitle(node, null)
  const brief = sourceText(t, presentTriggerSource(node.data.source, props.workflows))
  const fullState = status.note === '' ? status.badge : `${status.badge} · ${status.note}`
  const mark = <TriggerMark kind={node.data.source.kind} className={css.triggerMark} />

  return (
    <div
      className={cx(css.box, face.card, css.trigger)}
      style={placed(box, props.from)}
      data-on={on}
      data-state={status.state}
      data-glide={props.from !== undefined ? '' : undefined}
      data-testid="wl-show-trigger"
      data-box={box.id}
      data-peek={props.peek}
      role="button"
      tabIndex={-1}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation()
        // 红点的悬停小卡挂在别处，点它里面的按钮也会冒泡到这里：只认卡片本身。
        if (event.currentTarget.contains(event.target as Node)) props.onOpen(box.id)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.stopPropagation()
        props.onOpen(box.id)
      }}
    >
      {env === null ? (
        mark
      ) : (
        <UnseenFailures t={t} env={env} node={box.id} lastFailure={view?.lastFailure}>
          {mark}
        </UnseenFailures>
      )}
      <div className={css.triggerText}>
        <div className={css.triggerTitle}>
          {/* 名字一行写不下的时候也要看得到怎么触发：悬停一律写「名字 · 怎么触发」。 */}
          <span className={face.title} data-wl-tip={`${title} · ${brief}`}>
            {title}
          </span>
          <QueueMark
            t={t}
            count={status.queued}
            face
            className={css.triggerQueue}
            testId="wl-show-trigger-queued"
          />
        </div>
        <div
          className={cx(css.triggerState, toneCss.tone)}
          data-tone={status.tone}
          data-testid="wl-show-trigger-state"
          onPointerOverCapture={(event) => {
            const note = event.currentTarget.lastElementChild as HTMLElement | null
            tipWhenCut(event.currentTarget, note, fullState)
          }}
        >
          <span className={toneCss.dot} aria-hidden="true" />
          <span className={css.triggerBadge}>{status.badge}</span>
          {/* 一直挂着（没话说时是空的，连「·」一起不显示）：状态变了只换字。 */}
          <span className={css.triggerNote} data-testid="wl-show-trigger-note">
            {status.note}
          </span>
        </div>
      </div>
    </div>
  )
})
