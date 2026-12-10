/**
 * dsh-workflow-lite — 「发现」页的来源：先摆出主机记着的那份，每次打开工作流中心后第一次进页面时再联网读一遍
 * （见 {@link useRemoteList}）。
 *
 * - `refresh(url?)`：重新读（不给 = 全部）；读不到的那个来源标成读不到，别的照常；
 * - `add(url)` / `remove(url)`：加、移除来源，回新的列表里那一项 / 没回；出错抛给调用的地方提示；
 * - `reload()`：只重读主机记着的那份（导入、更新之后，「已导入」「有更新」跟上）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useSources
 */

import { useCallback } from 'react'
import type { SourceView } from '../../shared/wire/remote.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'
import { useRemoteList } from './useRemoteList.ts'

export interface Sources {
  /** 还没读到是 `null`。 */
  list: SourceView[] | null
  /** 正在读的：`'*'` = 全部，否则是那个来源的地址。 */
  refreshing: string | null
  refresh(url?: string): Promise<void>
  add(url: string): Promise<SourceView>
  remove(url: string): Promise<void>
  reload(): void
}

export function useSources(
  rpc: WorkflowLiteRpc,
  active: boolean,
  onError: (text: string) => void,
): Sources {
  const remote = useRemoteList<SourceView>({
    active,
    read: async () => (await rpc.call('remote/sources', {})).sources,
    check: async (url) =>
      (await rpc.call('remote/sourceRefresh', url === undefined ? {} : { url })).sources,
    onError,
  })
  const { check, update } = remote

  const refresh = useCallback(
    async (url?: string): Promise<void> => {
      await check(url)
    },
    [check],
  )

  const add = useCallback(
    async (url: string): Promise<SourceView> => {
      const added = await rpc.call('remote/sourceAdd', { url })
      update((list) => [...list.filter((source) => source.url !== added.url), added])
      return added
    },
    [rpc, update],
  )

  const remove = useCallback(
    async (url: string): Promise<void> => {
      await rpc.call('remote/sourceRemove', { url })
      update((list) => list.filter((source) => source.url !== url))
    },
    [rpc, update],
  )

  return { list: remote.list, refreshing: remote.busy, refresh, add, remove, reload: remote.reload }
}
