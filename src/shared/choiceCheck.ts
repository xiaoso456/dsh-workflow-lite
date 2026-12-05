/**
 * dsh-workflow-lite — 设下的预设、模型、权限在这台机器上用不用得上：对着 DSH 的清单（`HostAgentsResponse`）查。
 *
 * 两处用：新建会话用的设置（工作流设置、触发卡片，{@link choiceIssues}），和步骤的执行设置
 * （{@link executorIssues}：执行者由插件经 DSH 的子代理服务建，能不能指定预设、模型看 `catalog.executors`）。
 * 界面上标出来、问题列表里列出来，宿主派发时据此去掉用不上的项（执行时回退，不挡保存）。
 *
 * 清单没读到（`null`）、DSH 里没有会话服务、服务商读不出列表时不算用不了（不知道）。纯函数。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/choiceCheck
 */

import type { ExecutorChoice, ModelChoice, SessionChoice } from './types.ts'
import type { HostAgentsResponse, ModelEntry } from './wire/host.ts'

/** 设了但这台机器上用不了的一项：执行时会回退。 */
export type ChoiceIssue =
  | { kind: 'preset'; preset: string }
  | { kind: 'model'; model: ModelChoice }
  | { kind: 'effort'; model: ModelChoice }
  | { kind: 'unsupported' }
  | { kind: 'permission'; permission: string }
  | { kind: 'permissionUnsupported' }
  /** 这个 DSH 建不了执行者：设了执行设置的步骤照常派，设置不生效。 */
  | { kind: 'executorUnavailable'; reason?: string }
  /** 能建执行者，但不能给它指定预设 / 模型。 */
  | { kind: 'executorPreset' }
  | { kind: 'executorModel' }

/** 清单里的这个模型（没有回 `undefined`）。 */
export function catalogModel(
  catalog: HostAgentsResponse | null,
  choice: Pick<ModelChoice, 'provider' | 'model'>,
): ModelEntry | undefined {
  return catalog?.providers
    .find((entry) => entry.id === choice.provider)
    ?.models.find((entry) => entry.id === choice.model)
}

/** 预设在不在、坏没坏（列不出预设时不算用不了）。 */
function presetIssues(catalog: HostAgentsResponse, preset: string | undefined): ChoiceIssue[] {
  if (preset === undefined || catalog.presets.length === 0) return []
  const entry = catalog.presets.find((item) => item.id === preset)
  return entry === undefined || entry.broken !== undefined ? [{ kind: 'preset', preset }] : []
}

/** 模型在不在、这一档有没有（服务商读不出列表时不算用不了）。 */
function modelIssues(catalog: HostAgentsResponse, model: ModelChoice): ChoiceIssue[] {
  if (catalog.failures.some((entry) => entry.id === model.provider)) return []
  const entry = catalogModel(catalog, model)
  if (entry === undefined) return [{ kind: 'model', model }]
  if (model.effort !== undefined && !entry.efforts.some((level) => level.id === model.effort))
    return [{ kind: 'effort', model }]
  return []
}

/** 新建会话用的一份设置在这台机器上能不能用。 */
export function choiceIssues(
  catalog: HostAgentsResponse | null,
  choice: SessionChoice,
): ChoiceIssue[] {
  if (catalog === null || catalog.unavailable !== undefined) return []
  const issues: ChoiceIssue[] = [...presetIssues(catalog, choice.preset)]
  const { model, permission } = choice
  if (model !== undefined) {
    if (catalog.modelSelectable === false) issues.push({ kind: 'unsupported' })
    else issues.push(...modelIssues(catalog, model))
  }
  if (permission !== undefined) {
    const list = catalog.permissions
    if (list === undefined) issues.push({ kind: 'permissionUnsupported' })
    else if (!list.options.some((option) => option.id === permission))
      issues.push({ kind: 'permission', permission })
  }
  return issues
}

/**
 * 步骤的执行设置在这台机器上能不能用：先看插件建不建得了执行者、能不能指定这一项，再看预设、模型在不在。
 * 建不了时只报这一条（别的查了也用不上）。
 */
export function executorIssues(
  catalog: HostAgentsResponse | null,
  choice: ExecutorChoice,
): ChoiceIssue[] {
  if (catalog === null || (choice.preset === undefined && choice.model === undefined)) return []
  const support = catalog.executors
  if (support !== undefined && !support.available) {
    return [
      {
        kind: 'executorUnavailable',
        ...(support.reason === undefined ? {} : { reason: support.reason }),
      },
    ]
  }
  const listed = catalog.unavailable === undefined
  const issues: ChoiceIssue[] = []
  if (choice.preset !== undefined) {
    if (support !== undefined && !support.preset) issues.push({ kind: 'executorPreset' })
    else if (listed) issues.push(...presetIssues(catalog, choice.preset))
  }
  if (choice.model !== undefined) {
    if (support !== undefined && !support.model) issues.push({ kind: 'executorModel' })
    else if (listed) issues.push(...modelIssues(catalog, choice.model))
  }
  return issues
}
