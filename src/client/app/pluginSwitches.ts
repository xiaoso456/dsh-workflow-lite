/**
 * dsh-workflow-lite — 插件详情页上也能拨的那几项开关：`sidebarEntry`（左侧边栏里的「工作流」入口）、
 * `toolOnDemand`（会话加载过相关 skill 才带上工具）。前者缺省开、后者缺省关，和工作流中心「设置」里是同一份配置。
 *
 * 侧边栏那一行也拿它决定挂不挂。值从三处来，谁新用谁：
 * - DSH 的设置表单服务（有的话）：不管在哪改的（工作流中心「设置」、插件详情、别的窗口），宿主推过来当场跟上；
 * - 启动时读一次插件设置（没有设置表单服务时就靠它）；
 * - 本页刚存下的值：存好就用上，不等宿主回推。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/pluginSwitches
 */

import type { PluginConfigValues, PluginConfigView } from '../../shared/wire/config.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'

/** 按插件详情页上的先后排。 */
export const SWITCH_KEYS = ['sidebarEntry', 'toolOnDemand'] as const
export type SwitchKey = (typeof SWITCH_KEYS)[number]
export type SwitchValues = Pick<PluginConfigValues, SwitchKey>

export interface PluginSwitches {
  /** 现值；没变时是同一个对象。 */
  get(): SwitchValues
  /** 读到或存下了几项。 */
  set(patch: Partial<SwitchValues>): void
  subscribe(fn: () => void): () => void
}

export function createPluginSwitches(): PluginSwitches {
  let values: SwitchValues = { sidebarEntry: true, toolOnDemand: false }
  const listeners = new Set<() => void>()
  return {
    get: () => values,
    set(patch) {
      const next = { ...values, ...switchesIn(patch) }
      if (SWITCH_KEYS.every((key) => next[key] === values[key])) return
      values = next
      for (const fn of [...listeners]) fn()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

/** 从一份设置里挑出这几项，不是开关的不要。 */
function switchesIn(value: object): Partial<SwitchValues> {
  const record = value as Record<string, unknown>
  return Object.fromEntries(
    SWITCH_KEYS.filter((key) => typeof record[key] === 'boolean').map((key) => [key, record[key]]),
  )
}

/**
 * 设置表单服务的一次快照里的值；还没读到、这一节不归这个客户端看时一项都没有。
 * @param snapshot - `ConfigForm#getSnapshot()` 的结果（只看用到的两项）。
 */
export function switchesFromForm(snapshot: {
  status: string
  value: unknown
}): Partial<SwitchValues> {
  const { status, value } = snapshot
  return status === 'ready' && value !== null && typeof value === 'object' ? switchesIn(value) : {}
}

/**
 * 存一项：先读修订号再写；回到默认值、之前又改过的，删掉那一项（恢复默认），不写死一个和默认一样的值。
 * @returns 存好之后的插件设置。
 */
export async function savePluginSwitch(
  rpc: WorkflowLiteRpc,
  key: SwitchKey,
  value: boolean,
): Promise<PluginConfigView> {
  const view = await rpc.call('config/get', {})
  if (view.values[key] === value) return view
  const reset = value === view.defaults[key] && view.overridden.includes(key)
  return rpc.call('config/set', {
    revision: view.revision,
    ...(reset ? { reset: [key] } : { set: { [key]: value } }),
  })
}
