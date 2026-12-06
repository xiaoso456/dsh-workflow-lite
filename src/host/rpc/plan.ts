/**
 * dsh-workflow-lite — `plan/build`：把工作流编译成计划文本。
 *
 * 文件图照旧从仓储读盘；派生图没有图文件，改用**实例 / 投影里的 document** 编译
 * （`compileDocument` 只吃读进来的图，不碰磁盘）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/plan
 */

import type { WorkflowDocument } from '../../shared/types.ts'
import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import { deriveDocument, mergeSteps, shownSteps, withDerivedSettings } from '../deriveGraph.ts'
import { type CompileOptions, compileDocument, compileWorkflow } from '../plan.ts'
import { readProjection } from '../projections.ts'
import { readDerivedSettings } from '../store/derivedSettings.ts'
import {
  asRecord,
  failFrom,
  ok,
  optionalString,
  type RpcDeps,
  type RpcResult,
  requireString,
} from './shared.ts'

/**
 * 派生图当前该编译的图：先确认这张图是跟随任务的派生图，再取实例（内存，最新）或投影缓存
 * 里的 `document`；都没有（只打开过图、还没建实例）就按 phase 现场生成一份。
 * 不是这张派生图就回 `undefined`（由调用方保持原来的 `not_found`）。
 * 用户存的设置按现值再盖一次（实例 / 投影里的可能是在改设置之前生成的）。
 */
async function derivedDocument(deps: RpcDeps, name: string): Promise<WorkflowDocument | undefined> {
  const task = (await deps.follow.index()).byName.get(name)
  if (task === undefined) return undefined
  const settings = await readDerivedSettings(deps.dataDir(), name)
  const instance = deps.derived.documentOf(name)
  if (instance !== undefined) return withDerivedSettings(instance, settings)
  const projection = await readProjection(deps.dataDir(), task.fact.taskRef)
  // 投影里的图可能是任务归档**之前**生成的（资源路径还是活跃目录）：按当前 `taskDir` 重建结构。
  const rebuilt =
    projection === null
      ? undefined
      : deriveDocument({
          task: task.fact,
          steps: mergeSteps(projection.document, projection.steps),
          settings,
        })
  const document =
    rebuilt ??
    deriveDocument({
      task: task.fact,
      steps: shownSteps(task.steps, [], task.fact.phase),
      settings,
    })
  return withDerivedSettings(document, settings)
}

export async function dispatchPlan(
  deps: RpcDeps,
  endpoint: Extract<WorkflowLiteEndpoint, `plan/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  switch (endpoint) {
    case 'plan/build': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const goal = optionalString(input, 'goal')
      const cwd = optionalString(input, 'cwd')
      const options: CompileOptions = {
        ...(input.full === true ? { full: true } : {}),
        ...(goal === undefined ? {} : { goal }),
      }
      const outcome = await compileWorkflow(deps.repository, deps.dataDir(), name, options, cwd)
      // 文件图（走通了）原样返回；只有「仓储里没有这张图」（派生图的常态）才进派生分支。
      if (outcome.ok) return ok(outcome.result)
      if (outcome.error.code !== 'not_found') return failFrom(outcome.error)
      const document = await derivedDocument(deps, name)
      if (document === undefined) return failFrom(outcome.error)
      // 派生图没有保存级问题（图是现场算出来的），`problems` 给空表。
      const compiled = await compileDocument(deps.dataDir(), name, document, [], options, cwd)
      if (!compiled.ok) return failFrom(compiled.error)
      return ok(compiled.result)
    }

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}
