/**
 * dsh-workflow-lite — 「制作自己的来源」里正在编辑的那份源清单：增、改、去掉工作流，和文件里原来的比改了什么，拼成要写下的清单。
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
} from '../../shared/source.ts'

export interface DraftEntry {
  id: string
  name: string
  version: number
  url: string
  description: string
  tags: string[]
  /** 文件里原来的那一条；这次新加的没有。 */
  saved?: SourceEntry
}

export interface SourceDraft {
  name: string
  entries: DraftEntry[]
}

/** 要自己填的几项（版本从 1 起，不会空着）。 */
export type RequiredField = 'name' | 'url'

/** 相对文件里原来那份改了什么。 */
export interface DraftChanges {
  added: number
  edited: number
  removed: number
  renamed: boolean
}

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

function draftEntry(saved: SourceEntry): DraftEntry {
  return {
    id: saved.id,
    name: saved.name,
    version: saved.version,
    url: saved.url,
    description: saved.description,
    tags: [...saved.tags],
    saved,
  }
}

export function draftOf(index: SourceIndex): SourceDraft {
  return { name: index.name, entries: index.workflows.map(draftEntry) }
}

/** 换到一个已有清单的文件夹：读它的，这边新加、还没存过的接在后面。 */
export function openedDraft(index: SourceIndex, before: SourceDraft): SourceDraft {
  const opened = draftOf(index)
  const has = new Set(opened.entries.map((entry) => entry.id))
  const fresh = before.entries.filter((entry) => entry.saved === undefined && !has.has(entry.id))
  return { ...opened, entries: [...opened.entries, ...fresh] }
}

/** 写下之后：各条记成「文件里就是这样」，正在填的字不动。 */
export function savedDraft(draft: SourceDraft, index: SourceIndex): SourceDraft {
  const written = new Map(index.workflows.map((entry) => [entry.id, entry]))
  return {
    ...draft,
    entries: draft.entries.map(({ saved: _, ...entry }) => {
      const saved = written.get(entry.id)
      return saved === undefined ? entry : { ...entry, saved }
    }),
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

function sameEntry(entry: DraftEntry, saved: SourceEntry): boolean {
  return (
    entry.name.trim() === saved.name &&
    entry.version === saved.version &&
    entry.url.trim() === saved.url &&
    entry.description.trim() === saved.description &&
    entry.tags.join('\n') === saved.tags.join('\n')
  )
}

/** 和文件里那份比；`file` 是 `null`（还没有清单）时都算新加的。 */
export function draftChanges(draft: SourceDraft, file: SourceIndex | null): DraftChanges {
  const before = new Map((file?.workflows ?? []).map((entry) => [entry.id, entry]))
  let added = 0
  let edited = 0
  for (const entry of draft.entries) {
    const saved = before.get(entry.id)
    if (saved === undefined) added += 1
    else if (!sameEntry(entry, saved)) edited += 1
    before.delete(entry.id)
  }
  return {
    added,
    edited,
    removed: before.size,
    renamed: file !== null && draft.name.trim() !== file.name,
  }
}

export function isChanged(changes: DraftChanges): boolean {
  return changes.added + changes.edited + changes.removed > 0 || changes.renamed
}

/** 拼成要写下的清单；`now` 是改过的条目的更新时间。 */
export function draftIndex(draft: SourceDraft, file: SourceIndex | null, now: Date): SourceIndex {
  const name = draft.name.trim()
  return {
    ...(file ?? emptySourceIndex(name)),
    name,
    workflows: draft.entries.map((entry) => writtenEntry(entry, now)),
  }
}

function writtenEntry(entry: DraftEntry, now: Date): SourceEntry {
  const { saved } = entry
  if (saved !== undefined && sameEntry(entry, saved)) return saved
  const url = entry.url.trim()
  const { version } = entry
  const samePack = saved !== undefined && saved.url === url && saved.version === version
  return {
    id: entry.id,
    name: entry.name.trim(),
    description: entry.description.trim(),
    tags: entry.tags,
    version,
    updatedAt: now.toISOString(),
    url,
    ...(samePack && saved.sha256 !== undefined ? { sha256: saved.sha256 } : {}),
    ...(samePack && saved.bytes !== undefined ? { bytes: saved.bytes } : {}),
  }
}
