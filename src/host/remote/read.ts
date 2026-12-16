/**
 * dsh-workflow-lite — 读一个链接（「发现」页的「添加」）：取回来自己认是什么。
 *
 * - 工作流包：暂存好，回凭据（接着走导入预览）；
 * - 源清单：列成来源的样子（见 {@link indexAsSource}），加不加由界面决定；
 * - 都不是：说清楚读到了什么（取的时候就报了）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/read
 */

import { parseLink } from '../../shared/remoteLink.ts'
import type { RemoteReadResponse } from '../../shared/wire/remote.ts'
import { stageIn } from '../pack/staging.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { fetchAny, type RemoteDeps } from './fetchers.ts'
import { indexAsSource } from './sources.ts'

export async function readLink(
  deps: RemoteDeps,
  input: string,
): Promise<Outcome<RemoteReadResponse>> {
  const link = parseLink(input)
  if (link === null) return fail('invalid_args', '不是 http 或 https 的地址')
  const got = await fetchAny(deps, link.url)
  if (!got.ok) return got
  const fetched = got.result
  if (fetched.kind === 'same') return fail('io_error', '服务器没给内容')
  if (fetched.kind === 'package') {
    const token = await stageIn(deps.pack.dataDir, fetched.bytes, { url: link.url, from: 'link' })
    return ok({ kind: 'package', token, trace: fetched.trace })
  }
  return ok({
    kind: 'index',
    trace: fetched.trace,
    source: await indexAsSource(deps, link.url, fetched),
  })
}
