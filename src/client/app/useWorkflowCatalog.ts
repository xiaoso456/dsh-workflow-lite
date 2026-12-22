/**
 * dsh-workflow-lite — 本机有哪些工作流、标签各是什么颜色：先用工作流中心记着的那份，进来时再读一遍。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useWorkflowCatalog
 */

import { useEffect, useState } from 'react'
import type { GraphListResponse } from '../../shared/wire/graph.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'
import { hubCache, putHubSnapshot } from './hubCache.ts'

/** 还没读到是 `null`；读不到就留着旧的。 */
export function useWorkflowCatalog(rpc: WorkflowLiteRpc): GraphListResponse | null {
  const [list, setList] = useState<GraphListResponse | null>(() => hubCache(rpc).workflows)
  useEffect(() => {
    let alive = true
    rpc.call('graph/list', {}).then(
      (next) => {
        const merged = putHubSnapshot(rpc, 'workflows', next)
        if (alive) setList(merged)
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [rpc])
  return list
}
