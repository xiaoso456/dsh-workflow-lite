/**
 * dsh-workflow-lite — `export_workflow` / `import_workflow` / `export_skill`：和工作流中心的导入导出是同一套
 * （盘点、打包、读包、落盘都在 `host/pack/`），只是包从磁盘上的文件来、到磁盘上的文件去，不经浏览器分块传。
 *
 * 界面上逐项勾的，这里取保守的缺省：打得进去的资料都打包，触发卡片的密钥和脚本数据不带；
 * 导入时包里的 skill 不装（要装逐个说）、触发卡片全部关着（要开逐个说）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/tool/packActions
 */

import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  PACK_MAX_BYTES,
  type PackApplyRequest,
  type PackImportPreview,
  type PackMemoryAction,
  type PackScanResponse,
  type PackSkillAction,
} from '../../shared/pack.ts'
import { exportPack, type PackDeps, scanPack } from '../pack/exporter.ts'
import { applyPack } from '../pack/importer.ts'
import { inspectPack } from '../pack/inspect.ts'
import { exportSkill, previewSkill } from '../pack/skillExporter.ts'
import { discard, IN_ZIP, newStage, OUT_ZIP, stageDir } from '../pack/staging.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { stamp } from './stamp.ts'

/** 盘点、读包时站在哪个工作区、哪个会话（相对路径、项目里的 skill 按它找）。 */
export interface PackScope {
  cwd?: string
  session?: string
}

function scopeOf(scope: PackScope): PackScope {
  return {
    ...(scope.cwd === undefined ? {} : { cwd: scope.cwd }),
    ...(scope.session === undefined ? {} : { session: scope.session }),
  }
}

/** 相对路径按会话的工作区算；没有工作区时只认绝对路径。 */
function resolvePath(path: string, cwd: string | undefined): string | null {
  if (isAbsolute(path)) return path
  return cwd === undefined ? null : resolve(cwd, path)
}

async function kindOf(path: string): Promise<'file' | 'dir' | 'missing'> {
  try {
    return (await stat(path)).isDirectory() ? 'dir' : 'file'
  } catch {
    return 'missing'
  }
}

/** zip 写到哪：给的是已有的目录就放在它里面；没给放在工作区里。已经有同名文件时要 `replace`。 */
async function destination(
  path: string | undefined,
  fileName: string,
  scope: PackScope,
  replace: boolean,
): Promise<Outcome<string>> {
  const given = path === undefined || path === '' ? undefined : resolvePath(path, scope.cwd)
  if (given === null) return fail('invalid_args', '拿不到会话的工作区：path 写绝对路径')
  const base = given ?? scope.cwd
  if (base === undefined) return fail('invalid_args', '拿不到会话的工作区：给 path（绝对路径）')
  const target =
    given === undefined || (await kindOf(given)) === 'dir' ? join(base, fileName) : given
  if (!replace && (await kindOf(target)) !== 'missing') {
    return fail('conflict', `${target} 已经有了：换个 path，或带 replace 覆盖`, { path: target })
  }
  return ok(target)
}

