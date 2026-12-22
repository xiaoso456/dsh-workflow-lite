/**
 * dsh-workflow-lite — 导入导出页面上的算账：默认选哪些版本、清单怎么分组、勾了之后多大、
 * 导入时每个 skill 默认怎么办、确认卡上的汇总。纯函数，不碰 RPC。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/pack
 */

import type {
  PackApplyRequest,
  PackImportPreview,
  PackMemoryAction,
  PackMemoryPreview,
  PackScanItem,
  PackScanResponse,
  PackSkillAction,
  PackSkillPreview,
  PackTriggerGap,
  PackTriggerPreview,
  PackVersionPick,
} from '../../shared/pack.ts'
import { defaultMemoryAction, importTriggerGaps } from '../../shared/pack.ts'
import { isMemoryPath } from '../../shared/pathVars.ts'
import type { SkillExisting, SkillPreviewResponse } from '../../shared/skillPack.ts'
import type { ResourceKind, VersionEntry } from '../../shared/types.ts'
import type { T } from '../i18n.ts'
import { importPlan } from './importPlan.ts'
import { permissionName, presetName } from './sessionChoice.ts'

/** 导入导出时站在哪个会话、哪个工作区（盘点 skill、装到哪）。 */
export interface PackScope {
  cwd?: string
  session?: string
}

/** 导出默认带哪些版本：和现在一样的那版；没有就最新的那版。 */
export function defaultVersions(list: readonly VersionEntry[]): number[] {
  const usable = list.filter((entry) => entry.invalid !== true)
  const current = usable.find((entry) => entry.current)
  if (current !== undefined) return [current.n]
  const latest = usable.reduce<VersionEntry | undefined>(
    (best, entry) => (best === undefined || entry.n > best.n ? entry : best),
    undefined,
  )
  return latest === undefined ? [] : [latest.n]
}

/** 清单分组（呈现顺序）。 */
export interface ExportGroups {
  /** 能打包的：可以勾。 */
  packable: PackScanItem[]
  /** 本来想打、打不了的：找不到、太大。 */
  blocked: PackScanItem[]
  /** 原样引用：内置 skill、相对路径、MCP 服务。 */
  kept: PackScanItem[]
  /** 已经在资料目录里的。 */
  assets: PackScanItem[]
  /** 产出（不用处理）。 */
  outputs: PackScanItem[]
}

export function exportGroups(scan: PackScanResponse): ExportGroups {
  const groups: ExportGroups = { packable: [], blocked: [], kept: [], assets: [], outputs: [] }
  for (const item of scan.items) {
    if (isPackable(item)) groups.packable.push(item)
    else if (item.state === 'missing' || item.state === 'tooLarge') groups.blocked.push(item)
    else if (item.state === 'builtin' || item.state === 'relative' || item.state === 'host')
      groups.kept.push(item)
    else if (item.state === 'assets') groups.assets.push(item)
    else if (item.state === 'output') groups.outputs.push(item)
  }
  return groups
}

/** 导出清单的分类：资源种类，外加记忆（记忆是文件夹，但单独一类）。 */
export type PackCategory = ResourceKind | 'memory'

/** 导出清单按这几类分类展示（呈现顺序）。 */
export const PACK_CATEGORIES: readonly PackCategory[] = ['skill', 'file', 'folder', 'memory', 'mcp']

/**
 * 这几个版本用到了哪几类外部资源：用到的逐项列出来，一项都没有的只报个名字。
 * 只用到产出、资料目录里的那一类两边都不算：没有要勾的，说「没用到」又不对。MCP 打不进包，没用到就不提。
 */
export function splitCategories(scan: PackScanResponse): {
  used: PackCategory[]
  unused: PackCategory[]
} {
  const used = PACK_CATEGORIES.filter((kind) => {
    const { packable, others } = categoryItems(scan, kind)
    return packable.length + others.length > 0
  })
  const present = new Set(scan.items.map(categoryOf))
  return {
    used,
    unused: PACK_CATEGORIES.filter((kind) => kind !== 'mcp' && !present.has(kind)),
  }
}

