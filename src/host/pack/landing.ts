/**
 * dsh-workflow-lite — 包落到本机：排落地方案（{@link planLanding}：skill、记忆怎么落，图里跟着改什么），
 * 再照方案写盘（{@link land}）。导入（`importer.ts`）和从来源更新（`remote/update.ts`）共用。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/landing
 */

import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { idKey, isResource, isTrigger } from '../../shared/model.ts'
import {
  defaultMemoryAction,
  importTriggerGaps,
  PACK_PATHS,
  type PackImportPreview,
  type PackMemoryAction,
  type PackSkillAction,
  type PackSkillPreview,
} from '../../shared/pack.ts'
import { renameMemoryRefs } from '../../shared/presets.ts'
import type { WorkflowDocument } from '../../shared/types.ts'
import { renameDir } from '../store/atomic.ts'
import { writeMemoryMeta } from '../store/memories.ts'
import { assetsDir, memoryFolder, memoryMetaFile, pathKind } from '../store/paths.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import type { ImportResult } from '../store/repoVersions.ts'
import type { ImportVersion } from '../store/versionPlan.ts'
import type { PackDeps } from './exporter.ts'
import type { OpenedPack } from './open.ts'
import { slash } from './tree.ts'
import { hookGaps, mapAfterWorkflows, occupiedHttpHooks } from './triggerPack.ts'

// ─────────────────────────────────────────────────────────────
// skill 文件
// ─────────────────────────────────────────────────────────────

/**
 * 换名安装时改 SKILL.md 头部的 `name:`。没有头部元数据就原样返回（DSH 按目录名认）。
 */
export function renameSkillDoc(text: string, name: string): string {
  const match = /^(﻿?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/u.exec(text)
  if (match === null) return text
  const [whole, open, body, close] = match as unknown as [string, string, string, string]
  const eol = open.endsWith('\r\n') ? '\r\n' : '\n'
  const line = /^name:[^\r\n]*$/mu
  const nextBody = line.test(body)
    ? body.replace(line, `name: ${name}`)
    : `name: ${name}${eol}${body}`
  return `${open}${nextBody}${close}${text.slice(whole.length)}`
}

/** 包里那几个版本的图：换名安装的 skill 跟着改引用。 */
export function rewriteSkills(
  document: WorkflowDocument,
  renames: ReadonlyMap<string, string>,
): WorkflowDocument {
  if (renames.size === 0) return document
  let changed = false
  const nodes = document.nodes.map((node) => {
    if (!isResource(node)) return node
    if (!node.data.items.some((item) => item.kind === 'skill' && renames.has(item.value.trim()))) {
      return node
    }
    changed = true
    const items = node.data.items.map((item) => {
      const to = item.kind === 'skill' ? renames.get(item.value.trim()) : undefined
      return to === undefined ? item : { ...item, value: to }
    })
    return { ...node, data: { ...node.data, items } }
  })
  return changed ? { ...document, nodes } : document
}

async function writeTree(
  dir: string,
  files: readonly { path: string; data: Uint8Array }[],
): Promise<void> {
  for (const file of files) {
    const full = join(dir, ...file.path.split('/'))
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, file.data)
  }
}

/** 一个 skill 落到 `target`：先写进旁边的临时目录，再换上去（覆盖时旧的先挪开、换好再删）。 */
export async function installSkill(
  root: string,
  target: string,
  files: readonly { path: string; data: Uint8Array }[],
  replace: boolean,
): Promise<void> {
  await mkdir(root, { recursive: true })
  const temp = join(root, `.tmp-${randomBytes(6).toString('hex')}`)
  await writeTree(temp, files)
  try {
    if (replace) {
      const old = join(root, `.old-${randomBytes(6).toString('hex')}`)
      await renameDir(target, old)
      try {
        await renameDir(temp, target)
      } catch (error) {
        await renameDir(old, target).catch(() => undefined)
        throw error
      }
      await rm(old, { recursive: true, force: true })
    } else {
      await renameDir(temp, target)
    }
  } catch (error) {
    await rm(temp, { recursive: true, force: true })
    throw error
  }
}

