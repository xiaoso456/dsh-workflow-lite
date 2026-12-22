/**
 * dsh-workflow-lite — 「发现」页的来源：先摆出主机记着的那份，每次打开工作流中心后第一次进页面时再联网读一遍
 * （见 {@link useRemoteList}）。
 *
 * - `refresh(url?)`：重新读（不给 = 全部）；读不到的那个来源标成读不到，别的照常；
 * - `add(url)` / `save(url, index)` / `remove(url)`：加来源、存自己做的来源（`null` = 新的一个）、移除，
 *   前两个回列表里那一项；出错抛给调用的地方提示；
 * - `latest(url)`：现在就重读这一个，回它最新的样子（读不到回 `undefined`）；
 * - `reload()`：只重读主机记着的那份（导入、更新之后，「已导入」「有更新」跟上）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useSources
 */

import { useCallback } from 'react'
import type { SourceIndex } from '../../shared/source.ts'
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
  save(url: string | null, index: SourceIndex): Promise<SourceView>
  latest(url: string): Promise<SourceView | undefined>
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

  /** 列表里换掉这一项；没有就接在最后。 */
  const keep = useCallback(
    (kept: SourceView): SourceView => {
      update((list) =>
        list.some((source) => source.url === kept.url)
          ? list.map((source) => (source.url === kept.url ? kept : source))
          : [...list, kept],
      )
      return kept
    },
    [update],
  )

  const add = useCallback(
    async (url: string): Promise<SourceView> => keep(await rpc.call('remote/sourceAdd', { url })),
    [rpc, keep],
  )

  const save = useCallback(
    async (url: string | null, index: SourceIndex): Promise<SourceView> =>
      keep(await rpc.call('remote/sourceSave', { index, ...(url === null ? {} : { url }) })),
    [rpc, keep],
  )

  const latest = useCallback(
    async (url: string): Promise<SourceView | undefined> =>
      (await check(url))?.find((source) => source.url === url),
    [check],
  )

  const remove = useCallback(
    async (url: string): Promise<void> => {
      await rpc.call('remote/sourceRemove', { url })
      update((list) => list.filter((source) => source.url !== url))
    },
    [rpc, update],
  )

  return {
    list: remote.list,
    refreshing: remote.busy,
    refresh,
    add,
    save,
    latest,
    remove,
    reload: remote.reload,
  }
}
