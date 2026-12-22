/**
 * dsh-workflow-lite — 节点怎么称呼：提示条、版本的改动摘要里点名用。纯函数。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/nodeTitle
 */

import { isInput, isResource } from './model.ts'
import { resourceTitle } from './resources.ts'
import type { WorkflowNode } from './types.ts'

/** 点名的字数上限：问题、提示词摘要可以很长，提示条放不下。 */
const NAME_MAX = 28

/** 节点的称呼：步骤 = 显示名（没有就是 id）；资源 = 名字或第一项的简称；输入 = 问题（没写就是 id）。 */
export function nodeTitle(node: WorkflowNode): string {
  const raw = isResource(node)
    ? resourceTitle(node)
    : isInput(node)
      ? node.data.question.trim() || node.id
      : node.data.label?.trim() || node.id
  const flat = raw.replace(/\s+/gu, ' ')
  return flat.length > NAME_MAX ? `${flat.slice(0, NAME_MAX - 1)}…` : flat
}
