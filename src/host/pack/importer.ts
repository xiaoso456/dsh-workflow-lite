/**
 * dsh-workflow-lite — 导入：按用户在预览里的决定，把暂存的包导成一张新工作流或并入同名的那张（{@link applyPack}）。
 *
 * 解包见 `open.ts`，预览见 `inspect.ts`，落盘见 `landing.ts`；这里只管导入特有的：同名校验、触发卡片开关、
 * 记住来源、标签，最后删掉暂存的包。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/importer
 */

import { normalizeName } from '../../shared/naming.ts'
import {
  importTriggerGaps,
  type PackApplyRequest,
  type PackApplyResponse,
  type PackOrigin,
  pickVersions,
} from '../../shared/pack.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import type { PackDeps } from './exporter.ts'
import { inspectPack } from './inspect.ts'
import { land, planLanding } from './landing.ts'
import { openPack } from './open.ts'
import { discard, readIn } from './staging.ts'
import { setSwitches } from './triggerPack.ts'

/** 导入的结果，外加记下来源要用的（勾了「记住来源」才有 `origin`）。 */
export interface AppliedPack extends PackApplyResponse {
  origin?: PackOrigin
  /** 包里最新的版本号（来源那边的编号）。 */
  latest: number
}

/** 按用户的决定导入。 */
export async function applyPack(
  deps: PackDeps,
  request: PackApplyRequest,
): Promise<Outcome<AppliedPack>> {
  const preview = await inspectPack(deps, request, { destination: normalizeName(request.name) })
  if (!preview.ok) return preview
  const zip = await readIn(deps.dataDir, request.token)
  if (!zip.ok) return zip
  const opened = openPack(zip.result)
  if (!opened.ok) return opened
  const { manifest } = opened.result
  // 只能并入同名的那张（预览里比的就是它）。
  if (request.mode === 'merge') {
    if (!preview.result.exists) return fail('not_found', `工作流 ${request.name} 不在了`)
    if (normalizeName(request.name).toLowerCase() !== preview.result.name.toLowerCase()) {
      return fail('invalid_args', `只能并入同名的工作流 ${preview.result.name}`)
    }
  }
  const landing = planLanding(deps, preview.result, request)
  if (!landing.ok) return landing

  // 触发卡片的开关：当前那一版（和工作流现在的内容）照导入的人定的写，没给就照导出时的；
  // 这台机器上打不开的（预览里写了原因）一律关掉。别的版本照包里的。
  const cards = preview.result.triggers?.cards ?? []
  const replacing = request.mode === 'merge' ? preview.result.name : undefined
  const openable = new Set(
    cards
      .filter((card) => importTriggerGaps(card.gaps, replacing).length === 0)
      .map((card) => card.node),
  )
  const wanted = request.enable ?? cards.filter((card) => card.enabled).map((card) => card.node)
  const enable = new Set(wanted.filter((node) => openable.has(node)))

  // 记住来源时，收进来的版本标上来源的编号。只要最新时只收当前那一版（编号照包里的）。
  const origin = request.remember === true ? preview.result.origin : undefined
  const picked = pickVersions(opened.result.versions, manifest.current, request.versions ?? 'all')
  const versions = picked.map((version) => {
    const document = landing.result.rewrite(version.document)
    return {
      ...version,
      ...(origin === undefined ? {} : { upstream: version.n }),
      document: version.n === manifest.current ? setSwitches(document, enable) : document,
    }
  })
  const current = versions.find((version) => version.n === manifest.current)?.document
  if (current === undefined) return fail('invalid_args', '包坏了：找不到当前版本')

  const landed = await land(deps, opened.result, preview.result, landing.result, {
    mode: request.mode,
    name: request.name,
    versions,
    current,
    assets: request.assets,
  })
  if (!landed.ok) return landed
  // 标签：新建的照包里的打上，并入的在原有的上添；颜色只给本机没挑过的标签
  // （打不上不算导入失败，工作流已经进来了）。
  if (manifest.tags.length > 0) {
    const name = landed.result.name
    await (request.mode === 'merge'
      ? deps.repository.addTags(name, manifest.tags)
      : deps.repository.setTags(name, manifest.tags))
    if (Object.keys(manifest.tagColors).length > 0) {
      await deps.repository.adoptTagColors(manifest.tagColors)
    }
  }
  await discard(deps.dataDir, request.token)
  return ok({
    ...landed.result,
    skills: landing.result.skills.map((entry) => ({
      name: entry.skill.name,
      as: entry.as,
      action: entry.action,
    })),
    memories: landing.result.memories,
    latest: Math.max(...manifest.versions.map((version) => version.n)),
    ...(origin === undefined ? {} : { origin }),
  })
}
