/**
 * dsh-workflow-lite — 来源相关的几样取法：读一个链接（包或清单）、取清单里的一条、把取回来的包暂存好。
 * 自己做的来源（`made.ts`）也从这里取：清单和相对路径的包读它的文件夹，写网址的包照样下载。
 *
 * 大小上限：清单 {@link SOURCE_MAX_BYTES}，包沿用 {@link PACK_MAX_BYTES}；超时：清单 30 秒，包 3 分钟。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/fetchers
 */

import { PACK_MAX_BYTES, type PackOrigin } from '../../shared/pack.ts'
import {
  resolveEntryUrl,
  SOURCE_MAX_BYTES,
  type SourceEntry,
  type SourceIndex,
} from '../../shared/source.ts'
import type { FetchTrace } from '../../shared/wire/remote.ts'
import type { PackDeps } from '../pack/exporter.ts'
import { stageIn } from '../pack/staging.ts'
import { sha256 } from '../pack/tree.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { classify } from './classify.ts'
import { type DownloadOptions, download, type FetchLike } from './download.ts'
import { isMade, readMade, readMadePackage } from './made.ts'

/** 来源相关的操作要的东西。 */
export interface RemoteDeps {
  pack: PackDeps
  fetch: FetchLike
  /** 「下载镜像」设置的现值。 */
  mirror: () => string
  now: () => number
  /** 自带的来源（`store.ts` 的 `BUILTIN_SOURCES`；测试里换成假的）。 */
  builtins: readonly string[]
}

const INDEX_TIMEOUT_MS = 30_000
const PACKAGE_TIMEOUT_MS = 180_000

function options(deps: RemoteDeps, kind: 'any' | 'index', etag?: string): DownloadOptions {
  return {
    fetch: deps.fetch,
    mirror: deps.mirror(),
    maxBytes: kind === 'index' ? SOURCE_MAX_BYTES : PACK_MAX_BYTES,
    timeoutMs: kind === 'index' ? INDEX_TIMEOUT_MS : PACKAGE_TIMEOUT_MS,
    ...(etag === undefined ? {} : { etag }),
  }
}

/** 取到的一份清单；`base` 是解析里面相对路径的基准（跟随跳转之后的地址）。 */
export interface FetchedIndex {
  index: SourceIndex
  base: string
  trace: FetchTrace
}

/** 取回来的东西：包（字节）或清单（解析好的）。 */
export type Fetched =
  | { kind: 'package'; bytes: Uint8Array; trace: FetchTrace; etag?: string }
  | ({ kind: 'index' } & FetchedIndex)
  /** 带 ETag 问的，服务器说没变。 */
  | { kind: 'same'; trace: FetchTrace }

/** 取一个地址，看它是包还是清单；都不是的说清楚读到了什么。 */
export async function fetchAny(
  deps: RemoteDeps,
  url: string,
  etag?: string,
): Promise<Outcome<Fetched>> {
  if (isMade(url)) {
    const made = await fetchMade(deps, url)
    return made.ok ? ok({ kind: 'index', ...made.result }) : made
  }
  const got = await download(url, options(deps, 'any', etag))
  if (!got.ok) return got
  const result = got.result
  if (!result.changed) return ok({ kind: 'same', trace: result.trace })
  const what = classify(result.bytes, result.type)
  if (what.kind === 'package') {
    return ok({
      kind: 'package',
      bytes: result.bytes,
      trace: result.trace,
      ...(result.etag === undefined ? {} : { etag: result.etag }),
    })
  }
  if (what.kind === 'index') {
    if (result.bytes.length > SOURCE_MAX_BYTES) return fail('invalid_args', '源清单太大了')
    return ok({ kind: 'index', index: what.index, base: result.base, trace: result.trace })
  }
  return fail('invalid_args', what.message)
}

