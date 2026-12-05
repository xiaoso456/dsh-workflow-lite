/**
 * dsh-workflow-lite — `follow/*`：派生图的暂停 / 继续。
 *
 * 派生图不能执行（四道防线），但用户可以停掉正在跑的那一轮、再发一句「继续」。
 * 两个动作都落在这张图所属的会话上：暂停 = `agent.cancel({ kind: 'user' })`，
 * 继续 = 发一条用户消息（消息里带任务与步骤，上下文被压缩后也知道停在哪）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/follow
 */

import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import { readCurrentStep } from '../workflowSteps.ts'
import {
  asRecord,
  fail,
  ok,
  optionalString,
  type RpcDeps,
  type RpcResult,
  requireString,
} from './shared.ts'

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export async function dispatchFollow(
  deps: RpcDeps,
  endpoint: Extract<WorkflowLiteEndpoint, `follow/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  switch (endpoint) {
    case 'follow/control': {
      const input = asRecord(payload)
      const action = requireString(input, 'action')
      if (action !== 'pause' && action !== 'resume') {
        return fail('invalid_args', 'action 要是 pause 或 resume')
      }
      const workflow = requireString(input, 'workflow')
      const requested = optionalString(input, 'session')
      const index = await deps.follow.index()
      const task = index.byName.get(workflow)
      if (task === undefined) {
        return fail('not_found', `图 ${workflow} 不是跟随 SpecRune 任务的派生图`)
      }
      // 任务已完成 / 已归档：派生图只是回顾，暂停 / 继续都没有意义（继续会把完成的任务再跑一轮）。
      if (task.fact.status === 'completed' || task.fact.phase === 'finish') {
        return fail('blocked', '任务已完成/已归档，无需继续')
      }
      // 从投影恢复的历史实例没有正在跟随的会话：暂停 / 继续会停到「打开列表的那个会话」上（事故）。
      if (deps.derived.restoredOf(workflow)) {
        return fail('blocked', '这是从历史恢复的实例，没有正在跟随的会话')
      }
      // 派生实例记得自己属于哪个会话：用户在别的会话里打开工作流中心，也停 / 继续对的那个。
      // 请求里的 session 只作没有实例时的回退（客户端没有当前会话时也可以点）。
      // 从投影恢复的实例（`restored`）上面已经挡掉了——它们没有正在跟随的会话。
      const session = deps.derived.sessionOf(workflow) ?? requested
      if (session === undefined) {
        return fail('blocked', '这个派生图还没有跟随的会话；先在对话里继续任务')
      }
      if (action === 'pause') {
        try {
          await deps.sessions.stop(session)
        } catch (error) {
          return fail('blocked', `暂停失败：${reasonOf(error)}`)
        }
        return ok({ action, message: '已暂停' })
      }
      const step = await readCurrentStep(deps.sessionQuery?.(), session, task.fact.taskDir)
      const title = step === null ? undefined : task.steps.find((entry) => entry.id === step)?.title
      // 以 user 来源发进会话；正文末尾注明来源（DSH 的 MessageSource 是封闭的已知 kind，
      // 不新增自定义来源——模型看到的是正文，不是 source 元数据）。
      const text =
        step === null
          ? `继续。当前任务 ${task.fact.taskRef}。（来自工作流画布）`
          : `继续。当前任务 ${task.fact.taskRef}，进行到步骤 ${step}（${title ?? ''}）。（来自工作流画布）`
      try {
        await deps.sessions.send(session, text)
      } catch (error) {
        return fail('blocked', `继续失败：${reasonOf(error)}`)
      }
      return ok({ action, message: text })
    }

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}
