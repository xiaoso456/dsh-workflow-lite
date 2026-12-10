/**
 * dsh-workflow-lite — 从来源更新：以版本为单位，不比较、不合并内容。
 *
 * 1. 来源的版本原样进「版本」，标上来源的编号，接在本机版本后面；和已有版本内容一样的不重复存，本机版本一个不删；
 *    本机收过的（来源编号不大于收过的）不再收。
 * 2. 当前用哪一版由人选：切过去走现有的版本切换（现在的内容不属于任何版本时先自动存一版）。
 * 3. 缺省切不切只看现在用的是不是来源的版本：是就切到最新，本机的版本或没存的改动就留着。
 * 4. 版本之外照导入的规矩：资料文件撞了统一选一边（缺省跟着切不切走）；skill 照导入预览选；
 *    记忆用本机攒下的（本机没有的照包里建）；来源的版本里触发卡片都是关着的。
 *
 * 预览和真的更新走同一套：读包 → 落地方案 → 收哪些版本；预览拿版本去试排（{@link Repository.planMerge}），
 * 更新拿去落盘（`land`）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/update
 */

import type { PackImportPreview, PackMemoryAction, PackSkillAction } from '../../shared/pack.ts'
import type {
  RemoteUpdateApplyRequest,
  RemoteUpdateApplyResponse,
  RemoteUpdateRequest,
  UpdatePreview,
  UpdateVersionRow,
} from '../../shared/wire/remote.ts'
import { inspectPack } from '../pack/inspect.ts'
import { type LandingPlan, land, planLanding } from '../pack/landing.ts'
import { type OpenedPack, openPack } from '../pack/open.ts'
import { discard, readIn } from '../pack/staging.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import type { ImportVersion } from '../store/versionPlan.ts'
import type { RemoteDeps } from './fetchers.ts'
import { markReceived, originOf, stageLatest } from './origins.ts'

function scopeOf(request: { cwd?: string; session?: string }): { cwd?: string; session?: string } {
  return {
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    ...(request.session === undefined ? {} : { session: request.session }),
  }
}

/** 一次更新要收的东西：包、和本机比过的预览、落地方案、本机还没收过的版本（图已改好、标了来源编号）。 */
interface Incoming {
  opened: OpenedPack
  preview: PackImportPreview
  landing: LandingPlan
  versions: ImportVersion[]
  /** 来源最新的版本号。 */
  latest: number
}

async function readIncoming(
  deps: RemoteDeps,
  name: string,
  received: number | null,
  request: { token: string; cwd?: string; session?: string },
  skills: Record<string, PackSkillAction>,
): Promise<Outcome<Incoming>> {
  const preview = await inspectPack(
    deps.pack,
    { token: request.token, ...scopeOf(request) },
    { into: name, destination: name },
  )
  if (!preview.ok) return preview
  const zip = await readIn(deps.pack.dataDir, request.token)
  if (!zip.ok) return zip
  const opened = openPack(zip.result)
  if (!opened.ok) return opened
  // 记忆用本机攒下的：本机已有的一律「用本机的」（没有的照包里建）。
  const memories: Record<string, PackMemoryAction> = {}
  for (const memory of opened.result.manifest.memories) memories[memory.id] = 'use'
  const landing = planLanding(deps.pack, preview.result, { skills, memories })
  if (!landing.ok) return landing
  const versions = opened.result.versions
    .filter((version) => received === null || version.n > received)
    .map((version) => ({
      ...version,
      upstream: version.n,
      document: landing.result.rewrite(version.document),
    }))
  return ok({
    opened: opened.result,
    preview: preview.result,
    landing: landing.result,
    versions,
    latest: Math.max(...opened.result.manifest.versions.map((version) => version.n)),
  })
}

/** 取来源最新的包，算出更新之后的版本和缺省的选择。 */
export async function previewUpdate(
  deps: RemoteDeps,
  request: RemoteUpdateRequest,
): Promise<Outcome<UpdatePreview>> {
  const bound = await originOf(deps, request.workflow)
  if (!bound.ok) return bound
  const { name, origin } = bound.result
  const staged = await stageLatest(deps, origin)
  if (!staged.ok) return staged
  const { token, trace } = staged.result
  const built = await buildPreview(deps, name, origin.received, { ...request, token })
  if (!built.ok) {
    await discard(deps.pack.dataDir, token)
    return built
  }
  return ok({ ...built.result, token, trace })
}

