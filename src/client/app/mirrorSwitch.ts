/**
 * dsh-workflow-lite — 把「下载镜像」设置换成某一个（没连通时的提示里一键切换用）。
 *
 * 和设置页走同一对端点：先读到修订号再写，别处先改过就报冲突，由调用的地方提示。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/mirrorSwitch
 */

import type { WorkflowLiteRpc } from '../rpc.ts'

/** 现在的「下载镜像」设置，以及这里能不能改。 */
export async function readMirror(
  rpc: WorkflowLiteRpc,
): Promise<{ mirror: string; writable: boolean }> {
  const view = await rpc.call('config/get', {})
  return { mirror: view.values.downloadMirror, writable: view.available && view.writable }
}

/**
 * 换成 `mirror`。
 * @returns `locked` = 这个 DSH 不让在这里改设置（没写）。
 */
export async function switchMirror(
  rpc: WorkflowLiteRpc,
  mirror: string,
): Promise<'saved' | 'locked'> {
  const view = await rpc.call('config/get', {})
  if (!view.available || !view.writable) return 'locked'
  if (view.values.downloadMirror !== mirror) {
    await rpc.call('config/set', { revision: view.revision, set: { downloadMirror: mirror } })
  }
  return 'saved'
}
