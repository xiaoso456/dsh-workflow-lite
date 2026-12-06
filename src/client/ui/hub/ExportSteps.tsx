/**
 * dsh-workflow-lite — 导出清单里的「步骤」：设了执行者的步骤一步一行，写法同触发卡片。
 *
 * 行首的勾 = 带上这一步的执行设置（它设了的几组一起换），行尾写带了几项；展开后各自勾「模型供应商」「Agent 预设」。
 * 缺省都不带：导入的人用工作流设置。没有步骤设了执行者时整类不出现。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/ExportSteps
 */

import { Fragment, useState } from 'react'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import type { T } from '../../i18n.ts'
import {
  choiceParts,
  type PackStep,
  type StepPick,
  stepAttached,
  stepKeep,
  toggleStep,
} from '../../model/packChoices.ts'
import { Presence } from '../motion/exits.tsx'
import { ExportCategory } from './ExportCategory.tsx'
import { ChoiceRows } from './ExportChoices.tsx'
import hub from './hub.module.css'
import css from './hubExport.module.css'
import { PackRow } from './PackRow.tsx'

export function StepCategory(props: {
  t: T
  catalog: HostAgentsResponse | null
  steps: readonly PackStep[]
  pick: StepPick
  onPick(pick: StepPick): void
}): React.JSX.Element {
  const { t, steps, pick } = props
  const [open, setOpen] = useState(true)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const kept = steps.filter((step) => stepAttached(pick, step) > 0).length
  const row = (step: PackStep): React.JSX.Element => {
    const name = step.label ?? step.step
    const attached = stepAttached(pick, step)
    const stepOpen = expanded.has(step.step)
    return (
      <Fragment key={step.step}>
        <PackRow
          title={name}
          badge={
            step.label !== undefined && (
              <span className={hub.tag} data-tone="plain">
                {step.step}
              </span>
            )
          }
          {...(step.versions.length > 0
            ? {
                tip: t('pack.inVersions').replace(
                  '{list}',
                  step.versions.map((n) => `v${n}`).join('、'),
                ),
              }
            : {})}
          end={
            attached > 0
              ? t('pack.steps.attached').replace('{n}', String(attached))
              : t('pack.steps.follow')
          }
          checked={attached > 0}
          dim={attached === 0}
          testId="wl-pack-step"
          onCheck={(on) => props.onPick(toggleStep(pick, step, on))}
          disclosure={{
            checkLabel: t('pack.steps.include').replace('{name}', name),
            expanded: stepOpen,
            onToggle: () => {
              const next = new Set(expanded)
              if (stepOpen) next.delete(step.step)
              else next.add(step.step)
              setExpanded(next)
            },
          }}
        />
        <Presence show={stepOpen}>
          <div className={css.rowKids}>
            <ChoiceRows
              t={t}
              catalog={props.catalog}
              spots={step.spots}
              parts={choiceParts(step.spots)}
              keep={stepKeep(pick, step.step)}
              testId="wl-pack-step-choice"
              onKeep={(keep) => props.onPick(new Map(pick).set(step.step, keep))}
            />
            <p className={css.choiceLine}>{t('pack.steps.choiceNote')}</p>
          </div>
        </Presence>
      </Fragment>
    )
  }
  return (
    <ExportCategory
      icon="bot"
      title={t('pack.steps.title')}
      stats={t(kept > 0 ? 'pack.catPicked' : 'pack.catNone')
        .replace('{n}', String(steps.length))
        .replace('{m}', String(kept))}
      empty={false}
      expanded={open}
      onExpand={setOpen}
      testId="wl-pack-cat-steps"
    >
      {steps.map(row)}
    </ExportCategory>
  )
}