/** 暂存区里打好的 zip 拷到目标位置，用完删掉暂存。 */
async function deliver(deps: PackDeps, token: string, target: string): Promise<Outcome<null>> {
  const dir = stageDir(deps.dataDir, token)
  if (dir === null) return fail('io_error', '暂存编号不对')
  try {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(dir, OUT_ZIP), target)
    return ok(null)
  } catch (error) {
    return fail(
      'io_error',
      `写不了 ${target}：${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    await discard(deps.dataDir, token)
  }
}

/** 缺省导出哪一版：和磁盘上现在一样的那个。没有就让模型先存一版（导出只带存下的版本，不自动存）。 */
async function currentVersion(deps: PackDeps, workflow: string): Promise<Outcome<number>> {
  const listed = await deps.repository.listVersions(workflow)
  if (!listed.ok) return listed
  const current = listed.result.find((entry) => entry.current)
  if (current === undefined) {
    return fail(
      'blocked',
      `工作流 ${workflow} 现在的内容还没存成版本：先用 version 的 save 存一版，或用 versions / version 指定要带的版本`,
    )
  }
  return ok(current.n)
}

/** 打得进包的项：本机找得到的文件、文件夹、有目录的 skill，以及记忆的内容。 */
function packableKeys(scan: PackScanResponse): string[] {
  return scan.items
    .filter((item) => item.state === 'pack' || item.state === 'memory')
    .map((item) => item.key)
}

/** 没打进包、原样留在图里的引用（换台机器要自己备好）。 */
function leftOut(scan: PackScanResponse): Record<string, unknown>[] {
  return scan.items
    .filter((item) => item.state !== 'pack' && item.state !== 'memory' && item.state !== 'assets')
    .filter((item) => item.state !== 'output')
    .map((item) => ({ kind: item.kind, value: item.value, why: item.state }))
}

export interface ExportRequest extends PackScope {
  workflow: string
  versions?: number[]
  path?: string
  replace?: boolean
}

export async function exportWorkflowTo(
  deps: PackDeps,
  request: ExportRequest,
): Promise<Outcome<Record<string, unknown>>> {
  let versions = request.versions
  if (versions === undefined || versions.length === 0) {
    const current = await currentVersion(deps, request.workflow)
    if (!current.ok) return current
    versions = [current.result]
  }
  const scope = scopeOf(request)
  const scanned = await scanPack(deps, { name: request.workflow, versions, ...scope })
  if (!scanned.ok) return scanned
  const exported = await exportPack(deps, {
    name: request.workflow,
    versions,
    pack: packableKeys(scanned.result),
    ...scope,
  })
  if (!exported.ok) return exported
  const target = await destination(
    request.path,
    exported.result.fileName,
    scope,
    request.replace === true,
  )
  if (!target.ok) {
    await discard(deps.dataDir, exported.result.token)
    return target
  }
  const delivered = await deliver(deps, exported.result.token, target.result)
  if (!delivered.ok) return delivered
  const left = leftOut(scanned.result)
  const secrets = scanned.result.triggers.filter((card) => card.secrets !== undefined)
  return ok({
    path: target.result,
    bytes: exported.result.bytes,
    versions,
    packed: scanned.result.items
      .filter((item) => item.state === 'pack' || item.state === 'memory')
      .map((item) => ({
        kind: item.kind,
        value: item.value,
        ...(item.as === undefined ? {} : { as: item.as }),
      })),
    ...(left.length === 0 ? {} : { notPacked: left }),
    ...(scanned.result.roots.length === 0 ? {} : { absoluteRoots: scanned.result.roots }),
    ...(secrets.length === 0 ? {} : { secretsLeftOut: secrets.map((card) => card.node) }),
  })
}

/** 把磁盘上的包放进暂存区（和浏览器传上来的一样），回暂存编号。 */
async function stagePackage(
  deps: PackDeps,
  path: string | undefined,
  scope: PackScope,
): Promise<Outcome<string>> {
  if (path === undefined || path === '')
    return fail('invalid_args', 'import_workflow 要给 path（包文件）')
  const file = resolvePath(path, scope.cwd)
  if (file === null) return fail('invalid_args', '拿不到会话的工作区：path 写绝对路径')
  let size: number
  try {
    const info = await stat(file)
    if (!info.isFile()) return fail('invalid_args', `${file} 不是文件`)
    size = info.size
  } catch {
    return fail('not_found', `找不到 ${file}`)
  }
  if (size > PACK_MAX_BYTES) {
    return fail('invalid_args', `包太大了（上限 ${Math.round(PACK_MAX_BYTES / 1024 / 1024)} MB）`)
  }
  const stage = await newStage(deps.dataDir)
  await writeFile(join(stage.dir, IN_ZIP), await readFile(file))
  return ok(stage.token)
}

/** 预览给模型看的样子：拿它问用户、决定怎么导入。 */
function previewOf(preview: PackImportPreview): Record<string, unknown> {
  return {
    name: preview.name,
    exportedAt: preview.exportedAt,
    plugin: preview.plugin,
    versions: preview.versions.map((version) => ({
      version: version.n,
      at: stamp(version.createdAt),
      note: version.note,
      nodes: version.nodeCount,
      ...(version.n === preview.current ? { current: true } : {}),
    })),
    exists: preview.exists,
    ...(preview.exists ? { suggested: preview.suggested, unsaved: preview.unsaved } : {}),
    assets: preview.assets.length,
    ...(preview.clashes.length === 0 ? {} : { clashes: preview.clashes }),
    skills: preview.skills.map((skill) => ({
      name: skill.name,
      state: skill.state,
      target: skill.target,
      ...(skill.existing === undefined ? {} : { existing: skill.existing }),
      overwritable: skill.overwritable,
      rename: skill.rename,
    })),
    memories: preview.memories.map((memory) => ({
      id: memory.id,
      name: memory.name,
      type: memory.type,
      files: memory.files,
      exists: memory.exists,
      ...(memory.exists ? { rename: memory.rename } : {}),
    })),
    external: preview.external,
    ...(preview.triggers === null
      ? {}
      : {
          triggers: preview.triggers.cards.map((card) => ({
            node: card.node,
            label: card.label,
            kind: card.kind,
            enabledWhenExported: card.enabled,
            ...(card.gaps.length === 0 ? {} : { gaps: card.gaps }),
          })),
        }),
  }
}

export interface ImportRequest extends PackScope {
  path?: string
  /** 不给 = 只看包里有什么（不落盘）。 */
  apply?: boolean
  as?: string
  name?: string
  skills?: { name: string; action: string }[]
  memories?: { id: string; action: string }[]
  enable?: string[]
  assets?: string
}

const SKILL_ACTIONS: readonly PackSkillAction[] = ['install', 'skip', 'overwrite', 'rename']
const MEMORY_ACTIONS: readonly PackMemoryAction[] = ['use', 'copy']

/** 怎么导入：新建还是并入、叫什么。同名的已经在了又没说怎么办时，回一句让模型去问用户。 */
function placement(
  request: ImportRequest,
  preview: PackImportPreview,
): Outcome<{ mode: 'new' | 'merge'; name: string }> {
  const as = request.as ?? (preview.exists ? undefined : 'new')
  if (as === undefined) {
    return fail(
      'conflict',
      `本机已经有工作流 ${preview.name}：用 as=merge 并入它（多出的版本接着编号），或 as=new 另存为新名字（如 ${preview.suggested}）`,
    )
  }
  if (as !== 'new' && as !== 'merge') return fail('invalid_args', 'as 要是 new / merge')
  if (as === 'merge') return ok({ mode: 'merge', name: preview.name })
  const name = request.name ?? preview.name
  if (preview.exists && name.toLowerCase() === preview.name.toLowerCase()) {
    return fail('conflict', `名字 ${name} 已经被占了：给 name（如 ${preview.suggested}）`)
  }
  return ok({ mode: 'new', name })
}

function choicesOf(
  request: ImportRequest,
  preview: PackImportPreview,
): Outcome<Pick<PackApplyRequest, 'skills' | 'memories' | 'assets'>> {
  // 包里的 skill 缺省不装：装 skill 等于让以后的会话照它做事，要用户点过头。
  const skills: Record<string, PackSkillAction> = {}
  for (const skill of preview.skills) skills[skill.name] = 'skip'
  for (const entry of request.skills ?? []) {
    const action = SKILL_ACTIONS.find((candidate) => candidate === entry.action)
    if (action === undefined) {
      return fail(
        'invalid_args',
        `skills 里 ${entry.name} 的 action 要是 ${SKILL_ACTIONS.join(' / ')} 之一`,
      )
    }
    skills[entry.name] = action
  }
  const memories: Record<string, PackMemoryAction> = {}
  for (const entry of request.memories ?? []) {
    const action = MEMORY_ACTIONS.find((candidate) => candidate === entry.action)
    if (action === undefined) {
      return fail('invalid_args', `memories 里 ${entry.id} 的 action 要是 use / copy`)
    }
    memories[entry.id] = action
  }
  if (request.assets !== undefined && request.assets !== 'package' && request.assets !== 'local') {
    return fail('invalid_args', 'assets 要是 package / local')
  }
  return ok({
    skills,
    memories,
    ...(request.assets === undefined ? {} : { assets: request.assets }),
  })
}

export async function importWorkflowFrom(
  deps: PackDeps,
  request: ImportRequest,
): Promise<Outcome<Record<string, unknown>>> {
  const scope = scopeOf(request)
  const staged = await stagePackage(deps, request.path, scope)
  if (!staged.ok) return staged
  const token = staged.result
  try {
    const inspected = await inspectPack(deps, { token, ...scope })
    if (!inspected.ok) return inspected
    const preview = inspected.result
    if (request.apply !== true) return ok({ preview: previewOf(preview) })
    const placed = placement(request, preview)
    if (!placed.ok) return placed
    const choices = choicesOf(request, preview)
    if (!choices.ok) return choices
    const applied = await applyPack(deps, {
      token,
      ...placed.result,
      ...choices.result,
      // 触发卡片缺省全关：导入的脚本先看过、试过再开。
      enable: request.enable ?? [],
      ...scope,
    })
    if (!applied.ok) return applied
    return ok({ imported: applied.result })
  } finally {
    await discard(deps.dataDir, token)
  }
}

export interface SkillRequest extends PackScope {
  workflow: string
  version?: number
  name?: string
  description?: string
  whenToUse?: string
  install?: boolean
  path?: string
  replace?: boolean
}

export async function exportSkillTo(
  deps: PackDeps,
  request: SkillRequest,
): Promise<Outcome<Record<string, unknown>>> {
  if (request.name === undefined || request.description === undefined) {
    return fail('invalid_args', 'export_skill 要给 skill.name 和 skill.description')
  }
  let version = request.version
  if (version === undefined) {
    const current = await currentVersion(deps, request.workflow)
    if (!current.ok) return current
    version = current.result
  }
  const scope = scopeOf(request)
  const scanned = await scanPack(deps, { name: request.workflow, versions: [version], ...scope })
  if (!scanned.ok) return scanned
  const build = { name: request.workflow, version, pack: packableKeys(scanned.result), ...scope }
  // 先看一遍：要提醒用户的事（不在包里、要本机装好的 skill，绝对路径……）随结果一起给。
  const previewed = await previewSkill(deps, build)
  if (!previewed.ok) return previewed
  if (previewed.result.browse !== undefined) await discard(deps.dataDir, previewed.result.browse)
  const meta = {
    name: request.name,
    description: request.description,
    ...(request.whenToUse === undefined || request.whenToUse === ''
      ? {}
      : { whenToUse: request.whenToUse }),
  }
  const install = request.install === true
  const exported = await exportSkill(deps, {
    ...build,
    meta,
    target: install ? 'install' : 'zip',
    ...(request.replace === true ? { replace: true } : {}),
  })
  if (!exported.ok) return exported
  const notes = {
    version,
    ...(previewed.result.needs.length === 0 ? {} : { needsSkills: previewed.result.needs }),
    ...(previewed.result.absolute.length === 0 ? {} : { absolutePaths: previewed.result.absolute }),
    ...(previewed.result.roots.length === 0 ? {} : { absoluteRoots: previewed.result.roots }),
    ...(previewed.result.writtenAssets.length === 0
      ? {}
      : { writtenAssets: previewed.result.writtenAssets }),
    ...(previewed.result.runState ? { runStateDropped: true } : {}),
  }
  if (install)
    return ok({ installed: exported.result.path, bytes: exported.result.bytes, ...notes })
  const { token, fileName } = exported.result
  if (token === undefined || fileName === undefined) return fail('io_error', '导出的包不见了')
  const target = await destination(request.path, fileName, scope, request.replace === true)
  if (!target.ok) {
    await discard(deps.dataDir, token)
    return target
  }
  const delivered = await deliver(deps, token, target.result)
  if (!delivered.ok) return delivered
  return ok({ path: target.result, bytes: exported.result.bytes, ...notes })
}
