/**
 * dsh-workflow-lite — 按需加载：工具注册一次，每个会话加载过相关的 skill 才看得到它，平时不占上下文。
 *
 * 会话什么时候有工具：
 * - 加载了教用工具的 skill：模型自己加载（PTC 程序里加载也算），或用户用 `/skill 名` 加载——
 *   看宿主记下的加载动作，和 DSH 自带的 Office 工具一样，不看消息正文提没提到什么；
 * - 插件自己往里发消息：画布「执行」、触发卡片、运行状态的通知，发之前直接给（{@link OnDemand.give}）——
 *   这些话让模型马上调工具，等它先去加载 skill 就晚了。
 *
 * 子代理也一样，自己加载了 skill 才有。一步的工具清单在它开头就定了，所以加载之后从下一步起能用。
 * 会话恢复、分叉、压缩后重建时把会话记录重看一遍（加载过 skill、调用过工具都在里面）——记录只增不减，压缩不删它。
 *
 * 加载不了 skill 的会话（预设没有 `skill` 工具、关了「给模型的使用指南」）一直带着工具，不然永远用不上。
 *
 * @module @xiaoso/dsh-workflow-lite/host/tool/onDemand
 */

import type { Context } from '@deepseek-ai/cordis'
// 只借类型：`ctx.agents` 与 agent 事件的 Context 合并。
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { TOOL_NAME } from '../../shared/types.ts'
import { AUTHORING_SKILL } from '../authoringSkill.ts'
import { RUN_STATE_SKILL } from '../runs/skill.ts'
import { TRIGGER_SKILL } from '../triggerSkill.ts'

/** 教模型用这个工具的几份 skill（写看板的那份不教，不算）。 */
const GUIDES: readonly string[] = [AUTHORING_SKILL, RUN_STATE_SKILL, TRIGGER_SKILL]

/** 按需加载开着时加在这几份 skill 开头：不说的话，模型这一步看不到工具，会去翻插件和 DSH 的文件找。 */
export const NEXT_STEP_NOTE =
  '工具 `workflow_lite` 从下一步起可用。这一步看不到它是正常的：先调一个只读工具（例如列出当前目录），下一步就有；以后要是又看不到，再加载一次本 skill。不要去翻插件或 DSH 的文件找它。'

/** 宿主的 skill 工具。 */
const SKILL_TOOL = 'skill'

/** 会话事件里用到的部分（PTC 的那几种事件不在依赖的类型里，按形状读）。 */
export interface SessionEventView {
  type: string
  data: unknown
}

/** 这条会话记录说明会话加载过相关的 skill，或已经在用工具。 */
export function needsTool(event: SessionEventView): boolean {
  const data = asRecord(event.data)
  switch (event.type) {
    // 用户敲了 `/skill 名`，宿主把正文展开成一条消息。
    case 'user/message': {
      const source = asRecord(data.source)
      return source.kind === 'skill-invocation' && GUIDES.includes(String(source.name))
    }
    case 'tool/call':
    case 'tool/ptc-dispatch-start':
      return (
        data.name === TOOL_NAME ||
        (data.name === SKILL_TOOL && GUIDES.includes(skillName(data.arguments)))
      )
    default:
      return false
  }
}

/** `skill` 调用的是哪一份：模型直接调时参数是 JSON 文本，PTC 程序里调时是对象。 */
function skillName(args: unknown): string {
  let value = args
  if (typeof args === 'string') {
    try {
      value = JSON.parse(args)
    } catch {
      return ''
    }
  }
  const { name } = asRecord(value)
  return typeof name === 'string' ? name : ''
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export interface OnDemandOptions {
  /** 开关「按需加载工具」的现值；关着时每个会话都带。 */
  enabled: () => boolean
  /** 那几份 skill 在不在；不在就没法按需加载，每个会话都带。 */
  guided: () => boolean
}

export interface OnDemand {
  /** 插件要往这个会话发消息，让模型用工具：现在就给。会话还没起来的，起来时给。 */
  give(session: string): void
  /** 挂上工具；工具和监听都随 `ctx` 卸下。 */
  mount(tool: ToolDefinition): void
}

/**
 * 按会话决定给不给看工具。
 * @param ctx - 插件上下文（`tools` 已就绪）。
 */
export function createOnDemand(ctx: Context, options: OnDemandOptions): OnDemand {
  /** 该有工具的会话。 */
  const active = new WeakSet<object>()
  /** 预设里没有 `skill` 工具的。 */
  const unguided = new WeakSet<object>()
  /** 已经要给、会话还没起来的。 */
  const waiting = new Set<string>()
  const agentOf = (session: string): object | undefined =>
    ctx.get('agents')?.get(session as SessionId)
  // 不带会话的查询（工具目录、预设的工具过滤）总能看到它。
  const visible = (scope: object | undefined): boolean =>
    scope === undefined ||
    !options.enabled() ||
    !options.guided() ||
    active.has(scope) ||
    unguided.has(scope)

  const mount = (tool: ToolDefinition): void => {
    ctx.effect(
      () =>
        ctx.tools.include({
          get: (name, scope) => (name === tool.name && visible(scope) ? tool : undefined),
          getAll: (scope) => (visible(scope) ? [tool] : []),
        }),
      'workflow-lite: workflow_lite tool',
    )

    ctx.on('session/event', (session, event) => {
      const agent = agentOf(session.id)
      if (agent === undefined) return
      // 预设随时能换，每一轮开头重新看一次有没有 `skill` 工具（在这一轮定工具清单之前）。
      if (event.type === 'turn/start') {
        if (ctx.tools.getRegistration(SKILL_TOOL, agent) === undefined) unguided.add(agent)
        else unguided.delete(agent)
      }
      if (!active.has(agent) && needsTool(event)) active.add(agent)
    })

    const restore = async (agent: Agent): Promise<undefined> => {
      if (waiting.delete(agent.session.id)) active.add(agent)
      else if ((await agent.session.readEvents()).some(needsTool)) active.add(agent)
    }
    ctx.on('agent/created', ({ agent }) => restore(agent))
    // 插件后装上、重新加载时，会话已经开着。
    for (const agent of ctx.get('agents')?.list() ?? []) {
      restore(agent).catch((error: unknown) =>
        ctx.logger.warn(`[workflow-lite] 读不了会话 ${agent.session.id} 的记录：${String(error)}`),
      )
    }
  }

  return {
    give(session) {
      const agent = agentOf(session)
      if (agent === undefined) waiting.add(session)
      else active.add(agent)
    },
    mount,
  }
}
