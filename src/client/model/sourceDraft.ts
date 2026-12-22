/**
 * dsh-workflow-lite — 改自己做的来源：编辑框里正在填的那一条（{@link DraftEntry}），和清单上的几种改动（放进一条、去掉一条）。
 * 纯计算，不碰界面。
 *
 * 没动过的条目原样写回；改过的换上新的更新时间，地址或版本变了就不再带包的校验值和大小（说的是原来那个包）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/sourceDraft
 */

import { PACK_SUFFIX } from '../../shared/pack.ts'
import {
  emptySourceIndex,
  resolveEntryUrl,
  type SourceEntry,
  type SourceIndex,
  upsertEntry,
} from '../../shared/source.ts'
import type { SourceView } from '../../shared/wire/remote.ts'

export interface DraftEntry {
  id: string
  name: string
  version: number
  url: string
  description: string
  tags: string[]
}

/** 要自己填的几项（版本从 1 起，不会空着）。 */
export type RequiredField = 'name' | 'url'

export function newEntryId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function blankEntry(id = newEntryId()): DraftEntry {
  return { id, name: '', version: 1, url: '', description: '', tags: [] }
}

/**
 * 从本机的工作流填一条：名称、版本、标签照它的，地址是导出的包的文件名（包和清单放在一起时就能用）。
 * 名字里在网址中另有意思的 `%`、`#` 先转义。
 */
export function localEntry(workflow: {
  id: string | undefined
  name: string
  version: number
  tags: readonly string[]
}): DraftEntry {
  return {
    ...blankEntry(workflow.id),
    name: workflow.name,
    version: workflow.version,
    url: `${workflow.name}${PACK_SUFFIX}`.replace(/[%#]/gu, encodeURIComponent),
    tags: [...workflow.tags],
  }
}

/** 清单里的一条拿来改。 */
export function draftEntry(saved: SourceEntry): DraftEntry {
  return {
    id: saved.id,
    name: saved.name,
    version: saved.version,
    url: saved.url,
    description: saved.description,
    tags: [...saved.tags],
  }
}

/** 来源现在的清单（「发现」里的那一项去掉只在本机有意义的几样）。 */
export function indexOf(source: Pick<SourceView, 'name' | 'description' | 'entries'>): SourceIndex {
  return {
    ...emptySourceIndex(source.name),
    description: source.description,
    workflows: source.entries.map(({ href: _href, local: _local, ...entry }) => entry),
  }
}

/**
 * 包地址能不能用：完整的 http(s) 地址，或相对清单的路径。
 * 漏写了 `https://` 的网址（`github.com/…`）会被当成相对路径、别人取不到，这里不认。
 */
export function isEntryUrl(text: string): boolean {
  const url = text.trim()
  if (url === '' || /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\//iu.test(url)) return false
  return resolveEntryUrl('https://source.example/wflite.json', url) !== null
}

/** 还没填好的必填项。 */
export function missingFields(entry: DraftEntry): RequiredField[] {
  const missing: RequiredField[] = []
  if (entry.name.trim() === '') missing.push('name')
  if (!isEntryUrl(entry.url)) missing.push('url')
  return missing
}

/** 收尾：去掉各项头尾的空白。 */
export function tidyEntry(entry: DraftEntry): DraftEntry {
  return {
    ...entry,
    name: entry.name.trim(),
    url: entry.url.trim(),
    description: entry.description.trim(),
  }
}

/** 填的内容一样（编辑框里有没有动过）。 */
export function sameDraft(a: DraftEntry, b: DraftEntry): boolean {
  return (
    a.name === b.name &&
    a.version === b.version &&
    a.url === b.url &&
    a.description === b.description &&
    a.tags.join('\n') === b.tags.join('\n')
  )
}

/** 放进清单：已有的（同一个 id）换掉，没有的接在后面；`now` 是改过的条目的更新时间。 */
export function putEntry(index: SourceIndex, entry: DraftEntry, now: Date): SourceIndex {
  const saved = index.workflows.find((item) => item.id === entry.id)
  const tidy = tidyEntry(entry)
  if (saved !== undefined && sameDraft(tidy, draftEntry(saved))) return index
  const samePack = saved !== undefined && saved.url === tidy.url && saved.version === tidy.version
  return upsertEntry(index, {
    ...tidy,
    updatedAt: now.toISOString(),
    ...(samePack && saved.sha256 !== undefined ? { sha256: saved.sha256 } : {}),
    ...(samePack && saved.bytes !== undefined ? { bytes: saved.bytes } : {}),
  })
}

export function dropEntry(index: SourceIndex, id: string): SourceIndex {
  return { ...index, workflows: index.workflows.filter((entry) => entry.id !== id) }
}
