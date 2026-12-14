/**
 * dsh-workflow-lite — 从网上取一个文件：只认 http / https，跟随跳转，有大小上限和超时。
 *
 * 设了「下载镜像」且是 GitHub 的地址时先经镜像取；镜像取不到就再试一次原地址，并记下镜像那边的原因。
 * 镜像只改从哪下载：返回的地址、解析相对路径的基准都是原地址那边的。
 *
 * 没连通（连不上、超时）的失败带上标记，界面据此建议经镜像下载；{@link probe} 只测通不通、多快，给镜像测速用。
 *
 * 取文件的函数从外面给（测试里换成假的）；宿主里就是 Node 自带的 `fetch`。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/download
 */

import { mirrorLabel, mirrorUrl } from '../../shared/remoteLink.ts'
import { sourceBase } from '../../shared/source.ts'
import type { FetchTrace } from '../../shared/wire/remote.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'

/** 用到的那一小截 `fetch`。 */
export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; redirect: 'follow'; headers: Record<string, string> },
) => Promise<Response>

export interface DownloadOptions {
  fetch: FetchLike
  /** 「下载镜像」设置的值（空 = 不用）。 */
  mirror: string
  maxBytes: number
  timeoutMs: number
  /** 上次取到时服务器给的 ETag：没变时服务器回 304，不用整个再下一遍。 */
  etag?: string
}

export type Downloaded =
  | {
      changed: true
      bytes: Uint8Array
      trace: FetchTrace
      /** 解析相对路径的基准（原地址那边的）。 */
      base: string
      etag?: string
      type: string
    }
  | { changed: false; trace: FetchTrace }

interface Attempt {
  status: number
  bytes: Uint8Array | null
  final: string
  etag?: string
  type: string
}

/** 取一个地址；镜像取不到时退回原地址。 */
export async function download(
  url: string,
  options: DownloadOptions,
): Promise<Outcome<Downloaded>> {
  if (!isWebUrl(url)) return fail('invalid_args', '只能读 http 或 https 的地址')
  const mirrored = mirrorUrl(url, options.mirror)
  const mirror = mirrorLabel(options.mirror)
  let fellBack: string | undefined
  if (mirrored !== null) {
    const viaMirror = await attempt(mirrored, options)
    if (viaMirror.ok) {
      return ok(
        shape(viaMirror.result, { url, final: url, mirror: { mirror, url: mirrored } }, url),
      )
    }
    fellBack = viaMirror.error.message
  }
  const direct = await attempt(url, options)
  if (!direct.ok) {
    if (fellBack === undefined) return direct
    return fail(
      direct.error.code,
      `${direct.error.message}（经 ${mirror} 镜像也没取到：${fellBack}）`,
      direct.error.detail,
    )
  }
  const final = direct.result.final
  return ok(
    shape(
      direct.result,
      { url, final, ...(fellBack === undefined ? {} : { mirror: { mirror, fellBack } }) },
      sourceBase(url, final),
    ),
  )
}

function shape(result: Attempt, trace: Omit<FetchTrace, 'bytes'>, base: string): Downloaded {
  if (result.bytes === null) return { changed: false, trace: { ...trace, bytes: 0 } }
  return {
    changed: true,
    bytes: result.bytes,
    trace: { ...trace, bytes: result.bytes.length },
    base,
    ...(result.etag === undefined ? {} : { etag: result.etag }),
    type: result.type,
  }
}

export function isWebUrl(text: string): boolean {
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * 这次失败是不是没连通（连不上、超时），不是服务器回了错：经镜像可能就通了。
 * 没连通的失败在 `detail` 里带 `unreachable: true` 和没连通的原地址 `url`（界面拿它测速）。
 */
export function isUnreachable(error: { detail?: Record<string, unknown> }): boolean {
  return error.detail?.unreachable === true
}

function headersFor(etag: string | undefined): Record<string, string> {
  return {
    accept: 'application/zip, application/json, */*',
    'user-agent': 'dsh-workflow-lite',
    ...(etag === undefined ? {} : { 'if-none-match': etag }),
  }
}

/** 没连通时的失败（超时与连不上分开说）。 */
function unreachable(
  url: string,
  error: unknown,
  timedOut: boolean,
  timeoutMs: number,
): Outcome<never> {
  const text = timedOut
    ? `等了 ${Math.round(timeoutMs / 1000)} 秒还没取完`
    : `连不上：${reason(error)}`
  return fail('io_error', text, { unreachable: true, url })
}

/**
 * 测一个地址通不通、多快：收到第一块内容就停，不整个下载。
 * @returns 通的话从发出请求到收到第一块的毫秒数。
 */
export async function probe(
  url: string,
  fetcher: FetchLike,
  timeoutMs: number,
): Promise<Outcome<{ ms: number }>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = performance.now()
  try {
    const response = await fetcher(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: headersFor(undefined),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return fail('io_error', statusText(response.status))
    }
    const reader = response.body?.getReader()
    if (reader !== undefined) {
      await reader.read()
      await reader.cancel().catch(() => undefined)
    }
    return ok({ ms: Math.round(performance.now() - started) })
  } catch (error) {
    return unreachable(url, error, controller.signal.aborted, timeoutMs)
  } finally {
    clearTimeout(timer)
  }
}

async function attempt(url: string, options: DownloadOptions): Promise<Outcome<Attempt>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)
  try {
    const response = await options.fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: headersFor(options.etag),
    })
    const final = response.url === '' ? url : response.url
    const type = response.headers.get('content-type') ?? ''
    const etag = response.headers.get('etag') ?? undefined
    if (response.status === 304) {
      await response.body?.cancel().catch(() => undefined)
      return ok({ status: 304, bytes: null, final, type, ...(etag === undefined ? {} : { etag }) })
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return fail('io_error', statusText(response.status))
    }
    const declared = Number(response.headers.get('content-length') ?? Number.NaN)
    if (Number.isFinite(declared) && declared > options.maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return fail(
        'invalid_args',
        `文件太大了（${megabytes(declared)}，上限 ${megabytes(options.maxBytes)}）`,
      )
    }
    const bytes = await readCapped(response, options.maxBytes)
    if (bytes === null) {
      return fail('invalid_args', `文件太大了（上限 ${megabytes(options.maxBytes)}）`)
    }
    return ok({
      status: response.status,
      bytes,
      final,
      type,
      ...(etag === undefined ? {} : { etag }),
    })
  } catch (error) {
    return unreachable(url, error, controller.signal.aborted, options.timeoutMs)
  } finally {
    clearTimeout(timer)
  }
}

/** 一边读一边数，超了就停（不信服务器说的长度）。 */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader()
  if (reader === undefined) return new Uint8Array(0)
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function statusText(status: number): string {
  if (status === 404) return '这个地址不存在（404）'
  if (status === 401 || status === 403) return `没有权限读这个地址（${status}），只能读公开的地址`
  if (status === 429) return '请求太频繁，服务器暂时不给读（429），过一会儿再试'
  return `服务器回了 ${status}`
}

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`
}

/** 连不上的原因：Node 的 `fetch failed` 把真正的原因放在 `cause` 里。 */
function reason(error: unknown): string {
  const cause = (error as { cause?: unknown } | null)?.cause
  const code = (cause as { code?: unknown } | null)?.code
  if (typeof code === 'string') return code
  if (cause instanceof Error) return cause.message
  return error instanceof Error ? error.message : String(error)
}
