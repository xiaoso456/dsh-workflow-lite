/**
 * dsh-workflow-lite — 工作流中心「触发」页的数据：所有工作流里的触发卡片、全部暂停，以及重新启用、立即触发、读触发记录。
 *
 * 开关和设置在图里：这一页直接改磁盘上的图（`triggerEdit.ts`），画布那边下一轮轮询就跟上，反过来也一样。
 * 每隔几秒问一次（右栏对话框里要的现场也从这里读，不另起一路轮询）；页面不可见时停下，回来马上补问一次。读回来的内容没变就交回同一个对象。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useTriggerHub
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  FireRecord,
  TriggerActivitySlot,
  TriggerAllResponse,
  TriggerDetailResponse,
  TriggerEndpointResponse,
  TriggerPingResponse,
  TriggerTryRequest,
  TriggerTryResponse,
} from '../../shared/wire/trigger.ts'
import { errorMessage, type WorkflowLiteRpc } from '../rpc.ts'
import { hubCache, putHubSnapshot } from './hubCache.ts'
import { createOutputAccess, type OutputAccess } from './triggerOutput.ts'
import { useRefresher } from './useRefresher.ts'
import { TRIGGER_POLL_MS } from './useTriggers.ts'

export interface TriggerHub {
  /** 还没读到是 `null`。 */
  list: TriggerAllResponse | null
  /** 最近一次读失败的原因；读成功了就清掉。 */
  error: string | null
  /** 马上再读一次（改了图里的卡片之后）。 */
  refresh(): Promise<void>
  /** 「重新启用」自动停用了的卡片。做不了回一句原因。 */
  reopen(workflow: string, node: string): Promise<string | null>
  /** HTTP 触发：一个没被用的地址和一个随机令牌；问不到回一句原因。 */
  endpoint(workflow: string, node: string): Promise<TriggerEndpointResponse | string>
  /** 全部暂停（`true`）或恢复。改不成回一句原因。 */
  pause(paused: boolean): Promise<string | null>
  /** 立即触发一次：回这次的记录；请求本身失败回一句原因。 */
  fire(workflow: string, node: string, info: string): Promise<FireRecord | string>
  /** 一张卡片最近 `limit` 条触发记录，新的在前。 */
  history(workflow: string, node: string, limit: number): Promise<FireRecord[]>
  /** 一张卡片 `since` 以来每一小格各种结果几次；读不到是空的。 */
  activity(workflow: string, node: string, since: number): Promise<TriggerActivitySlot[]>
  /** 一次触发那一刻带的触发说明、背景信息；读不到是空的。 */
  detail(fire: string): Promise<TriggerDetailResponse>
  /** 取消排着的一次（记成跳过）。取消不了回一句原因。 */
  cancel(fire: string): Promise<string | null>
  /** 清空一张卡片排着的（都记成跳过）。清不了回一句原因。 */
  clearQueue(workflow: string, node: string): Promise<string | null>
  /** 把这张卡片上一次发起的执行视为已结束（跳过的照常触发、排着的放行下一个）。做不了回一句原因。 */
  waive(workflow: string, node: string): Promise<string | null>
  /** 一个工作流里定时检查命令、监听程序最近的输出（同一个工作流回同一个对象）。 */
  output(workflow: string): OutputAccess
  /** 「试运行」还没保存的命令；请求本身失败回一句原因。 */
  tryCommand(request: TriggerTryRequest): Promise<TriggerTryResponse | string>
  /** HTTP 触发「发一条测试请求」；发不了回一句原因。 */
  ping(workflow: string, node: string): Promise<TriggerPingResponse | string>
}

/**
 * @param flush - 编辑页正开着的那张先把没存的改动存下去（开关按磁盘上的图来）。
 * @param active - 这一页当前是否可见；藏着时暂停后台轮询，切回来立刻补问一次。
 */
