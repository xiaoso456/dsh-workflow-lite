/**
 * dsh-workflow-lite — 触发卡多了排到流程上方时，框住它们的那一框：框顶压着「触发 N」，后面跟着各状态几个
 * （和卡片上的状态同一个口径，见 {@link showTriggerStatus}）。卡片本身由 ShowTrigger 照常画在框里。
 *
 * 各状态的个数一直挂着，没有的藏起来：轮询时只换字和属性，不插拔元素。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowTriggerBand
 */

import { memo } from 'react'
import type { TriggerNode } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { Box } from '../../model/showLayout.ts'
import type { TriggerTone } from '../../model/triggerText.ts'
import { cx } from '../kit/cx.ts'
import toneCss from '../trigger/stateTone.module.css'
import { useTriggerEnv } from '../trigger/triggerEnv.ts'
import css from './show.module.css'
import { showTriggerStatus } from './triggerStatus.ts'

/** 小字里各状态的先后：在动的、等着的在前，停着的在后。 */
const TONES: readonly TriggerTone[] = ['live', 'armed', 'other', 'warn', 'bad', 'off']

export const ShowTriggerBand = memo(function ShowTriggerBand(props: {
  t: T
  box: Box
  nodes: readonly TriggerNode[]
}): React.JSX.Element {
  const { t, box, nodes } = props
  const env = useTriggerEnv()
  const counts = new Map<TriggerTone, number>()
  for (const node of nodes) {
    const tone = showTriggerStatus(t, env, node).tone
    counts.set(tone, (counts.get(tone) ?? 0) + 1)
  }
  return (
    <div
      className={css.groupBox}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
      data-testid="wl-show-trigger-band"
    >
      <span className={css.groupLabel}>
        <span>
          {t('show.triggers')} {nodes.length}
        </span>
        {TONES.map((tone) => {
          const count = counts.get(tone) ?? 0
          return (
            <span
              key={tone}
              className={cx(css.bandCount, toneCss.tone)}
              data-tone={tone}
              data-none={count === 0 ? '' : undefined}
            >
              <span className={css.bandDot} aria-hidden="true" />
              {count}
            </span>
          )
        })}
      </span>
    </div>
  )
})
