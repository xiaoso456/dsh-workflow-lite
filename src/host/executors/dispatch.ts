/**
 * dsh-workflow-lite — 插件派发一个步骤（`workflow_lite` 的 `dispatch` 动作）：按步骤的执行设置建一个执行者。
 *
 * 找实例（给了 id 用它，没给用会话当前的）→ 找步骤 → 拼第一条消息 → 查这台机器上用不用得上那些设置，
 * 用不上的项去掉（执行者照常建，回执里说明）→ 起名字 → 经子代理服务建出来，回名字。
 * 之后的通信由主 agent 用 DSH 自己的子代理工具做，这里不管。
 *
 * 建不了（DSH 没有能用的子代理服务，或建的时候出错）时回 `blocked`，`detail.brief` 是拼好的第一条消息：
 * 主 agent 照计划里的说明改用 `subagent`，把它原样作为 prompt，这一步照常做下去（只是设置不生效）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/executors/dispatch
 */

import { join } from 'node:path'
import { executorIssues } from '../../shared/choiceCheck.ts'
import { executorName, executorOf, isExecutorName } from '../../shared/executor.ts'
import { isStep } from '../../shared/model.ts'
import type { ExecutorChoice, ModelChoice } from '../../shared/types.ts'
import type { HostAgentsResponse } from '../../shared/wire/host.ts'
import type { InstanceTarget } from '../runs/runReader.ts'
import { fail, type Outcome } from '../store/repoResult.ts'
import { briefLabel, composeBrief } from './brief.ts'
import type { ExecutorPort } from './subagents.ts'

/** 同一步骤找空名字最多试几个序号（再多说明名字被别的东西占着，交给 DSH 报重名）。 */
const NAME_TRIES = 20

export interface DispatchDeps {
  /** 找实例（见 `RunService.locate`）。 */
  locate(id: string | undefined, session: string | undefined): Promise<Outcome<InstanceTarget>>
  /** 这台机器上能选的预设、模型（读不了回 `null`：不知道，不去掉任何项）。 */
  catalog(): Promise<HostAgentsResponse | null>
  port: ExecutorPort
}

export interface DispatchInput {
  /** 实例 id（计划里写着）；不给用会话当前的实例。 */
  instance?: string
  step: string
  /** 主 agent 给的交接内容。 */
  handoff?: string
  /** 主 agent 指定的名字（不给由插件起）。 */
  name?: string
  /** 发起的会话（找当前实例用）。 */
  session?: string
  /** 发起的 agent：执行者登记在它名下。 */
  parent: unknown
  signal: AbortSignal
}

export interface DispatchResult {
  /** 执行者的名字：之后 `send_message`、任务板指派都用它。 */
  name: string
  instance: string
  step: string
  /** 实际用上的执行设置（去掉了用不上的项）。 */
  preset?: string
  model?: ModelChoice
  /** 给主 agent 的说明（去掉了哪些设置、为什么）。 */
  notes: string[]
}

export class DispatchService {
  constructor(private readonly deps: DispatchDeps) {}

  async dispatch(input: DispatchInput): Promise<Outcome<DispatchResult>> {
    if (input.name !== undefined && !isExecutorName(input.name)) {
      return fail(
        'invalid_args',
        `执行者名字不合规矩：${input.name}（小写字母、数字、连字符，字母开头，最长 32，不能是 lead）；不给由插件起`,
      )
    }
    const located = await this.deps.locate(input.instance, input.session)
    if (!located.ok) return located
    const target = located.result
    const node = target.document.nodes.find((item) => item.id === input.step)
    if (node === undefined || !isStep(node)) {
      return fail('not_found', `实例 ${target.instance} 里没有步骤 ${input.step}`)
    }

    const label = node.data.label ?? node.id
    const brief = composeBrief({
      workflow: target.workflow,
      step: node.id,
      label,
      taskPath: join(target.tasksDir, `${node.id}.md`),
      ...(input.handoff === undefined ? {} : { handoff: input.handoff }),
    })
    const fallback = (reason: string) =>
      fail(
        'blocked',
        `插件建不了执行者（${reason}）。改用 subagent 派这一步，把 detail.brief 原样作为 prompt；这一步设的预设、模型这次不生效。`,
        { instance: target.instance, step: node.id, brief },
      )

    const support = this.deps.port.support()
    if (!support.available) return fallback(support.reason ?? '这个 DSH 不支持')

    const catalog = await this.deps.catalog()
    const { choice, notes } = usable(
      executorOf(node.data),
      catalog === null ? null : { ...catalog, executors: support },
    )

    const name =
      input.name ?? (await this.freeName(node.id, target.instance, input.parent, input.signal))
    try {
      const started = await this.deps.port.start({
        parent: input.parent,
        name,
        label: briefLabel(label),
        brief,
        ...choice,
        signal: input.signal,
      })
      return {
        ok: true,
        result: {
          name: started.name,
          instance: target.instance,
          step: node.id,
          ...choice,
          notes,
        },
      }
    } catch (error) {
      return fallback(error instanceof Error ? error.message : String(error))
    }
  }

  /** 插件起的名字：这一步第一个没被占的序号。 */
  private async freeName(
    step: string,
    instance: string,
    parent: unknown,
    signal: AbortSignal,
  ): Promise<string> {
    for (let nth = 1; nth <= NAME_TRIES; nth += 1) {
      const name = executorName(step, instance, nth)
      if (!(await this.deps.port.taken(parent, name, signal))) return name
    }
    return executorName(step, instance, NAME_TRIES + 1)
  }
}

/**
 * 去掉这台机器上用不上的设置项，每去掉一项记一句说明。
 * 模型的档位不在时只去掉档位（模型照用，用它自己的默认档）。
 */
function usable(
  choice: ExecutorChoice,
  catalog: HostAgentsResponse | null,
): { choice: ExecutorChoice; notes: string[] } {
  const notes: string[] = []
  let { preset, model } = choice
  for (const issue of executorIssues(catalog, choice)) {
    switch (issue.kind) {
      case 'executorPreset':
        preset = undefined
        notes.push('这个 DSH 的子代理后端不能指定预设，执行者用默认预设')
        break
      case 'preset':
        preset = undefined
        notes.push(`预设 ${issue.preset} 不在或坏了，执行者用默认预设`)
        break
      case 'executorModel':
        model = undefined
        notes.push('这个 DSH 的子代理后端不能指定模型，执行者用你的模型')
        break
      case 'model':
        model = undefined
        notes.push(`模型 ${issue.model.provider}/${issue.model.model} 不在，执行者用你的模型`)
        break
      case 'effort':
        if (model !== undefined) {
          const { effort: _effort, ...rest } = model
          model = rest
        }
        notes.push(`模型没有 ${issue.model.effort ?? ''} 这一档思考强度，用它的默认档`)
        break
      default:
        break
    }
  }
  return {
    choice: {
      ...(preset === undefined ? {} : { preset }),
      ...(model === undefined ? {} : { model }),
    },
    notes,
  }
}
