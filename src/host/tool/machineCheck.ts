/**
 * dsh-workflow-lite — 工具里「这台机器才有的问题」：设下的预设、模型、权限、步骤的执行设置、资源里的 MCP 服务，
 * 对着这台 DSH 的清单看用不用得上。
 *
 * 两处用：写入时只查这次写下的那一份（随返回值带回 `warnings`），`check` 查整张图。
 * 都只提醒不挡：执行时回退默认（预设、模型、权限）、派发时去掉那一项（执行设置）、它的工具不出现（MCP）。
 * 清单读不到、宿主没给这块能力时不查（不知道就不算用不了）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/tool/machineCheck
 */

import { executorsApply } from '../../shared/executor.ts'
import type { McpCatalog } from '../../shared/mcp/catalog.ts'
import { mcpItemIssues, mcpSpots } from '../../shared/mcp/check.ts'
import { documentChoices, hasSessionChoice } from '../../shared/sessionChoice.ts'
import type {
  ExecutorChoice,
  ResourceItem,
  SessionChoice,
  ToolWarning,
  WorkflowDocument,
} from '../../shared/types.ts'
import type { ExecutorSupport, HostAgentsResponse } from '../../shared/wire/host.ts'
import { choiceWarnings, executorWarnings } from './choiceArgs.ts'

/** 查这几样要用到的宿主能力（`ToolDeps` 的子集）。 */
export interface MachineDeps {
  /** 能选的预设、模型、权限。 */
  sessions?: { catalog(): Promise<HostAgentsResponse> }
  /** 插件能不能按步骤的执行设置建子代理。 */
  executors?: () => ExecutorSupport
  /** 这台 DSH 配的 MCP 服务。 */
  mcp?: () => McpCatalog
}

/** 写下的预设、模型、权限在这台机器上用不用得上。 */
export async function checkChoice(
  deps: MachineDeps,
  choice: SessionChoice,
): Promise<ToolWarning[]> {
  if (deps.sessions === undefined || !hasSessionChoice(choice)) return []
  return choiceWarnings(choice, await sessionCatalog(deps))
}

/** 写下的执行设置在这台机器上用不用得上。 */
export async function checkExecutor(
  deps: MachineDeps,
  choice: ExecutorChoice,
): Promise<ToolWarning[]> {
  if (choice.preset === undefined && choice.model === undefined) return []
  return executorWarnings(choice, await executorCatalog(deps))
}

/** 资源里写的 MCP 服务在这台 DSH 上用不用得上。 */
export function mcpWarnings(deps: MachineDeps, items: readonly ResourceItem[]): ToolWarning[] {
  if (deps.mcp === undefined || !items.some((item) => item.kind === 'mcp')) return []
  return mcpItemIssues(deps.mcp(), items).map(({ name, kind }) => ({
    level: 'warning',
    code: 'mcp_unavailable',
    message:
      kind === 'missing'
        ? `这台 DSH 没有配 MCP 服务 ${name}（或名字不对，以 host_info 的 mcp 为准），执行时它的工具不会出现`
        : `MCP 服务 ${name} 在这台 DSH 里停用了，执行时它的工具不会出现`,
  }))
}

/**
 * 整张图里这台机器上用不上的设置：工作流设置、各步骤的执行设置、资源里的 MCP 服务。
 * 触发卡片上的不在这里（`read` 那张卡片时给）；执行方式用不上执行设置时步骤的不报（图的校验已经提示不生效）；
 * DSH 建不了执行者时不分步骤，只报一条。
 */
export async function machineWarnings(
  deps: MachineDeps,
  doc: WorkflowDocument,
): Promise<ToolWarning[]> {
  const warnings: ToolWarning[] = []
  const spots = documentChoices(doc).filter((spot) => spot.node === undefined)
  const workflow = spots.find((spot) => spot.step === undefined)
  if (workflow !== undefined && deps.sessions !== undefined) {
    for (const warning of choiceWarnings(workflow.choice, await sessionCatalog(deps))) {
      warnings.push({ ...warning, message: `工作流设置：${warning.message}` })
    }
  }
  const steps = executorsApply(doc.settings?.mode)
    ? spots.filter((spot) => spot.step !== undefined)
    : []
  const catalog = steps.length === 0 ? null : await executorCatalog(deps)
  let unavailable = false
  for (const spot of steps) {
    if (spot.step === undefined) continue
    for (const warning of executorWarnings(spot.choice, catalog)) {
      if (catalog?.executors?.available === false) {
        if (unavailable) continue
        unavailable = true
        warnings.push(warning)
        continue
      }
      warnings.push({
        ...warning,
        message: `步骤「${spot.label ?? spot.step}」的执行设置：${warning.message}`,
        nodes: [spot.step],
      })
    }
  }
  if (deps.mcp !== undefined) {
    for (const spot of mcpSpots(deps.mcp(), doc)) {
      warnings.push({
        level: 'warning',
        code: 'mcp_unavailable',
        message:
          spot.kind === 'missing'
            ? `资源 ${spot.title} 里的 MCP 服务 ${spot.name} 这台 DSH 没有配（或名字不对，以 host_info 的 mcp 为准），执行时它的工具不会出现`
            : `资源 ${spot.title} 里的 MCP 服务 ${spot.name} 在这台 DSH 里停用了，执行时它的工具不会出现`,
        nodes: [spot.node],
      })
    }
  }
  return warnings
}

async function sessionCatalog(deps: MachineDeps): Promise<HostAgentsResponse | undefined> {
  return deps.sessions?.catalog().catch(() => undefined)
}

/** 带上「能不能建执行者」的清单；没有这块能力或读不到是 `null`。 */
async function executorCatalog(deps: MachineDeps): Promise<HostAgentsResponse | null> {
  if (deps.sessions === undefined || deps.executors === undefined) return null
  const catalog = await sessionCatalog(deps)
  return catalog === undefined ? null : { ...catalog, executors: deps.executors() }
}
