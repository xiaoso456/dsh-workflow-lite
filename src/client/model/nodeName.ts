/**
 * dsh-workflow-lite — 复制出来的副本怎么起名（节点怎么称呼见 `shared/nodeTitle.ts`）。纯函数，不碰界面。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/nodeName
 */

import { isInput } from '../../shared/model.ts'
import type { WorkflowDocument } from '../../shared/types.ts'

/** 复制出来的副本叫什么：原名后面接「副本」，已有就依次「副本 2」「副本 3」…（`taken` = 图里已有的名字）。 */
export function copyTitle(label: string, suffix: string, taken: ReadonlySet<string>): string {
  const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const base = label.replace(new RegExp(`\\s+${escaped}(?:\\s+\\d+)?$`, 'u'), '')
  const first = `${base} ${suffix}`
  if (!taken.has(first)) return first
  for (let n = 2; ; n += 1) {
    const candidate = `${first} ${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/** 图里节点已用的显示名（步骤、资源的 `label`），给 {@link copyTitle} 避重。 */
export function takenLabels(doc: WorkflowDocument): Set<string> {
  const names = new Set<string>()
  for (const node of doc.nodes) {
    if (isInput(node)) continue
    const label = node.data.label?.trim()
    if (label !== undefined && label !== '') names.add(label)
  }
  return names
}
