/**
 * dsh-workflow-lite — 工作流中心各主列表的轻量快照缓存（按 RPC 连接隔离）。
 *
 * 与 `memories.ts`、`useHubRun.ts`、`useFires.ts` 保持同一套「先显旧值、后台静默刷新」路数：
 * 关闭再重开工作流中心、或首次切进已拉过数据的页签时，不再退回空态 / 骨架屏干等 RPC 返回；
 * 后台刷新用 `shareSame` 合并，内容没变就不触发重绘。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/hubCache
 */

import type { InstanceSummary } from '../../shared/runState.ts'
import type { GraphListResponse } from '../../shared/wire/graph.ts'
import type { TriggerAllResponse } from '../../shared/wire/trigger.ts'
import { shareSame } from '../model/samePlain.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'

export interface HubListCache {
  runs: InstanceSummary[] | null
  workflows: GraphListResponse | null
  triggers: TriggerAllResponse | null
}

const caches = new WeakMap<WorkflowLiteRpc, HubListCache>()

/** 取得当前 RPC 连接对应的工作流中心列表缓存。 */
export function hubCache(rpc: WorkflowLiteRpc): HubListCache {
  let cache = caches.get(rpc)
  if (cache === undefined) {
    cache = { runs: null, workflows: null, triggers: null }
    caches.set(rpc, cache)
  }
  return cache
}

/** 写入列表快照并沿用相同子对象，返回合并后的引用。 */
export function putHubSnapshot<K extends keyof HubListCache>(
  rpc: WorkflowLiteRpc,
  key: K,
  next: NonNullable<HubListCache[K]>,
): NonNullable<HubListCache[K]> {
  const cache = hubCache(rpc)
  const previous = cache[key]
  const merged = (previous === null ? next : shareSame(previous, next)) as NonNullable<
    HubListCache[K]
  >
  cache[key] = merged
  return merged
}
