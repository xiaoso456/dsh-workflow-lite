/**
 * dsh-workflow-lite — 读一个链接（导入页），以及「发现」页的来源：列出、添加、移除、重读。
 *
 * 清单里每一条都对上本机：从这一条导入过的工作流（按记住的「清单地址 + 条目 id」找，改了名也认得）。
 * 来源读不到时照样列出上次读到的内容，并写明原因和上次读到的时间。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/sources
 */

import { parseLink } from '../../shared/remoteLink.ts'
import { resolveEntryUrl, type SourceIndex } from '../../shared/source.ts'
import type {
  MirrorUse,
  RemoteReadResponse,
  SourceEntryView,
  SourceView,
} from '../../shared/wire/remote.ts'
import { stageIn } from '../pack/staging.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { isUnreachable } from './download.ts'
import { fetchAny, fetchIndex, type RemoteDeps } from './fetchers.ts'
import {
  BUILTIN_SOURCE,
  type RemoteRecord,
  readRemote,
  type StoredSource,
  updateRemote,
} from './store.ts'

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

/** 加过的来源，自带的那个在最前面（移除过就不列）。 */
function storedSources(record: RemoteRecord): (StoredSource & { builtin?: true })[] {
  const list: (StoredSource & { builtin?: true })[] = record.sources.map((source) =>
    source.url === BUILTIN_SOURCE ? { ...source, builtin: true as const } : source,
  )
  if (
    !record.hidden.includes(BUILTIN_SOURCE) &&
    !list.some((item) => item.url === BUILTIN_SOURCE)
  ) {
    list.unshift({ url: BUILTIN_SOURCE, addedAt: 0, builtin: true })
  }
  return list.sort((a, b) => Number(b.builtin === true) - Number(a.builtin === true))
}

function isAdded(record: RemoteRecord, url: string): boolean {
  return storedSources(record).some((source) => source.url === url)
}

function storedView(source: StoredSource & { builtin?: true }, local: LocalEntries): SourceView {
  return viewOf(source.url, source.snapshot, source.base ?? source.url, local, {
    added: true,
    ...(source.builtin === true ? { builtin: true as const } : {}),
    ...(source.checkedAt === undefined ? {} : { checkedAt: source.checkedAt }),
    ...(source.okAt === undefined ? {} : { okAt: source.okAt }),
    ...(source.error === undefined ? {} : { error: source.error }),
    ...(source.unreachable === true ? { unreachable: true as const } : {}),
    ...(source.mirror === undefined ? {} : { mirror: source.mirror }),
  })
}

/** 记下这次和镜像的关系（没经镜像就去掉上次的）。 */
function withMirror(target: StoredSource, mirror: MirrorUse | undefined): void {
  if (mirror === undefined) delete target.mirror
  else target.mirror = mirror
}

/** 「发现」页：加过的来源（上次读到的内容）。 */
export async function listSources(deps: RemoteDeps): Promise<SourceView[]> {
  const record = await readRemote(deps.pack.dataDir)
  const local = localEntries(deps, record)
  return storedSources(record).map((source) => storedView(source, local))
}

/** 读一个链接：是包就暂存好；是清单就列出来（记下它的内容，加过的来源顺手更新）。 */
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
  const now = deps.now()
  const record = await updateRemote(deps.pack.dataDir, (stored) => {
    const known = stored.sources.find((source) => source.url === link.url)
    if (known !== undefined) {
      Object.assign(known, {
        snapshot: fetched.index,
        base: fetched.base,
        checkedAt: now,
        okAt: now,
      })
      delete known.error
      delete known.unreachable
      withMirror(known, fetched.trace.mirror)
    }
    return stored
  })
  const local = localEntries(deps, record)
  return ok({
    kind: 'index',
    trace: fetched.trace,
    source: viewOf(link.url, fetched.index, fetched.base, local, {
      added: isAdded(record, link.url),
      checkedAt: now,
      okAt: now,
    }),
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
    const fresh: StoredSource = {
      url: link.url,
      addedAt: now,
      snapshot: got.result.index,
      base: got.result.base,
      checkedAt: now,
      okAt: now,
      ...(got.result.trace.mirror === undefined ? {} : { mirror: got.result.trace.mirror }),
    }
    const at = stored.sources.findIndex((source) => source.url === link.url)
    if (at === -1) stored.sources.push(fresh)
    else stored.sources[at] = { ...fresh, addedAt: stored.sources[at]?.addedAt ?? now }
    return stored
  })
  const source = storedSources(record).find((item) => item.url === link.url)
  if (source === undefined) return fail('io_error', '来源没加上')
  return ok(storedView(source, localEntries(deps, record)))
}

/** 移除一个来源：已经导入的工作流和它们记住的来源不动。自带的来源记下「移除过」，不再自动列出。 */
export async function removeSource(deps: RemoteDeps, url: string): Promise<void> {
  await updateRemote(deps.pack.dataDir, (stored) => {
    stored.sources = stored.sources.filter((source) => source.url !== url)
    if (url === BUILTIN_SOURCE && !stored.hidden.includes(url)) stored.hidden.push(url)
  })
}

/** 重读来源（不给 `url` 重读全部）：读不到的留着上次的内容，记下原因。 */
export async function refreshSources(deps: RemoteDeps, url?: string): Promise<SourceView[]> {
  const before = await readRemote(deps.pack.dataDir)
  const targets = storedSources(before).filter((source) => url === undefined || source.url === url)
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
      target.checkedAt = now
      if (got.ok) {
        target.snapshot = got.result.index
        target.base = got.result.base
        target.okAt = now
        delete target.error
        delete target.unreachable
        withMirror(target, got.result.trace.mirror)
      } else {
        target.error = got.error.message
        delete target.mirror
        if (isUnreachable(got.error)) target.unreachable = true
        else delete target.unreachable
      }
    }
    return stored
  })
  const local = localEntries(deps, record)
  return storedSources(record).map((source) => storedView(source, local))
}
