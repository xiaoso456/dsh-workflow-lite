/**
 * dsh-workflow-lite — 插件怎么进会话：在工作区里新建一个会话（带上预设、装上模型、设好权限）、把一条消息发进会话、
 * 列出能选的预设、模型和权限。触发器和画布「执行」都只认 {@link SessionPort}；怎么用 DSH 的服务做到，在 {@link createSessionPort} 里。
 * 用到的服务（`sessionController`、`workspaceRegistry`、`agentPresets`、`agents`）都是现取的：哪个不在，
 * 这个进程就做不了对应的事（`unavailable` 说出原因），触发器不在这个进程里负责触发。
 *
 * 触发消息按用户消息发（来源 `user`）：触发器是用户自己建、自己打开的，到点发进去的是用户预先交代的事。
 * DSH 的 `create_goal` / `update_goal` 只认本轮有用户消息的回合，这样模型在触发的这一轮里能自己设定、
 * 完成会话目标，和用户手动执行时一样。
 *
 * 模型：DSH 公开的 `selectModel` 换完会把选择存成用户的默认模型，不能用。这里先按模型目录校验，
 * 再调会话 agent 的 `model.select`（0.2.2 起有，只改这个会话），在发第一条消息之前装上。
 * 没有这个方法（0.2.1）、或装的时候出错，就不装、用默认模型照常发，`logger.warn` 一次，回退记在结果里。
 *
 * 权限：DSH 的权限预设服务（`permissionPresets`，0.2.2 起有）给会话换一套沙箱 + 授权方式，`set` 只改这个会话；
 * 新会话建好时 DSH 已按用户的默认钉好一套，这里在发第一条消息之前换掉。能选的只列可作为新会话默认的那几套
 * （`defaultOptions`：不含只能在会话里临时切的 `auto`）。没有这个服务、或设的那套不在，照默认发，回退记在结果里。
 *
 * 团队模式：工作流的执行方式是 Agent 团队时，新建的会话在发第一条消息之前打开 DSH 的「使用智能体团队」
 * （`agentTeams.setEnabled`，只改这个会话），模型才拿得到共享任务板和团队规则。发进现成的会话不动它的开关。
 * 没有这个服务（profile 没装团队插件）、或打开时出错，照常发、`logger.warn`，计划里交代了没开时怎么办。
 *
 * @module @xiaoso/dsh-workflow-lite/host/triggers/sessions
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { ModelChoice, SessionChoice } from '../../shared/types.ts'
import type {
  AgentPresetEntry,
  ChoiceFallback,
  HostAgentsResponse,
  ModelProviderEntry,
} from '../../shared/wire/host.ts'

/** 给刚建好、还没发消息的会话装上的：标题、模型、权限、团队模式（都可缺）。 */
export interface PrepareChoice {
  title?: string
  model?: ModelChoice
  permission?: string
  /** 打开团队模式（工作流的执行方式是 Agent 团队）。 */
  team?: boolean
}

/** 取不到会话 agent 时，设了的几项各记一条回退。 */
function unreached(choice: PrepareChoice, message: string): ChoiceFallback[] {
  return [
    ...(choice.model === undefined ? [] : [{ kind: 'failed' as const, message }]),
    ...(choice.permission === undefined
      ? []
      : [{ kind: 'permission' as const, permission: choice.permission }]),
  ]
}

