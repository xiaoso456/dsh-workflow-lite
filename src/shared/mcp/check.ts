/**
 * dsh-workflow-lite — 资源里写的 MCP 服务在这台机器上用不用得上：对着 DSH 的服务清单（`McpCatalog`）查。
 *
 * 和执行设置（`choiceCheck.ts`）一样是「这台机器才有的问题」：图本身没错，换台机器、在 DSH 里配好或启用就没了，
 * 所以不进图的校验。界面在「检查」里列出来，工具写资源时回警告；都不挡保存，执行时它的工具不会出现。
 *
 * 清单没读到（`null`）或这台 DSH 看不出 MCP 配置（`available` 为假）时不算用不了（不知道）；
 * 清单没列全（`complete` 为假）时，列出来的照样分启用、停用，没列出来的不算「没有配」（不知道）。纯函数。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/mcp/check
 */

import { isResource } from '../model.ts'
import { resourceTitle } from '../resources.ts'
import type { ResourceItem, WorkflowDocument } from '../types.ts'
import type { McpCatalog } from './catalog.ts'

/** 一项 MCP 服务在这台 DSH 上的样子：启用、停用、没配（或名字不对）。 */
export type McpState = 'enabled' | 'disabled' | 'missing'

/** 用不上的原因。 */
export type McpIssueKind = Exclude<McpState, 'enabled'>

/** 一项 MCP 服务在这台 DSH 上的样子；不知道是 `null`。 */
export function mcpState(catalog: McpCatalog | null, name: string): McpState | null {
  const wanted = name.trim()
  if (catalog === null || !catalog.available || wanted === '') return null
  const server = catalog.servers.find((entry) => entry.name === wanted)
  if (server !== undefined) return server.enabled ? 'enabled' : 'disabled'
  return catalog.complete ? 'missing' : null
}

/** 一项 MCP 服务用不用得上；用得上或不知道是 `null`。 */
export function mcpIssue(catalog: McpCatalog | null, name: string): McpIssueKind | null {
  const state = mcpState(catalog, name)
  return state === 'enabled' ? null : state
}

/** 资源里几项 MCP 服务里用不上的（同名只报一次）。 */
export function mcpItemIssues(
  catalog: McpCatalog | null,
  items: readonly ResourceItem[],
): { name: string; kind: McpIssueKind }[] {
  const issues: { name: string; kind: McpIssueKind }[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'mcp') continue
    const name = item.value.trim()
    if (seen.has(name)) continue
    seen.add(name)
    const kind = mcpIssue(catalog, name)
    if (kind !== null) issues.push({ name, kind })
  }
  return issues
}

/** 图里用不上的 MCP 服务：哪张资源卡、哪个服务、为什么。 */
export interface McpSpot {
  node: string
  /** 资源卡的称呼（和别的问题里一样）。 */
  title: string
  name: string
  kind: McpIssueKind
}

export function mcpSpots(catalog: McpCatalog | null, doc: WorkflowDocument): McpSpot[] {
  const spots: McpSpot[] = []
  for (const node of doc.nodes) {
    if (!isResource(node)) continue
    for (const issue of mcpItemIssues(catalog, node.data.items)) {
      spots.push({ node: node.id, title: resourceTitle(node), ...issue })
    }
  }
  return spots
}

/** 图里写到的 MCP 服务名（去重、排序）：没有就不必读清单；换了才要重读。 */
export function mcpNames(doc: WorkflowDocument | null): string[] {
  if (doc === null) return []
  const names = new Set<string>()
  for (const node of doc.nodes) {
    if (!isResource(node)) continue
    for (const item of node.data.items) {
      if (item.kind === 'mcp' && item.value.trim() !== '') names.add(item.value.trim())
    }
  }
  return [...names].sort()
}
