/**
 * dsh-workflow-lite — 步骤的执行设置：派出去做这一步的执行者用哪个 agent 预设、哪个模型、哪档思考强度。
 *
 * 只在执行方式是「主 agent + 子代理」或「Agent Team」时有用：设了的步骤由插件派发（`workflow_lite` 的
 * `dispatch` 动作），插件按设置建好执行者；「串行」由主 agent 自己做，「自动」不保证派出去，设置留着但不生效。
 * 建好之后的通信（再交活、查名字、任务板指派）都走 DSH 自己的子代理工具，插件只管建。
 *
 * 执行者的名字只在这一次执行里有效：步骤 id 转成子代理认的写法，末尾接实例 id 的末 4 位
 * （同一个会话跑第二次不会撞名，也不会交回给上一次的执行者）；同一步骤的第二个执行者起在中间加序号。
 *
 * 纯函数，不碰磁盘、不 import DSH 包。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/executor
 */

import { readExecutorChoice } from './sessionChoice.ts'
import type { ExecutionMode, ExecutorChoice, NodeData, WorkflowSettings } from './types.ts'

/** 这一步设的执行设置（没设的项不出现）。 */
export function executorOf(data: NodeData): ExecutorChoice {
  return readExecutorChoice({ ...data })
}

/** 这一步设了执行设置（预设或模型）。 */
export function hasExecutor(data: NodeData): boolean {
  return data.preset !== undefined || data.model !== undefined
}

/** 这种执行方式下步骤的执行设置生效（派出执行者的两种）。 */
export function executorsApply(mode: ExecutionMode | undefined): boolean {
  return mode === 'subagent' || mode === 'team'
}

/** 工作流设置下这一步由插件派发：执行方式派得出执行者、步骤设了执行设置。 */
export function dispatchedByPlugin(
  settings: WorkflowSettings | undefined,
  data: NodeData,
): boolean {
  return executorsApply(settings?.mode) && hasExecutor(data)
}

/** 子代理名字的规矩（DSH）：小写字母、数字、连字符，字母开头，最长 32。 */
export const EXECUTOR_NAME_MAX = 32
const EXECUTOR_NAME = /^[a-z][a-z0-9-]*$/u

/** 合不合子代理名字的规矩（`lead` 留给主 agent）。 */
export function isExecutorName(name: string): boolean {
  return name.length <= EXECUTOR_NAME_MAX && EXECUTOR_NAME.test(name) && name !== 'lead'
}

/** 步骤 id 转成子代理名字的写法：小写，别的字符换成连字符，不以数字开头。 */
function nameBase(step: string): string {
  const base = step
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  if (base === '') return 'step'
  return /^[a-z]/u.test(base) ? base : `s-${base}`
}

/**
 * 执行者的名字：`<步骤>-<实例末 4 位>`；同一步骤的第 `nth` 个（从 2 起）是 `<步骤>-<nth>-<实例末 4 位>`。
 * 超长时截步骤那一段。
 */
export function executorName(step: string, instance: string, nth = 1): string {
  const suffix = instance
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '')
    .slice(-4)
  const tail = `${nth > 1 ? `-${String(nth)}` : ''}${suffix === '' ? '' : `-${suffix}`}`
  const base = nameBase(step)
    .slice(0, EXECUTOR_NAME_MAX - tail.length)
    .replace(/-+$/u, '')
  return `${base}${tail}`
}