/** 这几个版本用到了 MCP 服务（配在 DSH 里，不随包带走）。 */
export function usesMcp(scan: PackScanResponse): boolean {
  return scan.items.some((item) => item.state === 'host')
}

/** 能打包的几类，每类一个总开关：关着的那类整个不打包。 */
export type PackSwitch = 'skill' | 'file' | 'folder' | 'memory'
export type PackSwitches = Readonly<Record<PackSwitch, boolean>>

export function isSwitchable(kind: PackCategory): kind is PackSwitch {
  return kind === 'skill' || kind === 'file' || kind === 'folder' || kind === 'memory'
}

/** 一项归哪一类：引用记忆库的是记忆，其余按资源种类。 */
export function categoryOf(item: PackScanItem): PackCategory {
  return item.memory !== undefined || isMemoryPath(item.value) ? 'memory' : item.kind
}

/** 能勾的一项：外部资源（`pack`）或记忆（`memory`）。 */
export function isPackable(item: PackScanItem): boolean {
  return item.state === 'pack' || item.state === 'memory'
}

/** 扫完之后缺省勾上的：能勾的全勾。 */
export function defaultPacked(scan: PackScanResponse): Set<string> {
  return new Set(scan.items.filter(isPackable).map((item) => item.key))
}

/** 不能勾的项按这个顺序排：打包不了的在前，原样保留的在后。 */
const OTHER_ORDER: readonly PackScanItem['state'][] = [
  'missing',
  'tooLarge',
  'builtin',
  'relative',
  'host',
]

/** 一类里的项：能勾的、其余的（只说明原因）。产出、资料目录里的不算外部资源，不列。 */
export function categoryItems(
  scan: PackScanResponse,
  kind: PackCategory,
): { packable: PackScanItem[]; others: PackScanItem[] } {
  const of = scan.items.filter((item) => categoryOf(item) === kind)
  return {
    packable: of.filter(isPackable),
    others: of
      .filter((item) => OTHER_ORDER.includes(item.state))
      .sort((a, b) => OTHER_ORDER.indexOf(a.state) - OTHER_ORDER.indexOf(b.state)),
  }
}

/** 真正要打包的：逐项勾上的，再去掉总开关关着的那几类（逐项的勾选留着，开关打开就回来）。 */
export function effectivePack(
  scan: PackScanResponse,
  picked: ReadonlySet<string>,
  switches: PackSwitches,
): Set<string> {
  return new Set(
    scan.items
      .filter((item) => {
        const kind = categoryOf(item)
        return picked.has(item.key) && isSwitchable(kind) && switches[kind]
      })
      .map((item) => item.key),
  )
}

/** 勾了这些之后包里一共多少字节（资料目录总是算进去）。 */
export function packedBytes(scan: PackScanResponse, picked: ReadonlySet<string>): number {
  let total = scan.assets?.bytes ?? 0
  for (const item of scan.items) {
    if (isPackable(item) && picked.has(item.key)) total += item.bytes ?? 0
  }
  return total
}

/** 没打包、留在图里的绝对路径（会带出本机的目录名）。 */
export function leftAbsolute(scan: PackScanResponse, picked: ReadonlySet<string>): number {
  return scan.items.filter(
    (item) =>
      item.kind !== 'skill' &&
      categoryOf(item) !== 'memory' &&
      (item.state === 'missing' ||
        item.state === 'tooLarge' ||
        (item.state === 'pack' && !picked.has(item.key))),
  ).length
}

/** 一个 skill 默认怎么办：新的装，其余保留本机的。 */
export function defaultSkillAction(skill: PackSkillPreview): PackSkillAction {
  return skill.state === 'new' ? 'install' : 'skip'
}

