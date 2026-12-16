/**
 * dsh-workflow-lite — 包里的 skill 怎么落到本机：每个 skill 的处理方式（装 / 不装、保留 / 覆盖 / 换名安装），
 * 和要往 skill 目录写东西时的「我确认」。导入预览和从来源更新共用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/import/SkillChoice
 */

import type { PackSkillAction, PackSkillPreview } from '../../../../shared/pack.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { skillChoices } from '../../../model/pack.ts'
import { Segmented } from '../../kit/Segmented.tsx'
import { Checkbox } from '../../motion/marks.tsx'
import css from './skillChoice.module.css'

function actionLabel(action: PackSkillAction, isNew: boolean): LocaleKey {
  if (action === 'install') return 'pack.skill.install'
  if (action === 'skip') return isNew ? 'pack.skill.skip' : 'pack.skill.keep'
  return action === 'overwrite' ? 'pack.skill.overwrite' : 'pack.skill.rename'
}

/** 一个 skill 的处理方式；只有一种可选（本机一样的）时不画。 */
export function SkillActionSwitch(props: {
  t: T
  skill: PackSkillPreview
  value: PackSkillAction
  testId: string
  onChange(next: PackSkillAction): void
}): React.JSX.Element | null {
  const { t, skill } = props
  const choices = skillChoices(skill)
  if (choices.length < 2) return null
  return (
    <Segmented<PackSkillAction>
      label={skill.name}
      value={props.value}
      testId={props.testId}
      options={choices.map((value) => ({
        value,
        label: t(actionLabel(value, skill.state === 'new')),
      }))}
      onChange={props.onChange}
    />
  )
}

/** 「我确认」：skill 里的脚本会被 agent 执行，往 `root` 里写之前要人点头。 */
export function SkillTrust(props: {
  t: T
  root: string
  checked: boolean
  testId: string
  onChange(checked: boolean): void
}): React.JSX.Element {
  return (
    <label className={css.trust}>
      <Checkbox
        className={css.check}
        checked={props.checked}
        data-testid={props.testId}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.t('pack.trust').replace('{dir}', props.root)}</span>
    </label>
  )
}
