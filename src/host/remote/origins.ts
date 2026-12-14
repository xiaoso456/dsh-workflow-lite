/**
 * dsh-workflow-lite — 导入后记住的来源：记下、列出、检查更新、换地址、解除关联，以及取来源最新的包。
 *
 * 一张工作流记一个来源：源清单地址 + 条目 id，或者直接是包地址（取回来才知道是哪种，两种都按内容认）。
 * 检查只看来源最新的版本号比本机收过的大不大：
 * - 清单：读清单（几 KB），看那一条的版本号；
 * - 包：带 ETag 问，没变就不下；下了也先比哈希，哈希一样就不拆包。
 * 同一个地址一轮只取一次。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/origins
 */

import type { PackOrigin, PackSource } from '../../shared/pack.ts'
import { parseLink } from '../../shared/remoteLink.ts'
import type { FetchTrace, OriginState, OriginView } from '../../shared/wire/remote.ts'
import { openPack } from '../pack/open.ts'
import { stageIn } from '../pack/staging.ts'
import { sha256 } from '../pack/tree.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { isUnreachable } from './download.ts'
import { type Fetched, fetchAny, fetchEntryPackage, type RemoteDeps } from './fetchers.ts'
import { readRemote, type StoredOrigin, updateRemote } from './store.ts'

function stateOf(origin: StoredOrigin): OriginState {
  if (origin.gone === true) return 'gone'
  if (origin.error !== undefined) return 'broken'
  if (origin.latest === null) return 'unknown'
  return origin.latest > (origin.received ?? 0) ? 'update' : 'latest'
}

function viewOf(
  workflow: string,
  origin: StoredOrigin,
  current: OriginView['current'],
): OriginView {
  return {
    workflow,
    url: origin.url,
    ...(origin.entry === undefined ? {} : { entry: origin.entry }),
    received: origin.received,
    latest: origin.latest,
    state: stateOf(origin),
    current,
    ...(origin.checkedAt === undefined ? {} : { checkedAt: origin.checkedAt }),
    ...(origin.okAt === undefined ? {} : { okAt: origin.okAt }),
    ...(origin.error === undefined ? {} : { error: origin.error }),
    ...(origin.unreachable === true ? { unreachable: true as const } : {}),
    ...(origin.mirror === undefined ? {} : { mirror: origin.mirror }),
  }
}

/** 记住来源的工作流（删掉了的不列）。 */
export async function listOrigins(deps: RemoteDeps): Promise<OriginView[]> {
  const record = await readRemote(deps.pack.dataDir)
  const views: OriginView[] = []
  for (const [id, origin] of Object.entries(record.origins)) {
    const workflow = deps.pack.repository.workflowById(id)
    if (workflow !== undefined) {
      views.push(viewOf(workflow.name, origin, await currentOf(deps, workflow.name)))
    }
  }
  return views.sort((a, b) => a.workflow.localeCompare(b.workflow))
}

/** 现在用的是哪一版（内容和某个版本一样）；读不出版本或没存成版本是 `null`。 */
async function currentOf(deps: RemoteDeps, workflow: string): Promise<OriginView['current']> {
  const listed = await deps.pack.repository.listVersions(workflow)
  const row = listed.ok ? listed.result.find((version) => version.current) : undefined
  return row === undefined ? null : { n: row.n, upstream: row.upstream ?? null }
}

function identityOf(deps: RemoteDeps, workflow: string): Outcome<string> {
  const found = deps.pack.repository.workflowByName(workflow)
  return found === undefined ? fail('not_found', `工作流 ${workflow} 不存在`) : ok(found.id)
}

/** 导入后记住来源：收过的就是包里最新的那版。 */
export async function recordOrigin(
  deps: RemoteDeps,
  workflow: string,
  origin: PackSource,
  latest: number,
): Promise<void> {
  const id = deps.pack.repository.workflowByName(workflow)?.id
  if (id === undefined) return
  const now = deps.now()
  await updateRemote(deps.pack.dataDir, (record) => {
    record.origins[id] = {
      url: origin.url,
      ...(origin.entry === undefined ? {} : { entry: origin.entry }),
      received: latest,
      latest,
      checkedAt: now,
      okAt: now,
    }
  })
}

/** 解除关联：只去掉来源，工作流和版本都不动。 */
export async function unlinkOrigin(deps: RemoteDeps, workflow: string): Promise<Outcome<void>> {
  const id = identityOf(deps, workflow)
  if (!id.ok) return id
  await updateRemote(deps.pack.dataDir, (record) => {
    delete record.origins[id.result]
  })
  return ok(undefined)
}

/** 换地址：条目 id 和收过的版本照留，检查状态清掉（下次检查按新地址读）。 */
export async function relinkOrigin(
  deps: RemoteDeps,
  workflow: string,
  input: string,
): Promise<Outcome<OriginView>> {
  const id = identityOf(deps, workflow)
  if (!id.ok) return id
  const link = parseLink(input)
  if (link === null) return fail('invalid_args', '不是 http 或 https 的地址')
  const updated = await updateRemote(deps.pack.dataDir, (record) => {
    const old = record.origins[id.result]
    if (old === undefined) return null
    const next: StoredOrigin = {
      url: link.url,
      ...(old.entry === undefined ? {} : { entry: old.entry }),
      received: old.received,
      latest: null,
    }
    record.origins[id.result] = next
    return next
  })
  if (updated === null) return fail('not_found', `工作流 ${workflow} 没有记住的来源`)
  return ok(viewOf(workflow, updated, await currentOf(deps, workflow)))
}

/** 一轮检查里同一个地址只取一次。 */
type Round = Map<string, Promise<Outcome<Fetched>>>

