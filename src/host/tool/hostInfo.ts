/**
 * dsh-workflow-lite — `host_info`：这台机器上能选的 Agent 预设、模型、运行权限（`configure` 和触发卡片的
 * `launch` 填的就是这里的 id），步骤的执行设置能不能生效，插件设置（只读），以及 HTTP 触发的端口现在怎样。
 * @module @xiaoso/dsh-workflow-lite/host/tool/hostInfo
 */

import type { PluginConfigValues } from '../../shared/wire/config.ts'
import type { ExecutorSupport, HostAgentsResponse } from '../../shared/wire/host.ts'
import type { TriggerHttpStatus } from '../../shared/wire/trigger.ts'

/** 给模型看的样子：去掉界面才用的字段，id 在前。 */
function catalogView(catalog: HostAgentsResponse): Record<string, unknown> {
  return {
    ...(catalog.unavailable === undefined ? {} : { unavailable: catalog.unavailable }),
    presets: catalog.presets.map((preset) => ({
      id: preset.id,
      ...(preset.name === undefined ? {} : { name: preset.name }),
      ...(preset.description === undefined ? {} : { description: preset.description }),
      ...(preset.isDefault ? { default: true } : {}),
      ...(preset.broken === undefined ? {} : { broken: preset.broken }),
    })),
    models: {
      ...(catalog.defaultModel === undefined ? {} : { default: catalog.defaultModel }),
      // false = 这个 DSH 不能只给一个会话换模型（设了也用默认的）。
      ...(catalog.modelSelectable === false ? { selectable: false } : {}),
      providers: catalog.providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        models: provider.models.map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.efforts.length === 0
            ? {}
            : { efforts: model.efforts.map((effort) => effort.id) }),
          ...(model.defaultEffort === undefined ? {} : { defaultEffort: model.defaultEffort }),
        })),
      })),
      ...(catalog.failures.length === 0 ? {} : { failures: catalog.failures }),
    },
    // 没有这个键 = 这个 DSH 不能给会话设权限。
    ...(catalog.permissions === undefined
      ? {}
      : {
          permissions: {
            default: catalog.permissions.defaultId,
            options: catalog.permissions.options,
          },
        }),
  }
}

export interface HostInfoSources {
  catalog?: () => Promise<HostAgentsResponse>
  /** 插件能不能按步骤的执行设置建子代理。 */
  executors?: () => ExecutorSupport
  config?: () => PluginConfigValues
  httpStatus?: () => Promise<TriggerHttpStatus>
}

/** 有哪样给哪样（插件没装配的那块不出现）。 */
export async function hostInfo(sources: HostInfoSources): Promise<Record<string, unknown>> {
  const [catalog, http] = await Promise.all([sources.catalog?.(), sources.httpStatus?.()])
  return {
    ...(catalog === undefined ? {} : catalogView(catalog)),
    ...(sources.executors === undefined ? {} : { executors: sources.executors() }),
    ...(sources.config === undefined ? {} : { plugin: sources.config() }),
    ...(http === undefined ? {} : { triggerHttp: http }),
  }
}
