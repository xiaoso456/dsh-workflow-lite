/**
 * dsh-workflow-lite — 「发现」页的来源：列出、添加、自己做一个（或改它）、移除、重读；读链接读到的清单也在这里列成来源的样子。
 *
 * 清单里每一条都对上本机：从这一条导入过的工作流（按记住的「清单地址 + 条目 id」找，改了名也认得）。
 * 来源读不到时照样列出上次读到的内容，并写明原因和上次读到的时间（{@link markFailed}）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/sources
 */

import { parseLink } from '../../shared/remoteLink.ts'
import type { SourceEntry, SourceIndex } from '../../shared/source.ts'
import type { SourceEntryView, SourceView } from '../../shared/wire/remote.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { entryAddress, type FetchedIndex, fetchIndex, type RemoteDeps } from './fetchers.ts'
import { dropMade, isMade, madeFile, newMadeAddress, writeMade } from './made.ts'
import { markFailed, markRead, readStatusOf } from './readStatus.ts'
import { type RemoteRecord, readRemote, type StoredSource, updateRemote } from './store.ts'

/** 清单里的一条对上本机哪张工作流（没有就是没导入）。 */
type LocalOf = (url: string, entry: SourceEntry) => SourceEntryView['local']

function entryKey(url: string, entry: string): string {
  return `${url}\n${entry}`
}

/** 本机从哪些清单条目导入过（工作流已经删掉的不算）；自己做的来源里列的本机工作流也认出来。 */
function localEntries(deps: RemoteDeps, record: RemoteRecord): LocalOf {
  const map = new Map<string, SourceEntryView['local']>()
  for (const [id, origin] of Object.entries(record.origins)) {
    if (origin.entry === undefined) continue
    const workflow = deps.pack.repository.workflowById(id)
    if (workflow === undefined) continue
    map.set(entryKey(origin.url, origin.entry), {
      workflow: workflow.name,
      received: origin.received,
    })
  }
  return (url, entry) => {
    const imported = map.get(entryKey(url, entry.id))
    if (imported !== undefined || !isMade(url)) return imported
    const own = deps.pack.repository.workflowById(entry.id)
    return own === undefined
      ? undefined
      : { workflow: own.name, received: entry.version, own: true }
  }
}

function viewOf(
  url: string,
  index: SourceIndex | undefined,
  base: string,
  local: LocalOf,
  extra: Partial<SourceView> & { added: boolean },
): SourceView {
  const entries: SourceEntryView[] = (index?.workflows ?? []).map((entry) => {
    const mine = local(url, entry)
    return {
      ...entry,
      href: entryAddress(base, entry.url),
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

function storedView(
  deps: RemoteDeps,
  source: StoredSource & { builtin?: true },
  local: LocalOf,
): SourceView {
  const file = madeFile(deps.pack.dataDir, source.url)
  return viewOf(source.url, source.snapshot, source.base ?? source.url, local, {
    added: true,
    ...(file === null ? {} : { file }),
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
  return storedSources(deps, record).map((source) => storedView(deps, source, local))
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
  return got.ok ? keepSource(deps, link.url, got.result) : got
}

/** 记进来源列表：没有就加上，有就换成这次读到的内容。 */
async function keepSource(
  deps: RemoteDeps,
  url: string,
  read: FetchedIndex,
): Promise<Outcome<SourceView>> {
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    stored.hidden = stored.hidden.filter((item) => item !== url)
    const at = stored.sources.findIndex((source) => source.url === url)
    const fresh: StoredSource = { url, addedAt: stored.sources[at]?.addedAt ?? now }
    keepIndex(fresh, read, now)
    if (at === -1) stored.sources.push(fresh)
    else stored.sources[at] = fresh
    return stored
  })
  const source = storedSources(deps, record).find((item) => item.url === url)
  if (source === undefined) return fail('io_error', '来源没加上')
  return ok(storedView(deps, source, localEntries(deps, record)))
}

/** 存一个自己做的来源：不给 `url` 是新的一个，写好文件就进来源列表；给了就改那一个。 */
export async function saveSource(
  deps: RemoteDeps,
  url: string | undefined,
  raw: unknown,
): Promise<Outcome<SourceView>> {
  const address = url ?? newMadeAddress()
  if (url !== undefined && !isAdded(deps, await readRemote(deps.pack.dataDir), url)) {
    return fail('not_found', '这个来源已经移除了')
  }
  const written = await writeMade(deps.pack.dataDir, address, raw)
  if (!written.ok) return written
  return keepSource(deps, address, {
    index: written.result,
    base: address,
    trace: { url: address, final: address, bytes: 0 },
  })
}

/** 移除一个来源：已经导入的工作流和它们记住的来源不动。自带的来源记下「移除过」，不再自动列出；自己做的连清单文件一起删。 */
export async function removeSource(deps: RemoteDeps, url: string): Promise<void> {
  await updateRemote(deps.pack.dataDir, (stored) => {
    stored.sources = stored.sources.filter((source) => source.url !== url)
    if (deps.builtins.includes(url) && !stored.hidden.includes(url)) stored.hidden.push(url)
  })
  await dropMade(deps.pack.dataDir, url)
}

/** 重读来源（不给 `url` 重读全部）：读不到的留着上次的内容，记下原因。 */
export async function refreshSources(deps: RemoteDeps, url?: string): Promise<SourceView[]> {
  const before = await readRemote(deps.pack.dataDir)
  const targets = storedSources(deps, before).filter(
    (source) => url === undefined || source.url === url,
  )
  const started = deps.now()
  const results = await Promise.all(
    targets.map(async (source) => ({ source, got: await fetchIndex(deps, source.url) })),
  )
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    for (const { source, got } of results) {
      let target = stored.sources.find((item) => item.url === source.url)
      if (target === undefined) {
        // 自带的来源第一次读：这时才落进文件。别的是读的时候被移除了，不加回来。
        if (source.builtin !== true || stored.hidden.includes(source.url)) continue
        target = { url: source.url, addedAt: now }
        stored.sources.push(target)
      }
      // 读的时候刚存过（自己做的来源）、刚加过：以那次的为准，别拿先读到的盖回去。
      if ((target.okAt ?? 0) > started) continue
      if (got.ok) keepIndex(target, got.result, now)
      else markFailed(target, now, got.error)
    }
    return stored
  })
  const local = localEntries(deps, record)
  return storedSources(deps, record).map((source) => storedView(deps, source, local))
}