// ─────────────────────────────────────────────────────────────
// 落地方案
// ─────────────────────────────────────────────────────────────

/** 包里的 skill、记忆各自怎么落到本机，和图里跟着要改的名字。 */
export interface LandingPlan {
  skills: { skill: PackSkillPreview; action: PackSkillAction; as: string }[]
  /** `create` = 本机没有、照包里的建。 */
  memories: { id: string; as: string; action: PackMemoryAction | 'create' }[]
  /** 图里跟着改：换名装的 skill、另存的记忆、接续触发指向的工作流（换成本机的 id）。 */
  rewrite(document: WorkflowDocument): WorkflowDocument
}

/** 用户对 skill、记忆的选择；没给的照缺省（新 skill 装、其余跳过；记忆照 {@link defaultMemoryAction}）。 */
export interface LandingChoice {
  skills?: Record<string, PackSkillAction> | undefined
  memories?: Record<string, PackMemoryAction> | undefined
}

/** 照预览和用户的选择排好 skill、记忆怎么落；选得不合预览（覆盖不了的、本机没有却要换名的）就报错。 */
export function planLanding(
  deps: PackDeps,
  preview: PackImportPreview,
  choice: LandingChoice,
): Outcome<LandingPlan> {
  const skills: LandingPlan['skills'] = []
  for (const skill of preview.skills) {
    const asked = choice.skills?.[skill.name]
    const action: PackSkillAction =
      skill.state === 'same' ? 'skip' : (asked ?? (skill.state === 'new' ? 'install' : 'skip'))
    if (action === 'install' && skill.state !== 'new') {
      return fail('conflict', `skill ${skill.name} 本机已经有了：选保留、覆盖或换名安装`)
    }
    if (action === 'overwrite' && !skill.overwritable) {
      return fail('invalid_args', `skill ${skill.name} 不在 ${preview.skillsRoot} 里，不能覆盖`)
    }
    if (action === 'rename' && skill.state === 'new') {
      return fail('invalid_args', `skill ${skill.name} 本机没有，不用换名`)
    }
    skills.push({ skill, action, as: action === 'rename' ? skill.rename : skill.name })
  }
  // 已有的记忆缺省用导入的（只带了名称和描述时用本机的）；用导入的换新 id 存下、图里跟着改。
  const memories: LandingPlan['memories'] = []
  for (const memory of preview.memories) {
    if (!memory.exists) {
      memories.push({ id: memory.id, as: memory.id, action: 'create' })
      continue
    }
    const action = choice.memories?.[memory.id] ?? defaultMemoryAction(memory)
    memories.push({ id: memory.id, as: action === 'copy' ? memory.rename : memory.id, action })
  }
  const skillRenames = new Map(
    skills
      .filter((entry) => entry.action === 'rename')
      .map((entry) => [entry.skill.name, entry.as]),
  )
  const memoryRenames = new Map(
    memories.filter((entry) => entry.action === 'copy').map((entry) => [idKey(entry.id), entry.as]),
  )
  return ok({
    skills,
    memories,
    rewrite: (document) =>
      mapAfterWorkflows(
        renameMemoryRefs(rewriteSkills(document, skillRenames), memoryRenames),
        (name) => deps.repository.workflowByName(name)?.id,
      ),
  })
}

// ─────────────────────────────────────────────────────────────
// 落盘
// ─────────────────────────────────────────────────────────────

export interface LandRequest {
  mode: 'new' | 'merge'
  name: string
  /** 按编号从小到大，图已经照落地方案改好。 */
  versions: ImportVersion[]
  /** 落地后工作流的内容；`null` = 留着现在的内容（只并入版本）。 */
  current: WorkflowDocument | null
  /** 并入时资料文件撞了用哪边；缺省保留本机的。 */
  assets?: 'package' | 'local' | undefined
}

export interface Landed extends ImportResult {
  /** 写进资料目录的文件数。 */
  assets: number
}

/**
 * 把包落到本机：检查都过了才动手 → 资料目录 → skill → 记忆 → 版本 → 工作流文件。工作流文件最后写，
 * 中途失败不会留下一张半成品工作流。**不自动存**本机现在的内容。
 */
