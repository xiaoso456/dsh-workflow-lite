/**
 * dsh-workflow-lite — DSH 左侧边栏里的「工作流」入口开不开（插件设置 `sidebarEntry`，缺省开）。
 *
 * 浏览器这半拿它决定侧边栏那一行挂不挂。值从三处来，谁新用谁：
 * - DSH 的设置表单服务（有的话）：不管在哪改的（工作流中心「设置」、插件详情、别的窗口），宿主推过来当场跟上；
 * - 启动时读一次插件设置（没有设置表单服务时就靠它）；
 * - 本页刚存下的值：存好就用上，不等宿主回推。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/sidebarEntry
 */

import type { PluginConfigView } from '../../shared/wire/config.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'

export interface SidebarEntry {
  get(): boolean
  /** 读到或存下了一个值。 */
  set(value: boolean): void
  subscribe(fn: () => void): () => void
}

export function createSidebarEntry(initial = true): SidebarEntry {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next) {
      if (next === value) return
      value = next
      for (const fn of [...listeners]) fn()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

/**
 * 设置表单服务的一次快照里的值；还没读到、这一节不归这个客户端看、字段不是开关时是 `undefined`。
 * @param snapshot - `ConfigForm#getSnapshot()` 的结果（只看用到的两项）。
 */
export function entryFromForm(snapshot: { status: string; value: unknown }): boolean | undefined {
  if (snapshot.status !== 'ready') return undefined
  const value = snapshot.value
  if (value === null || typeof value !== 'object') return undefined
  const entry = (value as { sidebarEntry?: unknown }).sidebarEntry
  return typeof entry === 'boolean' ? entry : undefined
}

/**
 * 存一个新值：先读修订号再写；回到默认值、之前又改过的，删掉那一项（恢复默认），不写死一个和默认一样的值。
 * @returns 存好之后的插件设置。
 */
export async function saveSidebarEntry(
  rpc: WorkflowLiteRpc,
  value: boolean,
): Promise<PluginConfigView> {
  const view = await rpc.call('config/get', {})
  if (view.values.sidebarEntry === value) return view
  const reset = value === view.defaults.sidebarEntry && view.overridden.includes('sidebarEntry')
  return rpc.call('config/set', {
    revision: view.revision,
    ...(reset ? { reset: ['sidebarEntry'] } : { set: { sidebarEntry: value } }),
  })
}