function fetchOnce(deps: RemoteDeps, round: Round, url: string, etag?: string) {
  const key = `${url}\n${etag ?? ''}`
  let pending = round.get(key)
  if (pending === undefined) {
    pending = fetchAny(deps, url, etag)
    round.set(key, pending)
  }
  return pending
}

/** 检查一个来源，算出新的记录（不写盘）。 */
async function checkOne(
  deps: RemoteDeps,
  round: Round,
  origin: StoredOrigin,
): Promise<StoredOrigin> {
  const now = deps.now()
  const base: StoredOrigin = { ...origin, checkedAt: now }
  delete base.error
  delete base.unreachable
  delete base.gone
  delete base.mirror
  // 清单要每次都读（几 KB）；直接给的包带 ETag 问。
  const got = await fetchOnce(
    deps,
    round,
    origin.url,
    origin.entry === undefined ? origin.etag : undefined,
  )
  if (!got.ok) {
    return {
      ...base,
      error: got.error.message,
      ...(isUnreachable(got.error) ? { unreachable: true as const } : {}),
    }
  }
  const fetched = got.result
  if (fetched.trace.mirror !== undefined) base.mirror = fetched.trace.mirror
  if (fetched.kind === 'same') return { ...base, okAt: now }
  if (fetched.kind === 'index') {
    const entry = fetched.index.workflows.find((item) => item.id === origin.entry)
    if (entry === undefined) return { ...base, okAt: now, gone: true }
    return { ...base, okAt: now, latest: entry.version }
  }
  const hash = sha256(fetched.bytes)
  const etag = fetched.etag === undefined ? {} : { etag: fetched.etag }
  if (hash === origin.sha256 && origin.latest !== null) return { ...base, ...etag, okAt: now }
  const opened = openPack(fetched.bytes)
  if (!opened.ok) return { ...base, error: opened.error.message }
  const latest = Math.max(...opened.result.manifest.versions.map((version) => version.n))
  return { ...base, ...etag, sha256: hash, okAt: now, latest }
}

/** 检查更新：给了工作流只查这一张，不给查全部；回的都是整张记录（没查的照原样）。 */
export async function checkOrigins(
  deps: RemoteDeps,
  workflow?: string,
): Promise<Outcome<OriginView[]>> {
  let only: string | undefined
  if (workflow !== undefined) {
    const id = identityOf(deps, workflow)
    if (!id.ok) return id
    only = id.result
  }
  const record = await readRemote(deps.pack.dataDir)
  const targets = Object.entries(record.origins).filter(
    ([id]) =>
      (only === undefined || id === only) && deps.pack.repository.workflowById(id) !== undefined,
  )
  if (only !== undefined && targets.length === 0) {
    return fail('not_found', `工作流 ${workflow} 没有记住的来源`)
  }
  const round: Round = new Map()
  const checked = await Promise.all(
    targets.map(async ([id, origin]) => ({
      id,
      before: origin,
      after: await checkOne(deps, round, origin),
    })),
  )
  await updateRemote(deps.pack.dataDir, (stored) => {
    for (const { id, before, after } of checked) {
      const now = stored.origins[id]
      // 检查途中别处改过（换了地址、刚更新完）：以别处的为准。
      if (now === undefined || now.url !== before.url || now.received !== before.received) continue
      stored.origins[id] = after
    }
  })
  return ok(await listOrigins(deps))
}

/** 这张工作流记住的来源（没有回 `not_found`）。 */
export async function originOf(
  deps: RemoteDeps,
  workflow: string,
): Promise<Outcome<{ id: string; name: string; origin: StoredOrigin }>> {
  const found = deps.pack.repository.workflowByName(workflow)
  if (found === undefined) return fail('not_found', `工作流 ${workflow} 不存在`)
  const record = await readRemote(deps.pack.dataDir)
  const origin = record.origins[found.id]
  if (origin === undefined) return fail('not_found', `工作流 ${found.name} 没有记住的来源`)
  return ok({ id: found.id, name: found.name, origin })
}

/** 取来源最新的包并暂存（更新用）。 */
export async function stageLatest(
  deps: RemoteDeps,
  origin: StoredOrigin,
): Promise<Outcome<{ token: string; trace: FetchTrace }>> {
  const got = await fetchAny(deps, origin.url)
  if (!got.ok) return got
  const fetched = got.result
  if (fetched.kind === 'same') return fail('io_error', '服务器没给内容')
  let bytes: Uint8Array
  let trace: FetchTrace
  let from: PackOrigin['from']
  if (fetched.kind === 'index') {
    const entry = fetched.index.workflows.find((item) => item.id === origin.entry)
    if (entry === undefined) return fail('not_found', '来源里没有这一条了')
    const pack = await fetchEntryPackage(deps, fetched.base, entry)
    if (!pack.ok) return pack
    bytes = pack.result.bytes
    trace = pack.result.trace
    from = 'index'
  } else {
    bytes = fetched.bytes
    trace = fetched.trace
    from = 'link'
  }
  const token = await stageIn(deps.pack.dataDir, bytes, {
    url: origin.url,
    ...(origin.entry === undefined ? {} : { entry: origin.entry }),
    from,
  })
  return ok({ token, trace })
}

/** 更新完：收过的版本记成包里最新的那版。 */
export async function markReceived(deps: RemoteDeps, id: string, latest: number): Promise<void> {
  const now = deps.now()
  await updateRemote(deps.pack.dataDir, (record) => {
    const origin = record.origins[id]
    if (origin === undefined) return
    origin.received = Math.max(origin.received ?? 0, latest)
    origin.latest = Math.max(origin.latest ?? 0, latest)
    origin.checkedAt = now
    origin.okAt = now
    delete origin.error
    delete origin.unreachable
    delete origin.gone
  })
}