export interface SessionPort {
  /** 这个进程里发不了会话时的原因；能发是 `null`。 */
  unavailable(): string | null
  /**
   * 在工作区目录里新建一个会话，回会话 id。`choice` 里设了的预设、模型能用上就用上，
   * 用不上的回退默认、写进 `fallbacks`（不抛）。目录不在、建不出来就抛错。
   */
  open(input: {
    cwd: string
    title: string
    choice?: SessionChoice
    /** 打开团队模式（工作流的执行方式是 Agent 团队）。 */
    team?: boolean
  }): Promise<{ session: string; fallbacks: ChoiceFallback[] }>
  /** 把一条用户消息发进会话：空闲就开一轮，正在跑就排在后面。会话不在就抛错。 */
  send(session: string, text: string): Promise<void>
  /** 停下这个会话正在跑的一轮（等同用户按停止）。会话不在、宿主不支持就抛错。 */
  stop(session: string): Promise<void>
  /** 这个会话的 agent 是不是在跑（空闲 = `false`；老宿主没有 status 时按空闲算）。会话不在就抛错。 */
  running(session: string): Promise<boolean>
  /**
   * 给刚建好、还没发消息的会话起标题、装上模型、设好权限、打开团队模式（画布「执行」：会话在前端建）。
   * 用不上的回退默认，不抛。
   */
  prepare(session: string, choice: PrepareChoice): Promise<ChoiceFallback[]>
  /** 能选的预设、模型、权限；给了 `session` 就拿它试一下能不能只给一个会话换模型。 */
  catalog(session?: string): Promise<HostAgentsResponse>
}

/** 会话的 agent 上用到的：发消息、它的会话（设权限用），以及（0.2.2 起）只给这个会话换模型。 */
interface AgentLike {
  followup(message: UserMessage): void
  model?: { select?: unknown }
  session?: unknown
  /** 停下正在跑的一轮（agent-loop 的 `cancel`）；老宿主可能没有。 */
  cancel?: (cause: { kind: 'user' }) => void
  /** 生命周期状态（`idle` / `running`）；老宿主可能没有。 */
  status?: string
}

/** 用到的 `sessionController` 的那几个方法（DSH 没有随包给出它的类型）。 */
interface SessionControllerLike {
  create(input: { workspaceId: string; agentPreset?: string }): Promise<{ sessionId: string }>
  rename(input: { sessionId: string; title: string }): Promise<unknown>
  /** 找到回 `{ agent }`，找不到回 `{ error }`。 */
  resolveAgent(sessionId: string): Promise<{ agent?: AgentLike; error?: unknown }>
  modelCatalog(): Promise<ModelCatalogLike>
}

/** `modelCatalog()` 回的样子（只取用到的）。 */
interface ModelCatalogLike {
  default?: { provider: string; model: string; reasoningEffort?: string }
  groups?: readonly {
    id: string
    name: string
    models: readonly {
      id: string
      name: string
      description?: string
      reasoning?: { efforts: readonly { id: string; name: string }[]; defaultEffort?: string }
    }[]
  }[]
  failures?: readonly { id: string; name: string; message: string }[]
}

/** 用到的 `workspaceRegistry` 的那个方法：按目录建（或取回已有的）工作区。 */
interface WorkspaceRegistryLike {
  create(path: string): Promise<{ id: string }>
}

/** 用到的 `agentPresets`：列预设（带哪个是默认）。 */
interface AgentPresetsLike {
  remoteExportList(): Promise<{ presets: readonly AgentPresetEntry[] }>
}

/** 用到的 `permissionPresets`（0.2.2 起）：列能选的几套、给一个会话换一套（名字不在就抛）。 */
interface PermissionPresetsLike {
  catalog(): {
    defaultOptions: readonly { value: string; name: string; description?: string }[]
    defaultPreset: string
  }
  set(session: unknown, name: string): void
}

/** 用到的 `agentTeams`：给一个根会话（连同它的子代理树）开关团队模式。 */
interface AgentTeamsLike {
  setEnabled(agent: unknown, enabled: boolean): Promise<void>
}

/** `agents` 服务：按会话 id 取正活着的 agent（不唤醒）。 */
interface AgentsLike {
  get(session: string): AgentLike | undefined
}

