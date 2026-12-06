/**
 * dsh-workflow-lite — 「检查」里这台机器才有的问题：工作流设置、步骤的执行设置里设了但这台机器上用不了的预设、模型、权限，
 * 以及资源里写了但这台 DSH 没配或停用的 MCP 服务。
 *
 * 图本身的问题由校验算（跟着图走，换台机器还是那些）；这里的要对着 DSH 的清单看，换台机器、升级 DSH 就可能没了，
 * 所以在界面上单独算一份、并进同一个列表。都是警告：执行时回退（新建会话用默认的，执行者跟随主 agent，
 * MCP 服务的工具不出现），不挡保存。
 * 执行方式用不上执行设置时步骤那几条不报（校验已经提示「不生效」）；DSH 建不了执行者时不分步骤，只报一条。
 *
 * 纯计算。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/hostProblems
 */

import { executorsApply } from '../../shared/executor.ts'
import type { McpCatalog } from '../../shared/mcp/catalog.ts'
import { mcpSpots } from '../../shared/mcp/check.ts'
import { documentChoices } from '../../shared/sessionChoice.ts'
import type { ValidationProblem, WorkflowDocument } from '../../shared/types.ts'
import type { HostAgentsResponse } from '../../shared/wire/host.ts'
import type { T } from '../i18n.ts'
import { choiceIssues, executorIssues, issueLines } from './sessionChoice.ts'

/** 这张图里有没有要对着清单查的设置（没有就不必读清单）。 */
export function needsCatalog(doc: WorkflowDocument | null): boolean {
  return doc !== null && documentChoices(doc).some((spot) => spot.node === undefined)
}

/**
 * @param catalog - 预设、模型、权限的清单；没读到不查这几项。
 * @param mcp - MCP 服务清单；没读到不查 MCP。
 */
export function hostProblems(
  t: T,
  catalog: HostAgentsResponse | null,
  doc: WorkflowDocument | null,
  mcp: McpCatalog | null = null,
): ValidationProblem[] {
  if (doc === null) return []
  return [...choiceProblems(t, catalog, doc), ...mcpProblems(t, mcp, doc)]
}

function mcpProblems(t: T, mcp: McpCatalog | null, doc: WorkflowDocument): ValidationProblem[] {
  return mcpSpots(mcp, doc).map((spot) => ({
    level: 'warning',
    code: 'mcp_unavailable',
    message: t(spot.kind === 'missing' ? 'issues.host.mcpMissing' : 'issues.host.mcpDisabled')
      .replace('{name}', spot.title)
      .replace('{server}', spot.name),
    node: spot.node,
  }))
}

function choiceProblems(
  t: T,
  catalog: HostAgentsResponse | null,
  doc: WorkflowDocument,
): ValidationProblem[] {
  if (catalog === null) return []
  const problems: ValidationProblem[] = []
  const applies = executorsApply(doc.settings?.mode)
  let unavailable = false
  for (const spot of documentChoices(doc)) {
    // 触发卡片上的在卡片面板里标（它们只在那张卡触发时用）。
    if (spot.node !== undefined) continue
    if (spot.step === undefined) {
      for (const issue of choiceIssues(catalog, spot.choice)) {
        problems.push(
          warning(
            t('issues.host.workflow').replace('{text}', issueLines(t, catalog, issue).join(' ')),
          ),
        )
      }
      continue
    }
    if (!applies) continue
    const name = spot.label ?? spot.step
    for (const issue of executorIssues(catalog, spot.choice)) {
      if (issue.kind === 'executorUnavailable') {
        // 这个 DSH 建不了执行者：设了的步骤都一样，只报一条。
        if (!unavailable) {
          unavailable = true
          problems.push(warning(issueLines(t, catalog, issue, 'executor').join(' ')))
        }
        continue
      }
      problems.push({
        ...warning(
          t('issues.host.step')
            .replace('{name}', name)
            .replace('{text}', issueLines(t, catalog, issue, 'executor').join(' ')),
        ),
        node: spot.step,
      })
    }
  }
  return problems
}

function warning(message: string): ValidationProblem {
  return { level: 'warning', code: 'choice_unavailable', message }
}
