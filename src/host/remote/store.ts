/**
 * dsh-workflow-lite — 来源的本机记录：`<数据目录>/remote.json`。
 *
 * - `sources`：「发现」里加过的来源，连同上次读到的清单（读不到时照样列出来）；
 * - `hidden`：移除过的自带来源（不再自动列出）；
 * - `origins`：导入后记住的来源，按工作流的身份（`workflowId`）记，本机改名不影响。
 *
 * 不写进工作流文件：写进去的话内容键会变，「当前用的是不是来源的版本」就认不出来了，导出时还会带出去。
 * 读改写在同一个进程里排队（同一个文件一条队），写走原子写。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/store
 */

import { join } from 'node:path'
import { readSourceIndex, type SourceIndex } from '../../shared/source.ts'
import type { MirrorUse } from '../../shared/wire/remote.ts'
import { readFileText, writeFileAtomic } from '../store/atomic.ts'

/** 插件自带的来源：插件仓库根目录的源清单（可以移除）。 */
export const BUILTIN_SOURCE =
  'https://raw.githubusercontent.com/xiaoso456/dsh-workflow-lite/HEAD/wflite.json'

export interface StoredSource {
  url: string
  addedAt: number
  /** 上次读到的清单。 */
  snapshot?: SourceIndex
  /** 解析相对路径的基准（上次读到清单的地址）。 */
  base?: string
  checkedAt?: number
  okAt?: number
  error?: string
  /** 上次没读到是因为没连通（连不上、超时），经镜像可能就通了。 */
  unreachable?: true
  /** 上次读的时候和镜像的关系（没读到时不给）。 */
  mirror?: MirrorUse
}

export interface StoredOrigin {
  url: string
  entry?: string
  /** 本机收过的来源最新版本号。 */
  received: number | null
  /** 上次检查时来源的最新版本号。 */
  latest: number | null
  checkedAt?: number
  okAt?: number
  error?: string
  /** 上次没读到是因为没连通（连不上、超时），经镜像可能就通了。 */
  unreachable?: true
  /** 上次读的时候和镜像的关系（没读到时不给）。 */
  mirror?: MirrorUse
  /** 清单里没有这一条了。 */
  gone?: true
  /** 直接给包链接时：上次的 ETag 和包的哈希（没变就不用再拆包看）。 */
  etag?: string
  sha256?: string
}

export interface RemoteRecord {
  sources: StoredSource[]
  hidden: string[]
  origins: Record<string, StoredOrigin>
}

const FILE = 'remote.json'

export function remoteFile(dataDir: string): string {
  return join(dataDir, FILE)
}

const queues = new Map<string, Promise<unknown>>()

/** 读一份（文件不在或坏了当空的）。 */
export async function readRemote(dataDir: string): Promise<RemoteRecord> {
  const text = await readFileText(remoteFile(dataDir))
  if (text === null) return empty()
  try {
    return normalize(JSON.parse(text))
  } catch {
    return empty()
  }
}

/** 读、改、写一份（同一个文件排队，不会两头各改各的）。 */
export function updateRemote<T>(dataDir: string, change: (record: RemoteRecord) => T): Promise<T> {
  const file = remoteFile(dataDir)
  const run = async (): Promise<T> => {
    const record = await readRemote(dataDir)
    const result = change(record)
    await writeFileAtomic(file, `${JSON.stringify(record, null, 2)}\n`)
    return result
  }
  const previous = queues.get(file) ?? Promise.resolve()
  const next = previous.then(run, run)
  queues.set(
    file,
    next.catch(() => undefined),
  )
  return next
}

function empty(): RemoteRecord {
  return { sources: [], hidden: [], origins: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function version(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

/** 逐项读回（坏的项丢掉，不连累整份）。 */
function normalize(raw: unknown): RemoteRecord {
  const record = empty()
  if (!isRecord(raw)) return record
  for (const item of Array.isArray(raw.sources) ? raw.sources : []) {
    if (!isRecord(item) || str(item.url) === undefined) continue
    const read = item.snapshot === undefined ? null : readSourceIndex(item.snapshot)
    record.sources.push(
      clean({
        url: item.url as string,
        addedAt: num(item.addedAt) ?? 0,
        snapshot: read?.ok === true ? read.index : undefined,
        base: str(item.base),
        checkedAt: num(item.checkedAt),
        okAt: num(item.okAt),
        error: str(item.error),
        unreachable: item.unreachable === true ? (true as const) : undefined,
        mirror: mirrorUse(item.mirror),
      }),
    )
  }
  for (const url of Array.isArray(raw.hidden) ? raw.hidden : []) {
    if (typeof url === 'string') record.hidden.push(url)
  }
  if (isRecord(raw.origins)) {
    for (const [id, item] of Object.entries(raw.origins)) {
      if (!isRecord(item) || str(item.url) === undefined) continue
      record.origins[id] = clean({
        url: item.url as string,
        entry: str(item.entry),
        received: version(item.received),
        latest: version(item.latest),
        checkedAt: num(item.checkedAt),
        okAt: num(item.okAt),
        error: str(item.error),
        unreachable: item.unreachable === true ? (true as const) : undefined,
        mirror: mirrorUse(item.mirror),
        gone: item.gone === true ? (true as const) : undefined,
        etag: str(item.etag),
        sha256: str(item.sha256),
      })
    }
  }
  return record
}

function mirrorUse(raw: unknown): MirrorUse | undefined {
  if (!isRecord(raw)) return undefined
  const mirror = str(raw.mirror)
  if (mirror === undefined) return undefined
  const url = str(raw.url)
  if (url !== undefined) return { mirror, url }
  const fellBack = str(raw.fellBack)
  return fellBack === undefined ? undefined : { mirror, fellBack }
}

/** 去掉值是 `undefined` 的键（写出去的文件干净些，也合 `exactOptionalPropertyTypes`）。 */
function clean<T extends object>(value: { [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}
