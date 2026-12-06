/**
 * dsh-workflow-lite — 插件怎么用 DSH 的子代理服务（`subagents`）建执行者：一个 {@link ExecutorPort}，
 * 外加这个 DSH 能做到哪一步（{@link ExecutorPort.support}）。
 *
 * 子代理服务是可选注入的，不写进插件的依赖声明和启动依赖：写进去的话版本对不上时宿主会整个跳过插件。
 * 用到的成员按结构声明在这一处：要 0.2.2 起的那一版——子代理有名字（`resolveName`），`startActivation` 收平铺的参数。
 * 0.2.1 也有 `startActivation`，但参数套在 `request` 里、子代理没有名字，按名字找回、任务板指派都无从谈起，
 * 所以当作建不了；哪个不在就当这一项做不到，设了执行设置的步骤由主 agent 照常用 `subagent` 派。
 *
 * 建出来的执行者是普通的子代理：登记在主 agent 名下、按名字可找，做完宿主自动把结果通知主 agent；
 * 之后的通信（`send_message`、`list_agents`、任务板）都走 DSH 自己的工具，插件不管。
 *
 * @module @xiaoso/dsh-workflow-lite/host/executors/subagents
 */

import type { ModelChoice } from '../../shared/types.ts'
import type { ExecutorSupport } from '../../shared/wire/host.ts'

/** 新建一个独立上下文的执行者用的后端（DSH 自带的进程内 spawn）。 */
export const SPAWN_PROVIDER = 'spawn'

/** 子代理服务里用到的成员（DSH 0.2.2 起的形状；按结构声明，不依赖它的类型包）。 */
interface SubagentServiceLike {
  startActivation(spec: {
    provider: string
    label: string
    name?: string
    prompt: { type: 'text'; text: string }[]
    parent: unknown
    agentPreset?: string
    agentOptions?: { provider?: string; model?: string; reasoningEffort?: string | undefined }
    maxDepth?: number
    signal: AbortSignal
    delivery: 'parent'
  }): Promise<{ name: string }>
  getProvider?(
    name: string,
  ): { capabilities?: { agentPreset?: boolean; agentOptions?: boolean } } | undefined
  resolveMaxDepth?(configured: undefined): number | undefined
  /**
   * 按名字找子代理，回它的会话 id；有它说明子代理有名字。
   * 找不到时单个词原样回来（DSH 当它可能就是会话 id），带 `/` 的路径找不到才抛。
   */
  resolveName(sender: unknown, name: string, signal?: AbortSignal): Promise<unknown>
}

/** 建一个执行者要的。 */
export interface ExecutorStart {
  /** 发起的 agent（主 agent）：执行者登记在它名下，做完通知它。 */
  parent: unknown
  name: string
  /** 子智能体列表里显示的一句话。 */
  label: string
  /** 执行者收到的第一条消息。 */
  brief: string
  preset?: string
  model?: ModelChoice
  signal: AbortSignal
}

export interface ExecutorPort {
  /** 这个 DSH 能不能建执行者、能不能指定预设与模型。每次现查（子代理后端可能重载）。 */
  support(): ExecutorSupport
  /** 主 agent 名下这个名字被占了没有；查不了回 `false`（交给建的时候报重名）。 */
  taken(parent: unknown, name: string, signal: AbortSignal): Promise<boolean>
  /** 建执行者，回它的名字。建不了就抛（调用方退回成让主 agent 用 `subagent` 派）。 */
  start(input: ExecutorStart): Promise<{ name: string }>
}

/** 建不了时的原因（写给人看）。 */
const NO_SERVICE = '这个 DSH 里没有子代理服务'
const NO_START = '这个 DSH 的子代理服务太旧，要 0.2.2 或更新'
const NO_SPAWN = '这个 DSH 没有新建子代理的后端（spawn）'

/**
 * 按 DSH 的子代理服务做一个 {@link ExecutorPort}。
 * @param service - 现取子代理服务（不在回 `undefined`）。
 */
export function createExecutorPort(service: () => unknown): ExecutorPort {
  const current = (): SubagentServiceLike | undefined => {
    const found = service() as Partial<SubagentServiceLike> | undefined | null
    return found !== undefined && found !== null && usable(found) ? found : undefined
  }

  return {
    support() {
      const found = service() as Partial<SubagentServiceLike> | undefined | null
      if (found === undefined || found === null) return unavailable(NO_SERVICE)
      if (!usable(found)) return unavailable(NO_START)
      if (typeof found.getProvider !== 'function') {
        // 查不了后端的能力：照能建算，指定不了的那一项建的时候由 DSH 报出来。
        return { available: true, preset: true, model: true }
      }
      const spawn = found.getProvider(SPAWN_PROVIDER)
      if (spawn === undefined) return unavailable(NO_SPAWN)
      const caps = spawn.capabilities ?? {}
      const preset = caps.agentPreset === true
      const model = caps.agentOptions === true
      return {
        available: true,
        preset,
        model,
        ...(preset && model ? {} : { reason: '这个 DSH 的子代理后端不能指定全部执行设置' }),
      }
    },

    async taken(parent, name, signal) {
      const subagents = current()
      if (subagents === undefined) return false
      try {
        // 找到了回的是那个子代理的会话 id，跟名字不一样；没找到原样回来。
        return (await subagents.resolveName(parent, name, signal)) !== name
      } catch {
        return false
      }
    },

    async start(input) {
      const subagents = current()
      if (subagents === undefined) throw new Error(NO_START)
      const model = input.model
      const maxDepth = subagents.resolveMaxDepth?.(undefined)
      const started = await subagents.startActivation({
        provider: SPAWN_PROVIDER,
        label: input.label,
        name: input.name,
        prompt: [{ type: 'text', text: input.brief }],
        parent: input.parent,
        ...(input.preset === undefined ? {} : { agentPreset: input.preset }),
        ...(model === undefined
          ? {}
          : {
              // 没设档位时也带上这个键（值为空）：DSH 合并时清掉主 agent 的档位，由所选模型用它自己的默认档。
              agentOptions: {
                provider: model.provider,
                model: model.model,
                reasoningEffort: model.effort,
              },
            }),
        ...(maxDepth === undefined ? {} : { maxDepth }),
        signal: input.signal,
        delivery: 'parent',
      })
      return { name: started.name }
    },
  }
}

/** 0.2.2 起的子代理服务：能建、子代理有名字。 */
function usable(found: Partial<SubagentServiceLike>): found is SubagentServiceLike {
  return typeof found.startActivation === 'function' && typeof found.resolveName === 'function'
}

function unavailable(reason: string): ExecutorSupport {
  return { available: false, preset: false, model: false, reason }
}