export function useTriggerHub(
  rpc: WorkflowLiteRpc,
  flush: () => Promise<boolean>,
  active = true,
): TriggerHub {
  const [list, setList] = useState<TriggerAllResponse | null>(() => hubCache(rpc).triggers)
  const [error, setError] = useState<string | null>(null)

  const lister = useRefresher(
    {
      fetch: () => rpc.call('trigger/all', {}),
      apply: (result) => {
        setError(null)
        const merged = putHubSnapshot(rpc, 'triggers', result)
        setList((previous) => (previous === merged ? previous : merged))
      },
      fail: (reason) => setError(errorMessage(reason)),
    },
    [rpc],
  )

  useEffect(() => {
    if (!active) return
    const ask = (): void => {
      if (document.visibilityState !== 'hidden') void lister.run(undefined)
    }
    ask()
    const timer = window.setInterval(ask, TRIGGER_POLL_MS)
    document.addEventListener('visibilitychange', ask)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [lister, active])

  const reopen = useCallback(
    async (workflow: string, node: string): Promise<string | null> => {
      try {
        await rpc.call('trigger/reopen', { workflow, node })
        await lister.run(undefined)
        return null
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  const endpoint = useCallback(
    async (workflow: string, node: string): Promise<TriggerEndpointResponse | string> => {
      try {
        return await rpc.call('trigger/endpoint', { workflow, node })
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc],
  )

  const pause = useCallback(
    async (paused: boolean): Promise<string | null> => {
      try {
        await rpc.call('trigger/pause', { paused })
        await lister.run(undefined)
        return null
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  const fire = useCallback(
    async (workflow: string, node: string, info: string): Promise<FireRecord | string> => {
      try {
        await flush()
        const record = await rpc.call('trigger/fire', {
          workflow,
          node,
          ...(info.trim() === '' ? {} : { info }),
        })
        await lister.run(undefined)
        return record
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, flush, lister],
  )

  const history = useCallback(
    async (workflow: string, node: string, limit: number): Promise<FireRecord[]> => {
      try {
        return (await rpc.call('trigger/history', { workflow, node, limit })).fires
      } catch {
        return []
      }
    },
    [rpc],
  )

  const activity = useCallback(
    async (workflow: string, node: string, since: number): Promise<TriggerActivitySlot[]> => {
      try {
        return (await rpc.call('trigger/activity', { workflow, node, since })).slots
      } catch {
        return []
      }
    },
    [rpc],
  )

  const detail = useCallback(
    async (fire: string): Promise<TriggerDetailResponse> => {
      try {
        return await rpc.call('trigger/detail', { fire })
      } catch {
        return {}
      }
    },
    [rpc],
  )

  const cancel = useCallback(
    async (fire: string): Promise<string | null> => {
      try {
        await rpc.call('trigger/cancel', { fire })
        await lister.run(undefined)
        return null
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  const clearQueue = useCallback(
    async (workflow: string, node: string): Promise<string | null> => {
      try {
        await rpc.call('trigger/clear-queue', { workflow, node })
        await lister.run(undefined)
        return null
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  const waive = useCallback(
    async (workflow: string, node: string): Promise<string | null> => {
      try {
        await rpc.call('trigger/waive', { workflow, node })
        await lister.run(undefined)
        return null
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  const refresh = useCallback((): Promise<void> => lister.run(undefined), [lister])

  const outputs = useMemo(() => new Map<string, OutputAccess>(), [rpc])
  const output = useCallback(
    (workflow: string): OutputAccess => {
      let access = outputs.get(workflow)
      if (access === undefined) {
        access = createOutputAccess(rpc, workflow)
        outputs.set(workflow, access)
      }
      return access
    },
    [rpc, outputs],
  )

  const tryCommand = useCallback(
    async (request: TriggerTryRequest): Promise<TriggerTryResponse | string> => {
      try {
        return await rpc.call('trigger/try', request)
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc],
  )

  const ping = useCallback(
    async (workflow: string, node: string): Promise<TriggerPingResponse | string> => {
      try {
        const response = await rpc.call('trigger/ping', { workflow, node })
        // 收下了会马上记进触发记录：最近一次跟着变。
        await lister.run(undefined)
        return response
      } catch (reason) {
        return errorMessage(reason)
      }
    },
    [rpc, lister],
  )

  return useMemo(
    () => ({
      list,
      error,
      refresh,
      reopen,
      endpoint,
      pause,
      fire,
      history,
      activity,
      detail,
      cancel,
      clearQueue,
      waive,
      output,
      tryCommand,
      ping,
    }),
    [
      list,
      error,
      refresh,
      reopen,
      endpoint,
      pause,
      fire,
      history,
      activity,
      detail,
      cancel,
      clearQueue,
      waive,
      output,
      tryCommand,
      ping,
    ],
  )
}
