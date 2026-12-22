/**
 * dsh-workflow-lite — `source/*`：打开、保存本机文件夹里的源清单（「制作自己的来源」页）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/source
 */

import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import { openSourceFolder, saveSourceFolder } from '../pack/sourceFile.ts'
import { asRecord, failFrom, ok, optionalString, type RpcResult, requireString } from './shared.ts'

export async function dispatchSource(
  endpoint: Extract<WorkflowLiteEndpoint, `source/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  const input = asRecord(payload)
  switch (endpoint) {
    case 'source/open': {
      const outcome = await openSourceFolder(optionalString(input, 'folder'))
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'source/save': {
      const outcome = await saveSourceFolder(requireString(input, 'folder'), input.index)
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}
