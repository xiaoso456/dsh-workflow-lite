/**
 * dsh-workflow-lite — 导入预览（{@link inspectPack}）：暂存的包和本机比一比——重名、没存的改动、并进同名那张时版本怎么落、
 * 资料文件撞没撞、skill / 记忆本机有没有、外部的东西找不找得到、触发卡片在这台机器上能不能打开，以及包从哪来的（记住来源用）。
 *
 * 只读，不写任何东西。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/inspect
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalize } from 'pathe'
import { mcpState } from '../../shared/mcp/check.ts'
import { idKey } from '../../shared/model.ts'
import { isAbsoluteRoot } from '../../shared/outputPaths.ts'
import {
  freeName,
  type PackImportPreview,
  type PackMemoryPreview,
  type PackMergePreview,
  type PackOrigin,
  type PackSkill,
  type PackSkillPreview,
  pickVersions,
} from '../../shared/pack.ts'
import type { VersionEntry } from '../../shared/types.ts'
import type { HostAgentsResponse } from '../../shared/wire/host.ts'
import { listSkills } from '../hostFs.ts'
import { freeMemoryId, readMemoryMeta } from '../store/memories.ts'
import { assetsDir, assetsRoot, pathKind, scanWorkflowDir } from '../store/paths.ts'
import type { Outcome } from '../store/repoResult.ts'
import type { ImportVersion } from '../store/versionPlan.ts'
import type { PackDeps } from './exporter.ts'
import { openPack } from './open.ts'
import { readIn, stagedOrigin } from './staging.ts'
import { fingerprint, readTree, sha256, slash, walkTree } from './tree.ts'
import { previewTriggers } from './triggerPack.ts'

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** 本机上已有的同名 skill 和包里的比一比。 */
async function compareSkill(
  deps: PackDeps,
  skill: PackSkill,
  visible: ReadonlyMap<string, string | undefined>,
  taken: (name: string) => boolean,
): Promise<PackSkillPreview> {
  const target = join(deps.skillsRoot, skill.name)
  const listed = visible.get(skill.name)
  let existing: string | undefined
  let overwritable = false
  if ((await pathKind(target)) === 'dir') {
    existing = target
    overwritable = true
  } else if (listed !== undefined) {
    existing = dirname(listed)
  }
  let state: PackSkillPreview['state'] = 'new'
  if (existing !== undefined) {
    const tree = await walkTree(existing)
    const local = tree === null ? [] : (await readTree(tree)).files
    state = fingerprint(local) === fingerprint(skill.files) ? 'same' : 'different'
  } else if (visible.has(skill.name)) {
    // 同名的内置 / 插件 skill（没有目录）：比不了，当成不一样。
    state = 'different'
  }
  return {
    name: skill.name,
    source: skill.source,
    files: skill.files.map((file) => ({ path: file.path, bytes: file.bytes })),
    bytes: skill.files.reduce((sum, file) => sum + file.bytes, 0),
    state,
    target: slash(target),
    ...(existing === undefined ? {} : { existing: slash(existing) }),
    overwritable,
    rename: freeName(skill.name, taken),
  }
}

/** 本机能看到的 skill：名字 → SKILL.md 的路径（内置的没有路径）。 */
async function visibleSkills(
  deps: PackDeps,
  scope: { cwd?: string; session?: string },
): Promise<Map<string, string | undefined>> {
  const listed = await listSkills(deps.skills, scope)
  return new Map(listed.skills.map((skill) => [skill.name, skill.path]))
}

/** 已经被占的工作流名（大小写不敏感；同名目录也算）。 */
async function takenWorkflowNames(dataDir: string): Promise<Set<string>> {
  const scan = await scanWorkflowDir(dataDir)
  return new Set([...scan.names, ...scan.directories].map((name) => name.toLowerCase()))
}

/** 预览的对象：`destination` 导入后叫什么（看触发卡片的 HTTP 地址占没占用），`into` 并入哪一张（缺省是同名的那张）。 */
export interface InspectOptions {
  destination?: string
  into?: string
}

