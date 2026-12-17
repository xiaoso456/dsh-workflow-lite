/**
 * dsh-workflow-lite — 画布连线的端口兼容判断：在既有连接点/卡片语义规则之上叠加端口契约。
 *
 * 仅当连线两端都是步骤节点且都声明了 ports 时才用端口类型约束；老图（任一端无 ports）完全放行。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/flow/linkRules
 */

import { linkAllowedByPorts } from '../../../../shared/linkRules.ts'
import { idKey, isStep } from '../../../../shared/model.ts'
import { nodeIndex } from '../../../../shared/resources.ts'
import type { WorkflowDocument } from '../../../../shared/types.ts'
import {
  type HandleLink,
  type LinkPreview,
  linkAllowed,
  previewLink,
} from '../../../model/connect.ts'

/** 画布上的连线许可判断：合并现有连接点/卡片语义规则与端口兼容规则。 */
export function canvasLinkAllowed(doc: WorkflowDocument, link: HandleLink): boolean {
  if (!linkAllowed(doc, link)) return false
  const index = nodeIndex(doc)
  const source = index.get(idKey(link.source))
  const target = index.get(idKey(link.target))
  if (source !== undefined && target !== undefined && isStep(source) && isStep(target)) {
    if (!linkAllowedByPorts(source.data, target.data)) return false
  }
  return true
}

/** 拖线预览：端口不兼容时不给预览（画布退回默认拖线色，松手不会连上）。 */
export function canvasPreviewLink(doc: WorkflowDocument, link: HandleLink): LinkPreview | null {
  if (!canvasLinkAllowed(doc, link)) return null
  return previewLink(doc, link)
}
