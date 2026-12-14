/**
 * dsh-workflow-lite — 工作流中心里「记住来源」的工作流：读一遍记录，进页面时顺手检查一次更新（见 {@link useRemoteList}）。
 *
 * 检查出错不打断别的：记录里那一条标成读不到，原因在 `error` 里。
 * 主机按工作流 id 记来源、读的时候换成当前的名字，「当前用」按读的时候的版本算：`signature`
 * （这一页列着的工作流名和各自的版本信号）一变（改名、删掉、新建，切版本、存版本、改了内容），就重读一遍。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useOrigins
 */

import { useEffect, useMemo, useRef } from 'react'
import type { OriginView } from '../../shared/wire/remote.ts'
import { originsByName } from '../model/origins.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'
import { useRemoteList } from './useRemoteList.ts'

export interface Origins {
  /** 按工作流名（小写）找；还没读到是空表。 */
  byName: ReadonlyMap<string, OriginView>
  /** 正在检查的：`'*'` = 全部，否则是那张工作流的名字。 */
  checking: string | null
  /** 手动检查（不给名字 = 全部）；回检查后的记录，失败回 `null` 并通过 `onError` 报。 */
  check(workflow?: string): Promise<OriginView[] | null>
  reload(): void
}

export function useOrigins(
  rpc: WorkflowLiteRpc,
  active: boolean,
  /** 这一页列着的工作流名和各自的版本信号，排好序拼成一串（不看列表顺序）；还没读到是 `null`。 */
  signature: string | null,
  onError: (text: string) => void,
): Origins {
  const remote = useRemoteList<OriginView>({
    active,
    read: async () => (await rpc.call('remote/origins', {})).origins,
    check: async (workflow) =>
      (await rpc.call('remote/check', workflow === undefined ? {} : { workflow })).origins,
    onError,
  })
  const { reload } = remote
  const seen = useRef(signature)
  useEffect(() => {
    const before = seen.current
    seen.current = signature
    // 第一次读到列表不算变；页面藏着时不读，再进页面会重读。
    if (before === null || signature === before || !active) return
    reload()
  }, [signature, active, reload])
  const byName = useMemo(() => originsByName(remote.list ?? []), [remote.list])
  return { byName, checking: remote.busy, check: remote.check, reload: remote.reload }
}
