/**
 * dsh-workflow-lite — 导出清单里的会话设置：「工作流设置」这一类，和各处共用的「模型供应商 / Agent 预设 / 运行权限」勾选行
 * （步骤、触发卡片展开后也用这几行）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/ExportChoices
 */

import { useState } from 'react'
import type { ChoiceKeep, ChoiceSpot } from '../../../shared/sessionChoice.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import type { T } from '../../i18n.ts'
import { choiceParts, choicePlaces } from '../../model/packChoices.ts'
import { choiceSummary, modelText } from '../../model/sessionChoice.ts'
import { ExportCategory } from './ExportCategory.tsx'
import css from './hubExport.module.css'
import { PackRow } from './PackRow.tsx'

/** 「工作流设置」：只管工作流自己写的模型、Agent 预设、运行权限（步骤、触发卡片的各自一类）。 */
export function ChoiceCategory(props: {
  t: T
  catalog: HostAgentsResponse | null
  /** 工作流自己的设置（选了多个版本时一版一处）。 */
  spots: readonly ChoiceSpot[]
  keep: ChoiceKeep
  onKeep(keep: ChoiceKeep): void
}): React.JSX.Element {
  const { t, spots, keep } = props
  const [open, setOpen] = useState(true)
  const parts = choiceParts(spots)
  const kept = parts.filter((part) => keep[part]).map((part) => t(`pack.choicePart.${part}`))
  const empty = parts.length === 0
  const stats =
    kept.length === 0
      ? t(empty ? 'pack.catEmpty' : 'pack.choiceStatsNone')
      : t('pack.choiceStats').replace('{list}', kept.join('、'))
  return (
    <ExportCategory
      icon="cube"
      title={t('pack.choice')}
      stats={stats}
      empty={empty}
      expanded={open}
      onExpand={setOpen}
      testId="wl-pack-cat-choice"
    >
      <ChoiceRows {...props} parts={parts} testId="wl-pack-choice" />
    </ExportCategory>
  )
}

/** 一处设置的几组勾选，一组一行：名字后面写它在各版本里的值。 */
export function ChoiceRows(props: {
  t: T
  catalog: HostAgentsResponse | null
  spots: readonly ChoiceSpot[]
  parts: readonly (keyof ChoiceKeep)[]
  keep: ChoiceKeep
  disabled?: boolean
  testId: string
  onKeep(keep: ChoiceKeep): void
}): React.JSX.Element {
  const { t, catalog, keep } = props
  return (
    <>
      {props.parts.map((part) => {
        const values = choicePlaces(props.spots, part).map(({ spot, choice }) => {
          const model = choice.model
          let text: string
          if (model === undefined) {
            text = choiceSummary(t, catalog, choice)
          } else {
            const provider = catalog?.providers.find(({ id }) => id === model.provider)
            text = `${provider?.name ?? model.provider} · ${modelText(t, catalog, model)}`
            if (model.effort === undefined) {
              text += ` · ${t('session.effortOf').replace('{name}', t('session.effortDefault'))}`
            }
          }
          return spot.version === undefined ? text : `v${spot.version} · ${text}`
        })
        return (
          <PackRow
            key={part}
            title={
              <>
                {t(`pack.choicePart.${part}`)} <span className={css.dir}>{values.join('、')}</span>
              </>
            }
            tip={values.join('\n')}
            checked={keep[part]}
            disabled={props.disabled}
            dim={props.disabled === true || !keep[part]}
            testId={`${props.testId}-${part}`}
            onCheck={(on) => props.onKeep({ ...keep, [part]: on })}
          />
        )
      })}
    </>
  )
}