export async function land(
  deps: PackDeps,
  opened: OpenedPack,
  preview: PackImportPreview,
  plan: LandingPlan,
  request: LandRequest,
): Promise<Outcome<Landed>> {
  const { manifest, entries } = opened
  const merge = request.mode === 'merge'
  const replacing = merge ? preview.name : undefined
  let assetsWritten = 0
  const outcome = await deps.repository.importWorkflow({
    mode: request.mode,
    name: request.name,
    versions: request.versions,
    current: request.current,
    prepare: async (name) => {
      try {
        // 仓储写锁内复核，避免两个导入都看见地址空着、再先后开启。
        const enabled = (request.current?.nodes ?? [])
          .filter(isTrigger)
          .filter((node) => node.data.enabled)
        const hooks = await occupiedHttpHooks(deps.repository, enabled)
        for (const { data } of enabled) {
          const gap = importTriggerGaps(hookGaps(data, hooks), replacing)[0]
          if (gap?.kind === 'hook') {
            return fail(
              'conflict',
              `HTTP 地址「${gap.hook}」已被「${gap.workflow}」占用，请重新打开导入预览`,
            )
          }
        }

        // 资料目录。
        const dir = assetsDir(deps.dataDir, name)
        if (!merge) await rm(dir, { recursive: true, force: true })
        const keepLocal = request.assets !== 'package'
        const clashes = new Set(merge ? preview.clashes : [])
        const files = manifest.assets
          .filter((file) => !(keepLocal && clashes.has(file.path)))
          .map((file) => ({
            path: file.path,
            data: entries.get(PACK_PATHS.asset(file.path)) as Uint8Array,
          }))
        await writeTree(dir, files)
        assetsWritten = files.length

        // skill。
        for (const entry of plan.skills) {
          if (entry.action === 'skip') continue
          const skill = manifest.skills.find((candidate) => candidate.name === entry.skill.name)
          if (skill === undefined) continue
          const files = skill.files.map((file) => {
            const data = entries.get(PACK_PATHS.skill(skill.name, file.path)) as Uint8Array
            if (entry.action !== 'rename' || file.path.toLowerCase() !== 'skill.md') {
              return { path: file.path, data }
            }
            const text = renameSkillDoc(new TextDecoder().decode(data), entry.as)
            return { path: file.path, data: new TextEncoder().encode(text) }
          })
          const target = join(deps.skillsRoot, entry.as)
          const replace = entry.action === 'overwrite'
          if (!replace && (await pathKind(target)) !== 'missing') {
            return fail('conflict', `${slash(target)} 已经在了`)
          }
          await installSkill(deps.skillsRoot, target, files, replace)
        }

        // 记忆：要建的那几条先查一遍没被占（预览之后可能有人建了同名的），再写元数据和内容。
        for (const entry of plan.memories) {
          if (entry.action === 'use') continue
          if (
            (await pathKind(memoryMetaFile(deps.dataDir, entry.as))) !== 'missing' ||
            (await pathKind(memoryFolder(deps.dataDir, entry.as))) !== 'missing'
          ) {
            return fail('conflict', `记忆 ${entry.as} 已经在了，重新导入一次`)
          }
        }
        for (const entry of plan.memories) {
          if (entry.action === 'use') continue
          const memory = manifest.memories.find((candidate) => candidate.id === entry.id)
          if (memory === undefined) continue
          await writeMemoryMeta(deps.dataDir, {
            id: entry.as,
            type: memory.type,
            name: memory.name,
            description: memory.description,
            createdAt: deps.now?.() ?? Date.now(),
          })
          await writeTree(
            memoryFolder(deps.dataDir, entry.as),
            memory.files.map((file) => ({
              path: file.path,
              data: entries.get(PACK_PATHS.memory(memory.id, file.path)) as Uint8Array,
            })),
          )
        }
      } catch (error) {
        return fail(
          'io_error',
          `写文件失败：${error instanceof Error ? error.message : String(error)}`,
        )
      }
      return ok(undefined)
    },
  })
  if (!outcome.ok) return outcome
  return ok({ ...outcome.result, assets: assetsWritten })
}
