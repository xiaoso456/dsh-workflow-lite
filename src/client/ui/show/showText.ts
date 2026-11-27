/**
 * dsh-workflow-lite — 展示画布上的字：卡片叫什么、线上写什么、步骤状态的图标与名字。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/showText
 */

import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { memoryTitle } from '../../../shared/memoryLib.ts'
import { isInput, isResource, isStep, isTrigger } from '../../../shared/model.ts'
import { resourceTitle } from '../../../shared/resources.ts'
import type { NodeStatus } from '../../../shared/runState.ts'
import type { InputAnswer, WorkflowNode } from '../../../shared/types.ts'
import { findMemory } from '../../app/memories.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import type { ShowLine } from '../../model/showLayout.ts'
import type { IconName } from '../kit/Icon.tsx'

/** 步骤右边的状态记号。 */
export const STATUS_ICON: Record<NodeStatus, IconName> = {
  pending: 'clock',
  running: 'play',
  waiting: 'hourglass',
  done: 'check',
  failed: 'alert',
  skipped: 'skip',
}

export const STATUS_TEXT: Record<NodeStatus, LocaleKey> = {
  pending: 'run.status.pending',
  running: 'run.status.running',
  waiting: 'run.status.waiting',
  done: 'run.status.done',
  failed: 'run.status.failed',
  skipped: 'run.status.skipped',
}

/** 卡片上的名字：写了名字用名字，没写用 id（和编辑画布的卡片一样）。 */
export function labelOf(id: string, label: string | undefined): string {
  const text = label?.trim() ?? ''
  return text === '' ? id : text
}

/** 一张卡在展示画布上叫什么。 */
export function nodeTitle(
  node: WorkflowNode,
  memories: readonly MemoryEntry[] | null | undefined,
): string {
  if (isStep(node)) return labelOf(node.id, node.data.label)
  if (isInput(node)) return node.data.question.trim() === '' ? node.id : node.data.question
  if (isTrigger(node)) return labelOf(node.id, node.data.label)
  if (isResource(node)) {
    const memory = node.data.preset
    if (memory?.kind === 'memory') {
      const entry = findMemory(memories ?? null, memory.memory)
      if (entry !== undefined) return memoryTitle(entry)
    }
    return resourceTitle(node)
  }
  return (node as WorkflowNode).id
}

/** 回答写成一行。 */
export function answerText(answer: InputAnswer | undefined): string {
  if (answer === undefined) return ''
  return Array.isArray(answer) ? answer.join('、') : answer
}

/** 步骤的说明：写了说明用说明，没写用提示词的头一句。 */
export function descOf(node: WorkflowNode): string {
  if (!isStep(node)) return ''
  const desc = node.data.description?.trim() ?? ''
  if (desc !== '') return desc
  return (node.data.prompt ?? '').replace(/\s+/gu, ' ').trim().slice(0, 120)
}

/** 线上的小字：标签优先，其次是条件。 */
export function lineText(t: T, line: Pick<ShowLine, 'condition' | 'label'>): string {
  const label = line.label?.trim() ?? ''
  if (label !== '') return label
  if (line.condition === 'pass') return t('edge.pass')
  if (line.condition === 'fail') return t('edge.fail')
  return line.condition ?? ''
}
