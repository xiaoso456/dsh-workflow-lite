/**
 * dsh-workflow-lite — 步骤「执行设置」里的执行者几行：派出去做这一步的子代理、队员用哪个预设、哪个模型、哪档思考强度。
 *
 * 和触发卡片的「执行设置」同一种列表卡（{@link SummaryField} 里放不带框的下拉）：第一项都是「跟随主 agent」，
 * 选了分档的模型再多一行思考强度。设了但这台机器上用不了的（DSH 建不了执行者、预设或模型不在）名字后面挂告警图标，
 * 悬停看原因（派发时去掉那一项，不挡保存）。
 * 执行方式不是「主 agent + 子代理」「Agent Team」时这几行淡下去、底下说一句：设置留着，只是这次执行不生效。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/ExecutorFields
 */

import { executorOf, executorsApply } from '../../../shared/executor.ts'
import type { ExecutionMode, ModelChoice, NodeData } from '../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import type { T } from '../../i18n.ts'
import {
  type ChoiceIssue,
  effortOptions,
  executorIssues,
  FOLLOW,
  issueLines,
  modelKey,
  modelOptions,
  pickModel,
  presetOptions,
  withEffort,
} from '../../model/sessionChoice.ts'
import { Select } from '../kit/Select.tsx'
import { SummaryField, SummaryList } from '../panel/SummaryRow.tsx'

export function ExecutorRows(props: {
  t: T
  data: NodeData
  /** 工作流的执行方式（决定这几项生不生效）。 */
  mode: ExecutionMode | undefined
  /** 能选的预设、模型（还没读到是 `null`：只列「跟随」和已经设了的）。 */
  catalog: HostAgentsResponse | null
  onPreset(preset: string | undefined): void
  onModel(model: ModelChoice | undefined): void
}): React.JSX.Element {
  const { t, catalog } = props
  const choice = executorOf(props.data)
  const { preset, model } = choice
  const dim = !executorsApply(props.mode)
  const issues = executorIssues(catalog, choice)
  // 建不了执行者时三行都挂同一句（哪一项都不生效）。
  const unavailable = issues.find((issue) => issue.kind === 'executorUnavailable')
  const issueOf = (kinds: ChoiceIssue['kind'][]): string[] | null => {
    const found = unavailable ?? issues.find((issue) => kinds.includes(issue.kind))
    return found === undefined ? null : issueLines(t, catalog, found, 'executor')
  }
  const efforts = model === undefined ? [] : effortOptions(t, catalog, model)
  const effortRow = model !== undefined && efforts.length > 0
  const note = dim ? t('ins.executorIdle') : undefined
  return (
    <SummaryList>
      <SummaryField
        title={t('session.presetShort')}
        dim={dim}
        warn={preset === undefined ? null : issueOf(['preset', 'executorPreset'])}
        testId="wl-executor-row-preset"
      >
        <Select<string>
          plain
          t={t}
          search
          label={t('ins.executorPreset')}
          value={preset ?? FOLLOW}
          proseDesc
          testId="wl-executor-preset"
          options={presetOptions(t, catalog, preset, 'lead', undefined)}
          onChange={(value) => props.onPreset(value === FOLLOW ? undefined : value)}
        />
      </SummaryField>
      <SummaryField
        title={t('session.model')}
        dim={dim}
        note={effortRow ? undefined : note}
        warn={model === undefined ? null : issueOf(['model', 'executorModel', 'effort'])}
        testId="wl-executor-row-model"
      >
        <Select<string>
          plain
          t={t}
          search
          label={t('ins.executorModel')}
          value={modelKey(model)}
          proseDesc
          testId="wl-executor-model"
          options={modelOptions(t, catalog, model, 'lead', undefined)}
          onChange={(value) => props.onModel(pickModel(catalog, value, model))}
        />
      </SummaryField>
      {effortRow && (
        <SummaryField
          title={t('session.effortShort')}
          dim={dim}
          note={note}
          testId="wl-executor-row-effort"
        >
          <Select<string>
            plain
            label={t('session.effort')}
            value={model.effort ?? FOLLOW}
            testId="wl-executor-effort"
            options={efforts}
            onChange={(value) => props.onModel(withEffort(model, value))}
          />
        </SummaryField>
      )}
    </SummaryList>
  )
}
