/**
 * dsh-workflow-lite — 画布看这台 DSH 配了哪些 MCP 服务（`host/mcpServers`），给「检查」用。
 *
 * 服务会被停用、启用，所以不缓存：图里写到的服务名变了（加了、改了一项）才重读，没写到就不读。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/mcp
 */

import { useEffect, useState } from 'react'
import type { McpCatalog } from '../../shared/mcp/catalog.ts'
import { mcpNames } from '../../shared/mcp/check.ts'
import type { WorkflowDocument } from '../../shared/types.ts'

/**
 * 这张图要用的 MCP 服务清单：图里写到了才读（`read` 要稳定）；没写到、还没读到、读不出来是 `null`。
 */
export function useDocMcp(
  read: (() => Promise<McpCatalog>) | undefined,
  doc: WorkflowDocument | null,
): McpCatalog | null {
  const key = mcpNames(doc).join('\n')
  const [catalog, setCatalog] = useState<McpCatalog | null>(null)
  useEffect(() => {
    if (read === undefined || key === '') {
      setCatalog(null)
      return
    }
    let alive = true
    read().then(
      (found) => {
        if (alive) setCatalog(found)
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [read, key])
  return catalog
}
