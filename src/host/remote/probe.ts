/**
 * dsh-workflow-lite — 镜像测速：一个 GitHub 地址没连通时，同时经各个预设镜像试一次，看哪个通、多快。
 *
 * 只取到第一块内容就停，不整个下载；不改设置，选哪个由人定。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/probe
 */

import { mirrorChoices } from '../../shared/remoteLink.ts'
import type { MirrorProbe } from '../../shared/wire/remote.ts'
import { type FetchLike, probe } from './download.ts'

/** 每个镜像最多等多久（比正常下载短：测速是为了给建议，不该让人久等）。 */
const PROBE_TIMEOUT_MS = 10_000

/** 经各个预设镜像试这个地址；这个地址用不了的镜像不列。 */
export async function probeMirrors(fetch: FetchLike, url: string): Promise<MirrorProbe[]> {
  return Promise.all(
    mirrorChoices(url).map(async (choice): Promise<MirrorProbe> => {
      const got = await probe(choice.url, fetch, PROBE_TIMEOUT_MS)
      return got.ok
        ? { mirror: choice.value, label: choice.label, ms: got.result.ms }
        : { mirror: choice.value, label: choice.label, ms: null, error: got.error.message }
    }),
  )
}