/** 这个 skill 能选哪些处理方式（按呈现顺序）。 */
export function skillChoices(skill: PackSkillPreview): PackSkillAction[] {
  if (skill.state === 'same') return ['skip']
  if (skill.state === 'new') return ['install', 'skip']
  return skill.overwritable ? ['skip', 'overwrite', 'rename'] : ['skip', 'rename']
}

/** 装到哪（不装就是 `null`）。 */
export function skillDestination(
  preview: Pick<PackImportPreview, 'skillsRoot'>,
  skill: PackSkillPreview,
  action: PackSkillAction,
): string | null {
  if (action === 'skip') return null
  if (action === 'rename') return `${preview.skillsRoot}/${skill.rename}`
  return skill.target
}

/** 导入的落脚点：用户选的方式和名字。 */
export interface ImportChoice {
  mode: 'new' | 'merge'
  name: string
  assets: 'package' | 'local'
  skills: Record<string, PackSkillAction>
  /** 本机已有同 id 的记忆：用本机的，还是另存一份。 */
  memories: Record<string, PackMemoryAction>
  /** 用户想打开的卡片；HTTP 地址是否可用随导入方式变化。 */
  enable: readonly string[]
  /** 记住来源（预览里有能记住的来源时才有用），缺省记住。 */
  remember: boolean
  /** 导入哪几版，缺省只要最新。 */
  versions: PackVersionPick
}

export function defaultImportChoice(preview: PackImportPreview): ImportChoice {
  return {
    mode: 'new',
    name: preview.exists ? preview.suggested : preview.name,
    assets: 'local',
    skills: Object.fromEntries(
      preview.skills.map((skill) => [skill.name, defaultSkillAction(skill)]),
    ),
    memories: {},
    enable: (preview.triggers?.cards ?? [])
      .filter((card) => card.enabled && card.gaps.every((gap) => gap.kind === 'hook'))
      .map((card) => card.node),
    remember: true,
    versions: 'latest',
  }
}

export function importTriggerRows(
  triggers: PackTriggerPreview,
  enable: readonly string[],
  replacing?: string,
) {
  const wanted = new Set(enable)
  return triggers.cards.map((card) => {
    const gaps = importTriggerGaps(card.gaps, replacing)
    return { card, gaps, checked: gaps.length === 0 && wanted.has(card.node) }
  })
}

/** 触发卡片这台机器上缺的东西，一样一句（导入预览里说为什么打不开）。 */
export function gapLines(t: T, gaps: readonly PackTriggerGap[]): string[] {
  return gaps.map((gap) => gapLine(t, gap))
}

function gapLine(t: T, gap: PackTriggerGap): string {
  switch (gap.kind) {
    case 'workspace':
      return t('pack.trg.gap.workspace')
    case 'session':
      return t('pack.trg.gap.session')
    case 'shell':
      return t('pack.trg.gap.shell').replace('{path}', gap.path)
    case 'provider':
      return t('pack.trg.gap.provider').replace('{name}', gap.provider)
    case 'model':
      return t('pack.trg.gap.model').replace('{name}', `${gap.provider} / ${gap.model}`)
    case 'preset':
      return t('pack.trg.gap.preset').replace('{name}', presetName(t, null, gap.preset))
    case 'permission':
      return t('pack.trg.gap.permission').replace('{name}', permissionName(t, null, gap.permission))
    case 'hook':
      return t('pack.trg.gap.hook').replace('{hook}', gap.hook).replace('{name}', gap.workflow)
    case 'after':
      return t(`pack.trg.gap.after.${gap.reason}`).replace('{name}', gap.workflow)
  }
}

/** 一条记忆怎么办：本机没有的就建；有的缺省用导入的（包里只有名称和描述时用本机的）。 */
export function memoryActionOf(
  choice: ImportChoice,
  memory: PackMemoryPreview,
): PackMemoryAction | 'create' {
  if (!memory.exists) return 'create'
  return choice.memories[memory.id] ?? defaultMemoryAction(memory)
}