/** 读上传的包，给出预览。 */
export async function inspectPack(
  deps: PackDeps,
  request: { token: string; cwd?: string; session?: string },
  options: InspectOptions = {},
): Promise<Outcome<PackImportPreview>> {
  const zip = await readIn(deps.dataDir, request.token)
  if (!zip.ok) return zip
  const opened = openPack(zip.result)
  if (!opened.ok) return opened
  const { manifest } = opened.result
  const name = manifest.workflow.name
  // 并入的那张：缺省是同名的；从来源更新时是记住来源的那张（本机可能改过名）。
  const target = options.into ?? name

  const takenNames = await takenWorkflowNames(deps.dataDir)
  const present = takenNames.has(target.toLowerCase())
  let unsaved = false
  let merge: PackMergePreview | undefined
  if (present) {
    const listed = await deps.repository.listVersions(target)
    unsaved = !listed.ok || !listed.result.some((version) => version.current)
    merge = await previewMerge(deps, target, opened.result.versions, manifest.current, listed)
  }
  const suggested = freeName(name, (candidate) => takenNames.has(candidate.toLowerCase()))

  // 并入时资料目录里同一路径内容不一样的文件。
  const clashes: string[] = []
  if (present) {
    const dir = assetsDir(deps.dataDir, target)
    for (const file of manifest.assets) {
      try {
        const local = await readFile(join(dir, file.path))
        if (sha256(new Uint8Array(local)) !== file.sha256) clashes.push(file.path)
      } catch {
        // 本机没有这个文件：不算撞。
      }
    }
  }

  const scope = {
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    ...(request.session === undefined ? {} : { session: request.session }),
  }
  const visible = await visibleSkills(deps, scope)
  // 换名安装用的名字不能和本机能看到的、skillsRoot 里已有的（哪怕没开给模型用）、这一包里别的重名。
  const installed = new Set<string>()
  try {
    for (const entry of await readdir(deps.skillsRoot)) installed.add(entry.toLowerCase())
  } catch {
    // 还没有 skillsRoot。
  }
  const skills: PackSkillPreview[] = []
  for (const skill of manifest.skills) {
    skills.push(
      await compareSkill(
        deps,
        skill,
        visible,
        (candidate) =>
          visible.has(candidate) ||
          installed.has(candidate.toLowerCase()) ||
          manifest.skills.some((other) => other.name === candidate) ||
          skills.some((other) => other.rename === candidate),
      ),
    )
  }

  // 记忆：和本机记忆库比；「另存一份」用的新 id 彼此也不能撞。
  const memories: PackMemoryPreview[] = []
  const renamedTo = new Set<string>()
  for (const memory of manifest.memories) {
    const local = await readMemoryMeta(deps.dataDir, memory.id)
    let rename = memory.id
    for (let n = 2; ; n += 1) {
      const free = await freeMemoryId(deps.dataDir, rename)
      if (free !== null && !renamedTo.has(idKey(free))) {
        rename = free
        break
      }
      if (n > 99) break
      rename = `${memory.id}-${n}`
    }
    renamedTo.add(idKey(rename))
    memories.push({
      id: memory.id,
      type: memory.type,
      name: memory.name,
      files: memory.files.length,
      bytes: memory.files.reduce((sum, file) => sum + file.bytes, 0),
      exists: local !== null,
      ...(local !== null && local !== 'invalid' ? { existingName: local.name } : {}),
      rename,
    })
  }

  const external: PackImportPreview['external'] = []
  for (const entry of manifest.external) {
    let found: boolean | null = null
    if (entry.kind === 'skill') {
      found = visible.has(entry.value)
    } else if (entry.kind === 'mcp') {
      // 配了就算有（停用的导入后在「检查」里提醒）；说不准就不知道。
      const state = mcpState(deps.mcp?.() ?? null, entry.value)
      found = state === null ? null : state !== 'missing'
    } else if (entry.why !== 'relative' && isAbsoluteRoot(normalize(entry.value))) {
      found = await exists(normalize(entry.value))
    }
    external.push({ ...entry, found })
  }

  const current = opened.result.versions.find((version) => version.n === manifest.current)
  const triggers =
    current === undefined
      ? null
      : await previewTriggers(
          options.destination ?? suggested,
          current.document,
          manifest.assets.map((file) => file.path),
          exists,
          () => hostCatalog(deps),
          deps.repository,
        )

  const staged = await stagedOrigin(deps.dataDir, request.token)
  const origin: PackOrigin | undefined =
    staged ?? (manifest.source === undefined ? undefined : { ...manifest.source, from: 'manifest' })

  return {
    ok: true,
    result: {
      token: request.token,
      format: manifest.format,
      plugin: manifest.plugin,
      exportedAt: manifest.exportedAt,
      name,
      current: manifest.current,
      versions: opened.result.versions.map(({ document, ...version }) => ({
        ...version,
        nodeCount: document.nodes.length,
      })),
      exists: present,
      unsaved,
      suggested,
      assetsRoot: slash(assetsRoot(deps.dataDir)),
      assets: manifest.assets.map((file) => ({ path: file.path, bytes: file.bytes })),
      clashes,
      skillsRoot: slash(deps.skillsRoot),
      skills,
      memories,
      external,
      triggers,
      ...(origin === undefined ? {} : { origin }),
      ...(merge === undefined ? {} : { merge }),
    },
  }
}

/** 并进同名那张：它已有的版本（旧的在前），和全部导入 / 只要最新各自试排一次。排不了（读不到版本）就不给。 */
async function previewMerge(
  deps: PackDeps,
  target: string,
  versions: readonly ImportVersion[],
  current: number,
  listed: Outcome<VersionEntry[]>,
): Promise<PackMergePreview | undefined> {
  if (!listed.ok) return undefined
  const plans: Partial<PackMergePreview['plans']> = {}
  for (const pick of ['all', 'latest'] as const) {
    const planned = await deps.repository.planMerge(target, pickVersions(versions, current, pick))
    if (!planned.ok) return undefined
    plans[pick] = { placed: planned.result.placed, duplicates: planned.result.duplicates }
  }
  return {
    existing: [...listed.result]
      .sort((a, b) => a.n - b.n)
      .map((version) => ({ n: version.n, note: version.note })),
    plans: plans as PackMergePreview['plans'],
  }
}

/** 这台机器上能选的服务商、模型、预设、权限；没接上、取不到时是 `undefined`（这几样不查）。 */
async function hostCatalog(deps: PackDeps): Promise<HostAgentsResponse | undefined> {
  if (deps.catalog === undefined) return undefined
  try {
    return await deps.catalog()
  } catch {
    return undefined
  }
}
