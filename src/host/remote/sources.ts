/**
 * dsh-workflow-lite — 「发现」页的来源：列出、添加、移除、重读；读链接读到的清单也在这里列成来源的样子。
 *
 * 清单里每一条都对上本机：从这一条导入过的工作流（按记住的「清单地址 + 条目 id」找，改了名也认得）。
 * 来源读不到时照样列出上次读到的内容，并写明原因和上次读到的时间（{@link markFailed}）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/sources
 */

import { parseLink } from '../../shared/remoteLink.ts'
import { resolveEntryUrl, type SourceIndex } from '../../shared/source.ts'
import type { SourceEntryView, SourceView } from '../../shared/wire/remote.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { type FetchedIndex, fetchIndex, type RemoteDeps } from './fetchers.ts'
import { markFailed, markRead, readStatusOf } from './readStatus.ts'
import { type RemoteRecord, readRemote, type StoredSource, updateRemote } from './store.ts'

type LocalEntries = Map<string, { workflow: string; received: number | null }>

function entryKey(url: string, entry: string): string {
  return `${url}\n${entry}`
}

/** 本机从哪些清单条目导入过（工作流已经删掉的不算）。 */
function localEntries(deps: RemoteDeps, record: RemoteRecord): LocalEntries {
  const map: LocalEntries = new Map()
  for (const [id, origin] of Object.entries(record.origins)) {
    if (origin.entry === undefined) continue
    const workflow = deps.pack.repository.workflowById(id)
    if (workflow === undefined) continue
    map.set(entryKey(origin.url, origin.entry), {
      workflow: workflow.name,
      received: origin.received,
    })
  }
  return map
}

function viewOf(
  url: string,
  index: SourceIndex | undefined,
  base: string,
  local: LocalEntries,
  extra: Partial<SourceView> & { added: boolean },
): SourceView {
  const entries: SourceEntryView[] = (index?.workflows ?? []).map((entry) => {
    const mine = local.get(entryKey(url, entry.id))
    return {
      ...entry,
      href: resolveEntryUrl(base, entry.url),
      ...(mine === undefined ? {} : { local: mine }),
    }
  })
  return {
    url,
    name: index?.name ?? '',
    description: index?.description ?? '',
    entries,
    ...extra,
  }
}

/** 加过的来源，自带的排在最前面（移除过的不列）。 */
function storedSources(
  deps: RemoteDeps,
  record: RemoteRecord,
): (StoredSource & { builtin?: true })[] {
  const list: (StoredSource & { builtin?: true })[] = record.sources.map((source) =>
    deps.builtins.includes(source.url) ? { ...source, builtin: true as const } : source,
  )
  const missing = deps.builtins.filter(
    (url) => !record.hidden.includes(url) && !list.some((item) => item.url === url),
  )
  list.unshift(...missing.map((url) => ({ url, addedAt: 0, builtin: true as const })))
  return list.sort((a, b) => Number(b.builtin === true) - Number(a.builtin === true))
}

function isAdded(deps: RemoteDeps, record: RemoteRecord, url: string): boolean {
  return storedSources(deps, record).some((source) => source.url === url)
}

function storedView(source: StoredSource & { builtin?: true }, local: LocalEntries): SourceView {
  return viewOf(source.url, source.snapshot, source.base ?? source.url, local, {
    added: true,
    ...(source.builtin === true ? { builtin: true as const } : {}),
    ...readStatusOf(source),
  })
}

/** 读到了这个来源的清单：记下内容和读的情况。 */
function keepIndex(target: StoredSource, read: FetchedIndex, now: number): void {
  target.snapshot = read.index
  target.base = read.base
  markRead(target, now, read.trace.mirror)
}

/** 「发现」页：加过的来源（上次读到的内容）。 */
export async function listSources(deps: RemoteDeps): Promise<SourceView[]> {
  const record = await readRemote(deps.pack.dataDir)
  const local = localEntries(deps, record)
  return storedSources(deps, record).map((source) => storedView(source, local))
}

/**
 * 读链接读到了一份清单：列成来源的样子（加没加过、本机导入过哪几条）；是加过的来源就顺手更新它记着的内容。
 */
export async function indexAsSource(
  deps: RemoteDeps,
  url: string,
  read: FetchedIndex,
): Promise<SourceView> {
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    const known = stored.sources.find((source) => source.url === url)
    if (known !== undefined) keepIndex(known, read, now)
    return stored
  })
  return viewOf(url, read.index, read.base, localEntries(deps, record), {
    added: isAdded(deps, record, url),
    checkedAt: now,
    okAt: now,
  })
}

/** 加一个来源：先读一遍，是清单才加。 */
export async function addSource(deps: RemoteDeps, input: string): Promise<Outcome<SourceView>> {
  const link = parseLink(input)
  if (link === null) return fail('invalid_args', '不是 http 或 https 的地址')
  const got = await fetchIndex(deps, link.url)
  if (!got.ok) return got
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    stored.hidden = stored.hidden.filter((url) => url !== link.url)
    const at = stored.sources.findIndex((source) => source.url === link.url)
    const fresh: StoredSource = { url: link.url, addedAt: stored.sources[at]?.addedAt ?? now }
    keepIndex(fresh, got.result, now)
    if (at === -1) stored.sources.push(fresh)
    else stored.sources[at] = fresh
    return stored
  })
  const source = storedSources(deps, record).find((item) => item.url === link.url)
  if (source === undefined) return fail('io_error', '来源没加上')
  return ok(storedView(source, localEntries(deps, record)))
}

/** 移除一个来源：已经导入的工作流和它们记住的来源不动。自带的来源记下「移除过」，不再自动列出。 */
export async function removeSource(deps: RemoteDeps, url: string): Promise<void> {
  await updateRemote(deps.pack.dataDir, (stored) => {
    stored.sources = stored.sources.filter((source) => source.url !== url)
    if (deps.builtins.includes(url) && !stored.hidden.includes(url)) stored.hidden.push(url)
  })
}

/** 重读来源（不给 `url` 重读全部）：读不到的留着上次的内容，记下原因。 */
export async function refreshSources(deps: RemoteDeps, url?: string): Promise<SourceView[]> {
  const before = await readRemote(deps.pack.dataDir)
  const targets = storedSources(deps, before).filter(
    (source) => url === undefined || source.url === url,
  )
  const results = await Promise.all(
    targets.map(async (source) => ({ source, got: await fetchIndex(deps, source.url) })),
  )
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    for (const { source, got } of results) {
      let target = stored.sources.find((item) => item.url === source.url)
      if (target === undefined) {
        // 自带的来源第一次读：这时才落进文件。
        if (stored.hidden.includes(source.url)) continue
        target = { url: source.url, addedAt: now }
        stored.sources.push(target)
      }
      if (got.ok) keepIndex(target, got.result, now)
      else markFailed(target, now, got.error)
    }
    return stored
  })
  const local = localEntries(deps, record)
  return storedSources(deps, record).map((source) => storedView(source, local))
}