/** 挑的处理方式；没挑的、或挑的不合这个 skill 的（比如覆盖不了），退回缺省。 */
export function skillAction(
  picks: Readonly<Record<string, PackSkillAction>>,
  skill: PackSkillPreview,
): PackSkillAction {
  const picked = picks[skill.name] ?? defaultSkillAction(skill)
  return skillChoices(skill).includes(picked) ? picked : defaultSkillAction(skill)
}

/** 每个 skill 最后怎么办（交给主机的那一份）。 */
export function skillPicks(
  skills: readonly PackSkillPreview[],
  picks: Readonly<Record<string, PackSkillAction>>,
): Record<string, PackSkillAction> {
  return Object.fromEntries(skills.map((skill) => [skill.name, skillAction(picks, skill)]))
}

/** 有没有要往 skill 目录里写的（要写就得先勾确认）。 */
export function writesSkills(
  skills: readonly PackSkillPreview[],
  picks: Readonly<Record<string, PackSkillAction>>,
): boolean {
  return skills.some((skill) => skillAction(picks, skill) !== 'skip')
}

/** 确认卡上的汇总。 */
export interface ImportSummary {
  versions: number
  assets: number
  /** 写进 ~/.agents/skills 的。 */
  skills: number
  /** 其中覆盖掉本机已有的。 */
  overwrite: number
}

export function importSummary(preview: PackImportPreview, choice: ImportChoice): ImportSummary {
  let skills = 0
  let overwrite = 0
  for (const skill of preview.skills) {
    const action = skillAction(choice.skills, skill)
    if (action === 'skip') continue
    skills += 1
    if (action === 'overwrite') overwrite += 1
  }
  const kept = choice.mode === 'merge' && choice.assets === 'local' ? preview.clashes.length : 0
  return {
    versions: importPlan(preview, choice, null).writes,
    assets: preview.assets.length - kept,
    skills,
    overwrite,
  }
}

/** 发给主机的请求。 */
export function applyRequest(
  preview: PackImportPreview,
  choice: ImportChoice,
  scope: PackScope,
): PackApplyRequest {
  return {
    token: preview.token,
    mode: choice.mode,
    name: choice.mode === 'merge' ? preview.name : choice.name.trim(),
    assets: choice.assets,
    versions: choice.versions,
    skills: skillPicks(preview.skills, choice.skills),
    memories: Object.fromEntries(
      preview.memories
        .filter((memory) => memory.exists)
        .map((memory) => [memory.id, choice.memories[memory.id] ?? defaultMemoryAction(memory)]),
    ),
    ...(preview.triggers === null
      ? {}
      : {
          enable: importTriggerRows(
            preview.triggers,
            choice.enable,
            choice.mode === 'merge' ? preview.name : undefined,
          )
            .filter((row) => row.checked)
            .map(({ card }) => card.node),
        }),
    ...(preview.origin !== undefined && choice.remember ? { remember: true } : {}),
    ...scope,
  }
}

/** 字节 → base64（大数组分段转，免得 `String.fromCharCode(...)` 爆栈）。 */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + step))
  }
  return btoa(binary)
}

export function fromBase64(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** 导出成 skill 时预填的描述：工作流名 + 步骤（按执行批次），步骤太多就只列前几个。 */
export function descriptionDraft(t: T, workflow: string, steps: readonly string[]): string {
  const shown = steps.length > DRAFT_STEPS ? [...steps.slice(0, DRAFT_STEPS), '…'] : steps
  return t('skillExport.descDraft')
    .replace('{name}', workflow)
    .replace('{n}', String(steps.length))
    .replace('{steps}', shown.join(' → '))
}

const DRAFT_STEPS = 6

/** 本机已有的同名 skill（没有就是 `undefined`）。 */
export function existingSkill(
  preview: Pick<SkillPreviewResponse, 'existing'>,
  name: string,
): SkillExisting | undefined {
  return name === '' ? undefined : preview.existing.find((item) => item.name === name)
}
