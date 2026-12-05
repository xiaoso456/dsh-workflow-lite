/**
 * dsh-workflow-lite — 新建会话用的 Agent 预设、模型、运行权限：`configure` 的参数怎么读，
 * 写下的值在这台机器上有没有（没有只提醒，照样存：执行时回退默认，换台机器可能就有了）。
 *
 * `write_node` 的 `preset` / `model`（步骤的执行设置）同形，核对见 {@link executorWarnings}。
 *
 * 可选的清单由 `host_info` 给出（见 `hostInfo.ts`），和画布上的选择框是同一份。
 * @module @xiaoso/dsh-workflow-lite/host/tool/choiceArgs
 */

import { executorIssues } from '../../shared/choiceCheck.ts'
import { readModelChoice } from '../../shared/sessionChoice.ts'
import type { ExecutorChoice, ModelChoice, SessionChoice, ToolWarning } from '../../shared/types.ts'
import type { HostAgentsResponse } from '../../shared/wire/host.ts'
import type { SettingsPatch } from '../store/repoNodes.ts'

/** `model` 参数（`configure` 与 `write_trigger` 的 `launch.model` 同形）。 */
export interface ModelArgs {
  provider?: string
  model?: string
  effort?: string
}

/** `configure` 里和新建会话有关的三项。 */
export interface ChoiceArgs {
  preset?: string
  model?: ModelArgs | null
  permission?: string
}

/** 三项参数 → 仓储的设置改动；形状不对回一句给模型看的错。 */
export function choicePatchOf(
  args: ChoiceArgs,
): Pick<SettingsPatch, 'preset' | 'model' | 'permission'> | string {
  const patch: Pick<SettingsPatch, 'preset' | 'model' | 'permission'> = {}
  for (const key of ['preset', 'permission'] as const) {
    const value = args[key]
    if (value === undefined) continue
    if (typeof value !== 'string') return `${key} 要是文字（空串 = 跟随默认）`
    patch[key] = value.trim()
  }
  if (args.model !== undefined) {
    if (args.model === null) patch.model = null
    else {
      const model = readModelChoice(args.model)
      if (model === undefined) return 'model 要写成 { provider, model, effort }（null = 跟随默认）'
      patch.model = model
    }
  }
  return patch
}

/** 有没有给其中任何一项。 */
export function hasChoiceArgs(args: ChoiceArgs): boolean {
  return args.preset !== undefined || args.model !== undefined || args.permission !== undefined
}

function warn(message: string): ToolWarning {
  return { level: 'warning', code: 'choice_unavailable', message }
}

/**
 * 写下的预设、模型、权限这台机器上用不上的，各回一条警告（执行时会回退默认）。
 * 列不出清单（没有会话服务）时不查。
 */
export function choiceWarnings(
  choice: SessionChoice,
  catalog: HostAgentsResponse | undefined,
): ToolWarning[] {
  if (catalog === undefined || catalog.unavailable !== undefined) return []
  const warnings: ToolWarning[] = []
  if (choice.preset !== undefined) {
    const preset = catalog.presets.find((entry) => entry.id === choice.preset)
    if (preset === undefined) {
      warnings.push(warn(`没有 Agent 预设 ${choice.preset}，执行时会用默认预设`))
    } else if (preset.broken !== undefined) {
      warnings.push(warn(`Agent 预设 ${choice.preset} 现在用不了：${preset.broken}`))
    }
  }
  if (choice.model !== undefined) warnings.push(...modelWarnings(choice.model, catalog))
  if (choice.permission !== undefined) {
    const permissions = catalog.permissions
    if (permissions === undefined) {
      warnings.push(warn('这个 DSH 不能给新会话设运行权限，执行时用默认权限'))
    } else if (!permissions.options.some((entry) => entry.id === choice.permission)) {
      warnings.push(warn(`没有运行权限 ${choice.permission}，执行时用默认权限`))
    }
  }
  return warnings
}

function modelWarnings(choice: ModelChoice, catalog: HostAgentsResponse): ToolWarning[] {
  if (catalog.modelSelectable === false) {
    return [warn('这个 DSH 不能只给一个会话换模型，执行时用默认模型')]
  }
  // 读不出模型列表的服务商查不了，不算没有。
  if (catalog.failures.some((failure) => failure.id === choice.provider)) return []
  const provider = catalog.providers.find((entry) => entry.id === choice.provider)
  if (provider === undefined) return [warn(`没有服务商 ${choice.provider}，执行时用默认模型`)]
  const model = provider.models.find((entry) => entry.id === choice.model)
  if (model === undefined) {
    return [warn(`服务商 ${choice.provider} 没有模型 ${choice.model}，执行时用默认模型`)]
  }
  if (
    choice.effort !== undefined &&
    model.efforts.length > 0 &&
    !model.efforts.some((effort) => effort.id === choice.effort)
  ) {
    return [warn(`模型 ${choice.model} 没有思考强度 ${choice.effort}，执行时用它的默认档`)]
  }
  return []
}

/**
 * 步骤的执行设置这台机器上用不上的，各回一条警告（派发时去掉那一项）。
 * @param catalog - 带上 `executors` 的清单；读不到（`null`）时不查。
 */
export function executorWarnings(
  choice: ExecutorChoice,
  catalog: HostAgentsResponse | null,
): ToolWarning[] {
  return executorIssues(catalog, choice).map((issue) => {
    switch (issue.kind) {
      case 'executorUnavailable':
        return warn(
          `插件在这个 DSH 上建不了执行者${issue.reason === undefined ? '' : `（${issue.reason}）`}，这一步照常用 subagent 派，执行设置不生效`,
        )
      case 'executorPreset':
        return warn('这个 DSH 的子代理不能指定预设，派发时用默认预设')
      case 'executorModel':
        return warn('这个 DSH 的子代理不能指定模型，派发时用主 agent 的模型')
      case 'preset':
        return warn(`没有 Agent 预设 ${issue.preset}（或现在用不了），派发时用默认预设`)
      case 'model':
        return warn(
          `没有模型 ${issue.model.provider}/${issue.model.model}，派发时用主 agent 的模型`,
        )
      case 'effort':
        return warn(
          `模型 ${issue.model.model} 没有思考强度 ${issue.model.effort ?? ''}，派发时用它的默认档`,
        )
      default:
        return warn('执行设置在这台机器上用不上')
    }
  })
}
