/**
 * dsh-workflow-lite — 读来源、取包、取更新失败时给人看的：一句话；没连通的是 GitHub 的地址时，
 * 再带上这个地址和换了镜像之后怎么重试（界面上紧跟一条镜像建议）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/readFailure
 */

import { canSuggestMirror } from '../model/mirror.ts'
import { errorMessage, unreachableUrl } from '../rpc.ts'

export interface ReadFailure {
  text: string
  mirror?: { url: string; retry(): void | Promise<void> }
}

/** 不给 `retry` 就不建议镜像（这次失败不是读远处的东西）。 */
export function readFailure(caught: unknown, retry?: () => void | Promise<void>): ReadFailure {
  const url = unreachableUrl(caught)
  return {
    text: errorMessage(caught),
    ...(retry !== undefined && canSuggestMirror(url) ? { mirror: { url, retry } } : {}),
  }
}
