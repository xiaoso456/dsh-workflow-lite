/**
 * dsh-workflow-lite — 源清单 `wflite.json`：一个地址列出一组工作流（只做目录，不装工作流内容）。
 *
 * ```json
 * {
 *   "format": 1,
 *   "kind": "dsh-workflow-lite.source",
 *   "name": "团队工作流",
 *   "workflows": [
 *     { "id": "…", "name": "代码评审", "description": "…", "tags": ["评审"],
 *       "version": 6, "updatedAt": "2026-12-01T08:00:00.000Z",
 *       "url": "代码评审.wflite.zip", "sha256": "…", "bytes": 18234 }
 *   ]
 * }
 * ```
 *
 * - `id` 是作者那边工作流的稳定身份（改名不变），导入的人记住「清单地址 + 条目 id」；
 * - `url` 可以写相对路径，以读到清单的地址为基准解析（规则同网页里的相对链接）；
 * - 格式版本比本插件新的拒绝读，叫人先升级插件；以后只加字段。
 *
 * 纯类型与纯函数，不碰磁盘、不碰网络。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/source
 */

import { normalizeTags } from './tags.ts'

export const SOURCE_FORMAT = 1
export const SOURCE_KIND = 'dsh-workflow-lite.source'
/** 源清单的约定文件名（仓库地址、「发布到文件夹」都用它）。 */
export const SOURCE_FILE = 'wflite.json'
/** 源清单最大多少字节（再大就不是目录了）。 */
export const SOURCE_MAX_BYTES = 1024 * 1024
/** 一份清单最多列几条。 */
export const SOURCE_MAX_ENTRIES = 500

/** 清单里的一条工作流。 */
export interface SourceEntry {
  /** 稳定的条目 id（作者那边的工作流身份）。 */
  id: string
  name: string
  description: string
  tags: string[]
  /** 来源最新的版本号（作者那边的编号）。 */
  version: number
  /** ISO 时间；没写是空串。 */
  updatedAt: string
  /** 包地址：完整的 http(s) 地址，或相对清单地址的路径。 */
  url: string
  /** 包的 sha256（十六进制小写）；没写就不校验。 */
  sha256?: string
  bytes?: number
}

export interface SourceIndex {
  format: number
  kind: typeof SOURCE_KIND
  name: string
  description: string
  workflows: SourceEntry[]
}

export type SourceRead =
  | { ok: true; index: SourceIndex }
  | { ok: false; message: string; newer?: number }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, max = 2000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 条目 id：字母数字开头，只含字母数字与 `-_.`，不超过 80 个字。 */
export function isEntryId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(value)
}

const SHA256 = /^[a-f0-9]{64}$/u

const MADE = /^local:([a-f0-9]{16})$/u

/** 自己做的来源没有网址，用 `local:<id>` 当它的地址；回里面的 id，不是这种地址回 `null`。 */
export function madeSourceId(address: string): string | null {
  return MADE.exec(address)?.[1] ?? null
}

/** 看一眼像不像源清单（不管格式对不对）：分类取回的内容时用。 */
export function looksLikeSource(raw: unknown): boolean {
  return isRecord(raw) && raw.kind === SOURCE_KIND
}

/** 读源清单：格式不对说哪里不对；格式比本插件新带上 `newer`。坏的条目跳过，不连累整份。 */
export function readSourceIndex(raw: unknown): SourceRead {
  const bad = (what: string): SourceRead => ({ ok: false, message: `源清单不对：${what}` })
  if (!isRecord(raw)) return bad('不是一个对象')
  if (raw.kind !== SOURCE_KIND) return { ok: false, message: '这不是 workflow-lite 的源清单' }
  const format = raw.format
  if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) return bad('format')
  if (format > SOURCE_FORMAT) {
    return {
      ok: false,
      message: `源清单格式 v${format} 比本插件认得的 v${SOURCE_FORMAT} 新，请先升级插件`,
      newer: format,
    }
  }
  if (!Array.isArray(raw.workflows)) return bad('workflows')
  const workflows: SourceEntry[] = []
  const seen = new Set<string>()
  for (const item of raw.workflows.slice(0, SOURCE_MAX_ENTRIES)) {
    const entry = readEntry(item)
    if (entry === null || seen.has(entry.id)) continue
    seen.add(entry.id)
    workflows.push(entry)
  }
  return {
    ok: true,
    index: {
      format,
      kind: SOURCE_KIND,
      name: text(raw.name, 200),
      description: text(raw.description),
      workflows,
    },
  }
}

function readEntry(raw: unknown): SourceEntry | null {
  if (!isRecord(raw)) return null
  const { id, version, url } = raw
  if (!isEntryId(id)) return null
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null
  if (typeof url !== 'string' || url.trim() === '') return null
  const name = text(raw.name, 200)
  const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.toLowerCase() : undefined
  const bytes = raw.bytes
  return {
    id,
    name: name === '' ? id : name,
    description: text(raw.description),
    tags: normalizeTags(raw.tags),
    version,
    updatedAt: text(raw.updatedAt, 40),
    url: url.trim(),
    ...(sha256 !== undefined && SHA256.test(sha256) ? { sha256 } : {}),
    ...(typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 0 ? { bytes } : {}),
  }
}

/**
 * 条目的包地址解析成完整地址：相对路径以 `base`（读到清单的地址）为基准；只认 http / https。
 * 解析不出来回 `null`。
 */
export function resolveEntryUrl(base: string, url: string): string | null {
  try {
    const resolved = new URL(url, base)
    return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : null
  } catch {
    return null
  }
}

/**
 * 解析相对路径用的基准：跟随跳转之后的地址；跳到的地址带查询参数时（签名过的临时链接，
 * 相对解析会丢掉参数）退回请求的地址。
 */
export function sourceBase(requested: string, final: string): string {
  try {
    return new URL(final).search === '' ? final : requested
  } catch {
    return requested
  }
}

/** 一份空清单（「发布到文件夹」第一次写时用）。 */
export function emptySourceIndex(name: string): SourceIndex {
  return { format: SOURCE_FORMAT, kind: SOURCE_KIND, name, description: '', workflows: [] }
}

/** 更新清单里的一条（按 id），其余不动；没有就加在最后。 */
export function upsertEntry(index: SourceIndex, entry: SourceEntry): SourceIndex {
  const at = index.workflows.findIndex((item) => item.id === entry.id)
  const workflows =
    at === -1
      ? [...index.workflows, entry]
      : index.workflows.map((item, i) => (i === at ? entry : item))
  return { ...index, workflows }
}

/** 清单的规范写法。 */
export function sourceText(index: SourceIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`
}