/** 只给一个会话换模型：有就是那个函数，没有是 `undefined`。 */
function selectorOf(agent: AgentLike | undefined): ((selection: object) => void) | undefined {
  const model = agent?.model
  if (model === undefined || model === null || typeof model.select !== 'function') return undefined
  const select = model.select as (selection: object) => void
  return (selection) => {
    select.call(model, selection)
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function createSessionPort(ctx: Context): SessionPort {
  const get = <T>(name: string): T | undefined => ctx.get(name as never) as T | undefined
  const controller = (): SessionControllerLike | undefined => get('sessionController')
  const workspaces = (): WorkspaceRegistryLike | undefined => get('workspaceRegistry')
  const presets = (): AgentPresetsLike | undefined => get('agentPresets')
  const agents = (): AgentsLike | undefined => get('agents')
  const teams = (): AgentTeamsLike | undefined => {
    const service = get<Partial<AgentTeamsLike>>('agentTeams')
    return typeof service?.setEnabled === 'function' ? (service as AgentTeamsLike) : undefined
  }
  const permissions = (): PermissionPresetsLike | undefined => {
    const service = get<Partial<PermissionPresetsLike>>('permissionPresets')
    return typeof service?.set === 'function' && typeof service.catalog === 'function'
      ? (service as PermissionPresetsLike)
      : undefined
  }

  /** 上一次看到的「能不能只给一个会话换模型」（还没看过是 `null`）。 */
  let selectable: boolean | null = null
  let warnedUnsupported = false
  let warnedPermission = false
  const noteSelectable = (agent: AgentLike | undefined): void => {
    if (agent !== undefined) selectable = selectorOf(agent) !== undefined
  }
  const warn = (message: string): void => {
    ctx.logger.warn(`[workflow-lite] ${message}`)
  }

  async function presetList(): Promise<AgentPresetEntry[]> {
    const registry = presets()
    if (registry === undefined || typeof registry.remoteExportList !== 'function') return []
    const roster = await registry.remoteExportList()
    return roster.presets.map((row) => ({
      id: row.id,
      ...(row.name === undefined ? {} : { name: row.name }),
      ...(row.description === undefined ? {} : { description: row.description }),
      isDefault: row.isDefault === true,
      ...(row.broken === undefined ? {} : { broken: row.broken }),
    }))
  }

  /** 设的预设能不能用：在列表里且没坏。列不出列表时不拦（交给 DSH 自己判断）。 */
  async function usablePreset(preset: string): Promise<boolean> {
    try {
      const list = await presetList()
      if (list.length === 0) return true
      const row = list.find((entry) => entry.id === preset)
      return row !== undefined && row.broken === undefined
    } catch {
      return true
    }
  }

  /** 按模型目录校验：模型在不在、这一档有没有。回要装的选择（档位不对就去掉）和回退。 */
  async function checkModel(
    sessions: SessionControllerLike,
    model: ModelChoice,
  ): Promise<{ selection?: object; fallbacks: ChoiceFallback[] }> {
    let catalog: ModelCatalogLike
    try {
      catalog = await sessions.modelCatalog()
    } catch (error) {
      return { fallbacks: [{ kind: 'failed', message: messageOf(error) }] }
    }
    const found = catalog.groups
      ?.find((group) => group.id === model.provider)
      ?.models.find((entry) => entry.id === model.model)
    if (found === undefined) {
      return { fallbacks: [{ kind: 'model', provider: model.provider, model: model.model }] }
    }
    const efforts = found.reasoning?.efforts ?? []
    const effortOk = model.effort !== undefined && efforts.some((e) => e.id === model.effort)
    const fallbacks: ChoiceFallback[] =
      model.effort !== undefined && !effortOk
        ? [{ kind: 'effort', model: model.model, effort: model.effort }]
        : []
    return {
      selection: {
        provider: model.provider,
        model: model.model,
        ...(effortOk ? { reasoningEffort: model.effort } : {}),
      },
      fallbacks,
    }
  }

  /** 装模型：按目录校验后调 `model.select`；做不到就回退（不抛），并告警。 */
  async function installModel(
    sessions: SessionControllerLike,
    agent: AgentLike,
    model: ModelChoice,
  ): Promise<ChoiceFallback[]> {
    noteSelectable(agent)
    const select = selectorOf(agent)
    if (select === undefined) {
      if (!warnedUnsupported) {
        warnedUnsupported = true
        warn(
          '这个 DSH 不能只给一个会话换模型（会话 agent 上没有 model.select），按工作流选模型失效，回退到默认模型',
        )
      }
      return [{ kind: 'unsupported' }]
    }
    const checked = await checkModel(sessions, model)
    if (checked.selection === undefined) {
      warn(`设的模型 ${model.provider}/${model.model} 用不上，用默认模型`)
      return checked.fallbacks
    }
    try {
      select(checked.selection)
    } catch (error) {
      warn(`给会话装模型出错，用默认模型：${messageOf(error)}`)
      return [{ kind: 'failed', message: messageOf(error) }]
    }
    if (checked.fallbacks.length > 0) {
      warn(`模型 ${model.model} 没有 ${model.effort ?? ''} 这一档，用模型的默认档`)
    }
    return checked.fallbacks
  }

  /** 设权限：这个 DSH 没有权限服务、那一套不在、设的时候出错，都照默认（不抛），并告警。 */
  function installPermission(agent: AgentLike, permission: string): ChoiceFallback[] {
    const service = permissions()
    if (service === undefined) {
      if (!warnedPermission) {
        warnedPermission = true
        warn('这个 DSH 不能给会话设权限（没有 permissionPresets），按工作流设权限失效，用默认权限')
      }
      return [{ kind: 'permissionUnsupported', permission }]
    }
    try {
      const known = service.catalog().defaultOptions.some((option) => option.value === permission)
      if (!known) throw new Error(`没有「${permission}」这一套权限`)
      if (agent.session === undefined) throw new Error('会话 agent 上没有 session')
      service.set(agent.session, permission)
      return []
    } catch (error) {
      warn(`给会话设权限 ${permission} 没成，用默认权限：${messageOf(error)}`)
      return [{ kind: 'permission', permission }]
    }
  }

  /** 打开团队模式：这个 DSH 没有团队服务、或打开时出错，照常发（不抛），并告警。 */
  async function enableTeam(agent: AgentLike): Promise<void> {
    const service = teams()
    if (service === undefined) {
      warn('这个 DSH 里没有团队服务（agentTeams），打不开团队模式，按计划里的退路执行')
      return
    }
    try {
      await service.setEnabled(agent, true)
    } catch (error) {
      warn(`给会话打开团队模式没成，按计划里的退路执行：${messageOf(error)}`)
    }
  }

  /** 给刚建好的会话装上模型、设好权限、打开团队模式；取不到 agent 时设了的几项都回退。 */
  async function install(
    sessions: SessionControllerLike,
    session: string,
    choice: PrepareChoice,
  ): Promise<ChoiceFallback[]> {
    const { model, permission, team } = choice
    if (model === undefined && permission === undefined && team !== true) return []
    let agent: AgentLike
    try {
      const found = await sessions.resolveAgent(session)
      if (found.agent === undefined) throw found.error ?? new Error('会话不在')
      agent = found.agent
    } catch (error) {
      warn(`给会话装模型、设权限时取不到 agent，用默认的：${messageOf(error)}`)
      return unreached(choice, messageOf(error))
    }
    if (team === true) await enableTeam(agent)
    return [
      ...(model === undefined ? [] : await installModel(sessions, agent, model)),
      ...(permission === undefined ? [] : installPermission(agent, permission)),
    ]
  }

  /** 能选的权限；这个 DSH 没有权限服务、读不出来时不给。 */
  function permissionList(): Pick<HostAgentsResponse, 'permissions'> {
    const service = permissions()
    if (service === undefined) return {}
    try {
      const catalog = service.catalog()
      return {
        permissions: {
          options: catalog.defaultOptions.map((option) => ({
            id: option.value,
            name: option.name,
            ...(option.description === undefined || option.description === ''
              ? {}
              : { description: option.description }),
          })),
          defaultId: catalog.defaultPreset,
        },
      }
    } catch {
      return {}
    }
  }

  return {
    unavailable() {
      if (controller() === undefined || workspaces() === undefined) {
        return '这个 DSH 里没有会话服务，发不了会话'
      }
      return null
    },

    async open({ cwd, title, choice, team }) {
      const sessions = controller()
      const registry = workspaces()
      if (sessions === undefined || registry === undefined) throw new Error('会话服务不在')
      const fallbacks: ChoiceFallback[] = []
      // 没设预设就不传，DSH 用用户设的默认预设。
      let preset = choice?.preset
      if (preset !== undefined && !(await usablePreset(preset))) {
        warn(`设的预设 ${preset} 用不上，用默认预设`)
        fallbacks.push({ kind: 'preset', preset })
        preset = undefined
      }
      const workspace = await registry.create(cwd)
      const { sessionId } = await sessions.create({
        workspaceId: workspace.id,
        ...(preset === undefined ? {} : { agentPreset: preset }),
      })
      // 标题只是给人认的，改不成不影响触发。
      await sessions.rename({ sessionId, title }).catch(() => {})
      fallbacks.push(
        ...(await install(sessions, sessionId, {
          ...(choice?.model === undefined ? {} : { model: choice.model }),
          ...(choice?.permission === undefined ? {} : { permission: choice.permission }),
          ...(team === true ? { team } : {}),
        })),
      )
      return { session: sessionId, fallbacks }
    },

    async send(session, text) {
      const sessions = controller()
      if (sessions === undefined) throw new Error('会话服务不在')
      const { agent, error } = await sessions.resolveAgent(session)
      if (agent === undefined) throw error instanceof Error ? error : new Error('会话不在')
      agent.followup(
        createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }),
      )
    },

    async stop(session) {
      const sessions = controller()
      if (sessions === undefined) throw new Error('会话服务不在')
      const { agent, error } = await sessions.resolveAgent(session)
      if (agent === undefined) throw error instanceof Error ? error : new Error('会话不在')
      if (typeof agent.cancel !== 'function') throw new Error('这个 DSH 不能停会话')
      agent.cancel({ kind: 'user' })
    },

    async running(session) {
      const sessions = controller()
      if (sessions === undefined) throw new Error('会话服务不在')
      const { agent, error } = await sessions.resolveAgent(session)
      if (agent === undefined) throw error instanceof Error ? error : new Error('会话不在')
      return agent.status === 'running'
    },

    async prepare(session, choice) {
      const sessions = controller()
      if (sessions === undefined) return unreached(choice, '会话服务不在')
      // 标题只是给人认的，改不成不影响执行。
      if (choice.title !== undefined) {
        await sessions.rename({ sessionId: session, title: choice.title }).catch(() => {})
      }
      return install(sessions, session, choice)
    },

    async catalog(session) {
      const sessions = controller()
      if (sessions === undefined) {
        return {
          presets: [],
          providers: [],
          failures: [],
          modelSelectable: selectable,
          ...permissionList(),
          unavailable: '这个 DSH 里没有会话服务',
        }
      }
      if (session !== undefined) {
        let agent = agents()?.get(session)
        if (agent === undefined) {
          agent = await sessions
            .resolveAgent(session)
            .then((found) => found.agent)
            .catch(() => undefined)
        }
        noteSelectable(agent)
      }
      const [catalog, presetRows] = await Promise.all([
        sessions.modelCatalog().catch((): ModelCatalogLike => ({})),
        presetList().catch(() => []),
      ])
      const providers: ModelProviderEntry[] = (catalog.groups ?? []).map((group) => ({
        id: group.id,
        name: group.name,
        models: group.models.map((entry) => ({
          id: entry.id,
          name: entry.name,
          ...(entry.description === undefined ? {} : { description: entry.description }),
          efforts: (entry.reasoning?.efforts ?? []).map((effort) => ({
            id: effort.id,
            name: effort.name,
          })),
          ...(entry.reasoning?.defaultEffort === undefined
            ? {}
            : { defaultEffort: entry.reasoning.defaultEffort }),
        })),
      }))
      const fallback = catalog.default
      return {
        presets: presetRows,
        providers,
        failures: (catalog.failures ?? []).map((failure) => ({
          id: failure.id,
          name: failure.name,
          message: failure.message,
        })),
        ...(fallback === undefined
          ? {}
          : {
              defaultModel: {
                provider: fallback.provider,
                model: fallback.model,
                ...(fallback.reasoningEffort === undefined
                  ? {}
                  : { effort: String(fallback.reasoningEffort) }),
              },
            }),
        modelSelectable: selectable,
        ...permissionList(),
      }
    },
  }
}