async function fetchMade(deps: RemoteDeps, url: string): Promise<Outcome<FetchedIndex>> {
  const read = await readMade(deps.pack.dataDir, url)
  if (!read.ok) return read
  return ok({ index: read.result, base: url, trace: { url, final: url, bytes: 0 } })
}

/** 取一份清单（取回来不是清单就是错）。 */
export async function fetchIndex(deps: RemoteDeps, url: string): Promise<Outcome<FetchedIndex>> {
  if (isMade(url)) return fetchMade(deps, url)
  const got = await download(url, options(deps, 'index'))
  if (!got.ok) return got
  if (!got.result.changed) return fail('io_error', '服务器没给内容')
  const what = classify(got.result.bytes, got.result.type)
  if (what.kind === 'index') {
    return ok({ index: what.index, base: got.result.base, trace: got.result.trace })
  }
  if (what.kind === 'package') {
    return fail('invalid_args', '这是一个工作流包，不是源清单：直接在「工作流」页导入它')
  }
  return fail('invalid_args', what.message)
}

/** 清单里一条的包在哪：完整的网址；自己做的来源里的相对路径照原样（从它的文件夹里找）。 */
export function entryAddress(base: string, url: string): string | null {
  return resolveEntryUrl(base, url) ?? (isMade(base) ? url : null)
}

interface FetchedPackage {
  bytes: Uint8Array
  type: string
  trace: FetchTrace
}

async function fetchPackageBytes(
  deps: RemoteDeps,
  base: string,
  entry: SourceEntry,
): Promise<Outcome<FetchedPackage>> {
  const href = entryAddress(base, entry.url)
  if (href === null)
    return fail('invalid_args', `清单里「${entry.name}」的包地址不对：${entry.url}`)
  if (isMade(base) && resolveEntryUrl(base, entry.url) === null) {
    const read = await readMadePackage(deps.pack.dataDir, base, entry.url)
    if (!read.ok) return read
    const bytes = read.result
    return ok({ bytes, type: '', trace: { url: base, final: base, bytes: bytes.length } })
  }
  const got = await download(href, options(deps, 'any'))
  if (!got.ok) return got
  return got.result.changed ? ok(got.result) : fail('io_error', '服务器没给内容')
}

/** 取清单里一条的包：地址按清单的地址解析，写了哈希就核对。 */
export async function fetchEntryPackage(
  deps: RemoteDeps,
  base: string,
  entry: SourceEntry,
): Promise<Outcome<{ bytes: Uint8Array; trace: FetchTrace }>> {
  const got = await fetchPackageBytes(deps, base, entry)
  if (!got.ok) return got
  if (classify(got.result.bytes, got.result.type).kind !== 'package') {
    return fail('invalid_args', `「${entry.name}」的包地址读到的不是工作流包：${entry.url}`)
  }
  if (entry.sha256 !== undefined && sha256(got.result.bytes) !== entry.sha256) {
    return fail(
      'invalid_args',
      `「${entry.name}」的包和清单里写的哈希对不上（可能还没传完），过一会儿再试`,
    )
  }
  return ok({ bytes: got.result.bytes, trace: got.result.trace })
}

/** 取清单里的一条并暂存（记下来处，导入时能记住来源）。 */
export async function stageEntry(
  deps: RemoteDeps,
  url: string,
  id: string,
): Promise<Outcome<{ token: string; trace: FetchTrace; entry: SourceEntry }>> {
  const index = await fetchIndex(deps, url)
  if (!index.ok) return index
  const entry = index.result.index.workflows.find((item) => item.id === id)
  if (entry === undefined) return fail('not_found', '来源里没有这一条了')
  const got = await fetchEntryPackage(deps, index.result.base, entry)
  if (!got.ok) return got
  const origin: PackOrigin = { url, entry: id, from: 'index' }
  const token = await stageIn(deps.pack.dataDir, got.result.bytes, origin)
  return ok({ token, trace: got.result.trace, entry })
}