async function buildPreview(
  deps: RemoteDeps,
  name: string,
  received: number | null,
  request: RemoteUpdateRequest & { token: string },
): Promise<Outcome<Omit<UpdatePreview, 'token' | 'trace'>>> {
  const incoming = await readIncoming(deps, name, received, request, {})
  if (!incoming.ok) return incoming
  const { preview, versions } = incoming.result
  const listed = await deps.pack.repository.listVersions(name)
  if (!listed.ok) return listed
  const planned = await deps.pack.repository.planMerge(name, versions)
  if (!planned.ok) return planned
  const placed = new Map(planned.result.placed.map((entry) => [entry.from, entry.to]))

  const rows: UpdateVersionRow[] = [
    ...planned.result.planned.map(({ n, version }) => ({
      n,
      createdAt: version.createdAt,
      note: version.note,
      upstream: version.n,
      nodeCount: version.document.nodes.length,
      fresh: true,
      current: false,
    })),
    ...listed.result.map((entry) => ({
      n: entry.n,
      createdAt: entry.createdAt,
      note: entry.note,
      // 内容一样、这次顺手标上来源编号的（更新时会写进版本文件）。
      ...(entry.upstream === undefined
        ? upstreamOf(placed, entry.n)
        : { upstream: entry.upstream }),
      nodeCount: entry.nodeCount,
      fresh: false,
      current: entry.current,
      ...(entry.autoBefore === undefined ? {} : { autoBefore: entry.autoBefore }),
    })),
  ].sort((a, b) => b.n - a.n)

  const currentRow = rows.find((row) => row.current)
  const current = currentRow?.n ?? null
  const currentUpstream = currentRow?.upstream ?? null
  const target = targetOf(rows, placed, versions.at(-1)?.n)
  const top = rows.reduce((max, row) => Math.max(max, row.n), 0)
  const unsaved = preview.unsaved
  return ok({
    workflow: name,
    versions: rows,
    nothing: planned.result.planned.length === 0 && (target === null || target.n === current),
    unsaved,
    current,
    currentUpstream,
    target,
    autoSave: unsaved ? top + 1 : null,
    defaultSwitch: target !== null && target.n !== current && currentUpstream !== null && !unsaved,
    clashes: preview.clashes,
    skillsRoot: preview.skillsRoot,
    skills: preview.skills,
    memories: {
      kept: preview.memories.filter((memory) => memory.exists).length,
      created: preview.memories.filter((memory) => !memory.exists).length,
    },
  })
}

function upstreamOf(placed: ReadonlyMap<number, number>, n: number): { upstream?: number } {
  for (const [from, to] of placed) if (to === n) return { upstream: from }
  return {}
}

/**
 * 切到哪：来源最新的那版落到的地方；这次没收新的，就是本机里来源编号最大的那版。
 */
function targetOf(
  rows: readonly { n: number; upstream?: number }[],
  placed: ReadonlyMap<number, number>,
  newest: number | undefined,
): UpdatePreview['target'] {
  if (newest !== undefined) {
    const n = placed.get(newest)
    return n === undefined ? null : { n, upstream: newest }
  }
  const best = rows
    .filter((row) => row.upstream !== undefined)
    .sort((a, b) => (b.upstream ?? 0) - (a.upstream ?? 0))[0]
  return best?.upstream === undefined ? null : { n: best.n, upstream: best.upstream }
}

/** 按选的更新：并入版本 → 要切就切 → 记下收过的版本。 */
export async function applyUpdate(
  deps: RemoteDeps,
  request: RemoteUpdateApplyRequest,
): Promise<Outcome<RemoteUpdateApplyResponse>> {
  const bound = await originOf(deps, request.workflow)
  if (!bound.ok) return bound
  const { id, name, origin } = bound.result
  const incoming = await readIncoming(deps, name, origin.received, request, request.skills ?? {})
  if (!incoming.ok) return incoming
  const { opened, preview, landing, versions, latest } = incoming.result
  // 留着现在的内容，只并入版本；来源的版本里触发卡片照包里的（导出时都关着）。
  const landed = await land(deps.pack, opened, preview, landing, {
    mode: 'merge',
    name,
    versions,
    current: null,
    assets: request.assets ?? (request.switch ? 'package' : 'local'),
  })
  if (!landed.ok) return landed
  await discard(deps.pack.dataDir, request.token)

  let switched: number | null = null
  let saved: number | null = null
  if (request.switch) {
    const listed = await deps.pack.repository.listVersions(name)
    const placed = new Map(landed.result.placed.map((entry) => [entry.from, entry.to]))
    const target = targetOf(listed.ok ? listed.result : [], placed, versions.at(-1)?.n)
    if (target !== null) {
      const restored = await deps.pack.repository.restoreVersion(name, target.n, 'keep')
      if (!restored.ok) {
        await markReceived(deps, id, latest)
        return fail(
          restored.error.code,
          `新版本已经收进「版本」，但没切过去：${restored.error.message}`,
        )
      }
      switched = target.n
      saved = restored.result.saved?.n ?? null
    }
  }
  await markReceived(deps, id, latest)
  return ok({ workflow: name, added: landed.result.versions, switched, saved })
}
