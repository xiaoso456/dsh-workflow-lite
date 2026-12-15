/**
 * dsh-workflow-lite — 工作流包（导入导出）的格式与线格式。
 *
 * 一个包 = 一个 zip（`<图名>.wflite.zip`），里面一层同名目录：
 *
 * ```
 * <图名>/
 * ├─ manifest.json        包格式版本、导出时的插件版本、清单（见 {@link PackManifest}）
 * ├─ versions/<n>.json    选中的版本，和 `versions/<图名>/<n>.json` 同一个格式
 * ├─ assets/…             工作流资料目录（图里写成 `{workflow}/…` 的文件），导入时解压到 `<dataDir>/assets/<图名>/`；
 * │                       触发脚本 `assets/triggers/` 只在留下的卡片里有要跑命令的时带上，各卡片的密钥、脚本数据勾了才带
 * ├─ skills/<名>/…        打进来的 skill 整个目录，导入时装到 `~/.agents/skills/<名>/`
 * └─ memories/<id>/…      引用的记忆里勾了带内容的那几条（元数据都在清单里），导入时放进记忆库
 * ```
 *
 * 只导出**存成了版本的**内容：版本有编号、有说明，导入之后照样认得出是哪一版。
 * 包里各版本的触发卡片一律是关着的；没勾的卡片从各版本里去掉。
 * 清单不记打包文件原来的绝对路径（会带出本机用户名和目录结构）。
 *
 * 纯类型与纯函数，不碰磁盘、不 import DSH 包。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/pack
 */

import { checkName } from './naming.ts'
import type { ChoiceKeep, ChoiceSpot } from './sessionChoice.ts'
import { normalizeTagColors, normalizeTags, type TagColor } from './tags.ts'
import type { AfterDependencyProblem } from './trigger.ts'
import { MEMORY_TYPES, type MemoryType, type ResourceKind, type TriggerSource } from './types.ts'

/** 包格式的版本号（和插件版本分开算）。读到比它新的直接拒绝，叫用户先升级插件。 */
export const PACK_FORMAT = 1

export const PACK_KIND = 'dsh-workflow-lite.workflow'

/** 包文件的后缀。 */
export const PACK_SUFFIX = '.wflite.zip'

/** 一个包里所有文件解压后的总大小上限。 */
export const PACK_MAX_BYTES = 200 * 1024 * 1024

/** 一个包里最多几个文件。 */
export const PACK_MAX_FILES = 5000

/** 前后端之间一块传多少（base64 之前）：不赌宿主对单条消息的上限。 */
export const PACK_CHUNK_BYTES = 2 * 1024 * 1024

/** 打包文件夹时跳过的目录名（再加上符号链接）。 */
export const PACK_SKIP_DIRS: readonly string[] = ['.git', 'node_modules']

/** 包里的一个文件：相对它那一块（`assets/`、`skills/<名>/`）的路径。 */
export interface PackFile {
  path: string
  bytes: number
  sha256: string
}

export interface PackVersionMeta {
  n: number
  createdAt: number
  note: string
  nodeCount: number
}

/** 图里引用的一条记忆：元数据总是带上；内容（`files`）勾了才有，没勾是空的。 */
export interface PackMemory {
  id: string
  type: MemoryType
  name: string
  description: string
  files: PackFile[]
}

export interface PackSkill {
  name: string
  /** 导出时它在哪一层（DSH 的 `source`：user / project / …）。 */
  source: string
  files: PackFile[]
}

/**
 * 没打进包、原样留在图里的引用：
 * - `not-packed` 用户没勾；`missing` 导出时本机就找不到；`builtin` 内置或插件注册的 skill（没有目录）；
 * - `relative` 相对工作区的路径（换台机器照样按工作区找）；`root` 绝对路径的产出根目录。
 */
export type PackExternalWhy =
  | 'not-packed'
  | 'missing'
  | 'builtin'
  | 'relative'
  | 'root'
  /** 配在 DSH 里的服务（MCP）：本来就打不进包。 */
  | 'host'

export interface PackExternal {
  kind: 'file' | 'folder' | 'skill' | 'mcp' | 'root'
  value: string
  why: PackExternalWhy
}

export interface PackManifest {
  format: number
  kind: typeof PACK_KIND
  /** 导出时的插件版本。 */
  plugin: string
  /** ISO 时间。 */
  exportedAt: string
  workflow: { name: string }
  /** 导入后工作流的内容取哪个版本（导出时和磁盘一样的那个，没有就是最新的那个）。 */
  current: number
  /** 按编号从小到大。 */
  versions: PackVersionMeta[]
  assets: PackFile[]
  skills: PackSkill[]
  /** 早先的包没有（当成空的）。 */
  memories: PackMemory[]
  external: PackExternal[]
  /** 导出时本机给它打的标签，导入时打回去。早先的包没有（当成空的）。 */
  tags: string[]
  /** 这些标签里挑过颜色的（本机没挑过的才用）。早先的包没有（当成空的）。 */
  tagColors: Record<string, TagColor>
  /**
   * 发布地址（导出时填了才有）：包被转发到别处后，导入的人照样知道去哪检查更新。
   * `url` 是源清单或包的地址，`entry` 是清单里这条的 id（作者那边工作流的身份）。
   */
  source?: PackSource
}

/** 包里写的发布地址。 */
export interface PackSource {
  url: string
  entry?: string
}

/** 读清单里的发布地址：只认 http(s) 地址，坏了当没有。 */
function readSource(raw: unknown): PackSource | undefined {
  if (!isRecord(raw) || typeof raw.url !== 'string') return undefined
  try {
    const url = new URL(raw.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  } catch {
    return undefined
  }
  const entry = raw.entry
  return {
    url: raw.url,
    ...(typeof entry === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(entry)
      ? { entry }
      : {}),
  }
}

// ─────────────────────────────────────────────────────────────
// 清单的读入
// ─────────────────────────────────────────────────────────────

export type ManifestRead =
  | { ok: true; manifest: PackManifest }
  | { ok: false; message: string; newer?: number }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readFiles(value: unknown): PackFile[] | null {
  if (!Array.isArray(value)) return null
  const files: PackFile[] = []
  for (const raw of value) {
    if (!isRecord(raw)) return null
    const { path, bytes, sha256 } = raw
    if (typeof path !== 'string' || typeof bytes !== 'number' || typeof sha256 !== 'string') {
      return null
    }
    if (!isSafeRelative(path)) return null
    files.push({ path, bytes, sha256 })
  }
  return files
}

const EXTERNAL_KINDS = new Set(['file', 'folder', 'skill', 'mcp', 'root'])
const EXTERNAL_WHY = new Set(['not-packed', 'missing', 'builtin', 'relative', 'root', 'host'])

/** 读 `manifest.json`：格式不对就说哪里不对；包格式比本插件新就带上 `newer`。 */
export function readManifest(raw: unknown): ManifestRead {
  const bad = (what: string): ManifestRead => ({ ok: false, message: `清单不对：${what}` })
  if (!isRecord(raw)) return bad('不是一个对象')
  if (raw.kind !== PACK_KIND) return { ok: false, message: '这不是 workflow-lite 的工作流包' }
  const format = raw.format
  if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) {
    return bad('format')
  }
  if (format > PACK_FORMAT) {
    return {
      ok: false,
      message: `包格式 v${format} 比本插件认得的 v${PACK_FORMAT} 新，请先升级插件`,
      newer: format,
    }
  }
  const workflow = raw.workflow
  if (!isRecord(workflow) || typeof workflow.name !== 'string' || workflow.name === '') {
    return bad('workflow.name')
  }
  if (!Array.isArray(raw.versions)) return bad('versions')
  const versions: PackVersionMeta[] = []
  for (const entry of raw.versions) {
    if (!isRecord(entry)) return bad('versions')
    const { n, createdAt, note, nodeCount } = entry
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return bad('versions[].n')
    versions.push({
      n,
      createdAt: typeof createdAt === 'number' ? createdAt : 0,
      note: typeof note === 'string' ? note : '',
      nodeCount: typeof nodeCount === 'number' ? nodeCount : 0,
    })
  }
  if (versions.length === 0) return bad('一个版本都没有')
  versions.sort((a, b) => a.n - b.n)
  const current = raw.current
  if (typeof current !== 'number' || !versions.some((version) => version.n === current)) {
    return bad('current')
  }
  const assets = readFiles(raw.assets ?? [])
  if (assets === null) return bad('assets')
  if (!Array.isArray(raw.skills ?? [])) return bad('skills')
  const skills: PackSkill[] = []
  for (const entry of (raw.skills ?? []) as unknown[]) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !isSkillName(entry.name)) {
      return bad('skills[].name')
    }
    const files = readFiles(entry.files)
    if (files === null) return bad(`skills[${entry.name}].files`)
    skills.push({
      name: entry.name,
      source: typeof entry.source === 'string' ? entry.source : '',
      files,
    })
  }
  if (!Array.isArray(raw.memories ?? [])) return bad('memories')
  const memories: PackMemory[] = []
  for (const entry of (raw.memories ?? []) as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || checkName(entry.id) !== null) {
      return bad('memories[].id')
    }
    const type = MEMORY_TYPES.find((candidate) => candidate === entry.type)
    if (type === undefined) return bad(`memories[${entry.id}].type`)
    const files = readFiles(entry.files ?? [])
    if (files === null) return bad(`memories[${entry.id}].files`)
    memories.push({
      id: entry.id,
      type,
      name: typeof entry.name === 'string' ? entry.name : '',
      description: typeof entry.description === 'string' ? entry.description : '',
      files,
    })
  }
  const external: PackExternal[] = []
  for (const entry of Array.isArray(raw.external) ? raw.external : []) {
    if (!isRecord(entry)) continue
    const { kind, value, why } = entry
    if (typeof kind !== 'string' || !EXTERNAL_KINDS.has(kind)) continue
    if (typeof why !== 'string' || !EXTERNAL_WHY.has(why) || typeof value !== 'string') continue
    external.push({
      kind: kind as PackExternal['kind'],
      value,
      why: why as PackExternalWhy,
    })
  }
  return {
    ok: true,
    manifest: {
      format,
      kind: PACK_KIND,
      plugin: typeof raw.plugin === 'string' ? raw.plugin : '',
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
      workflow: { name: workflow.name },
      current,
      versions,
      assets,
      skills,
      memories,
      external,
      tags: normalizeTags(raw.tags),
      tagColors: normalizeTagColors(raw.tagColors),
      ...sourceField(readSource(raw.source)),
    },
  }
}

function sourceField(source: PackSource | undefined): { source?: PackSource } {
  return source === undefined ? {} : { source }
}

/**
 * 包里的相对路径能不能信：不能是绝对路径、不能有盘符、不能有 `..` / `.` 段、不能有反斜杠与控制字符。
 * 解压时每个条目都过这一道（防 zip-slip）。
 */
export function isSafeRelative(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\')) return false
  if (/^[A-Za-z]:/u.test(path)) return false
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 本条正则的用途正是识别控制字符
  if (/[\u0000-\u001f\u007f]/u.test(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** skill 名能不能直接当目录名：字母数字开头，只含字母数字、`-`、`_`、`.`，不超过 64 个字。 */
export function isSkillName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(name) && !name.endsWith('.')
}

/**
 * 撞名时换一个：`name` → `name-2`、`name-3`…；文件名带扩展名时加在扩展名前面（`a.md` → `a-2.md`）。
 * @param taken - 判断一个名字有没有被占（大小写不敏感由调用方决定）。
 */
export function freeName(name: string, taken: (candidate: string) => boolean, ext = false): string {
  if (!taken(name)) return name
  const dot = ext ? name.lastIndexOf('.') : -1
  const stem = dot > 0 ? name.slice(0, dot) : name
  const tail = dot > 0 ? name.slice(dot) : ''
  for (let index = 2; index < 10000; index += 1) {
    const candidate = `${stem}-${index}${tail}`
    if (!taken(candidate)) return candidate
  }
  return `${stem}-${Date.now()}${tail}`
}

/** 包里的 zip 路径（都在顶层同名目录下）。 */
export const PACK_PATHS = {
  manifest: 'manifest.json',
  version: (n: number) => `versions/${n}.json`,
  asset: (path: string) => `assets/${path}`,
  skill: (name: string, path: string) => `skills/${name}/${path}`,
  memory: (id: string, path: string) => `memories/${id}/${path}`,
} as const

// ─────────────────────────────────────────────────────────────
// 线格式（`pack/*`）
// ─────────────────────────────────────────────────────────────

/** 导出时清单里的一项怎么处理。 */
export type PackItemState =
  /** 打得进去（绝对路径、本机找得到；有目录的 skill）：缺省勾上。 */
  | 'pack'
  /** 本机找不到，打不了。 */
  | 'missing'
  /** 太大或文件太多，打不了。 */
  | 'tooLarge'
  /** 内置或插件注册的 skill：没有目录，只能原样引用。 */
  | 'builtin'
  /** 相对工作区的路径：原样引用。 */
  | 'relative'
  /** 步骤会写的产出：不用打包。 */
  | 'output'
  /** 已经在工作流目录里（`{workflow}/…`）：随资料目录一起打包。 */
  | 'assets'
  /** 记忆库里的一条（`{memory}/<id>`）：元数据总是带上，内容勾了才带（缺省勾上）。 */
  | 'memory'
  /** 配在这台 DSH 里的 MCP 服务：打不进包，对方要配好同名服务。 */
  | 'host'

export interface PackScanItem {
  /** 选中时回传的键。 */
  key: string
  kind: ResourceKind
  /** 图里的写法。 */
  value: string
  state: PackItemState
  /** 本机上的绝对路径（文件、文件夹、skill 目录）。 */
  location?: string
  bytes?: number
  files?: number
  /** 文件夹里跳过了几项（`.git`、`node_modules`、符号链接）。 */
  skipped?: number
  /** skill 的来源层。 */
  source?: string
  /** 打包之后图里的写法（`{workflow}/…`）。 */
  as?: string
  /** 记忆（`state` 是 `memory`，或记忆太大 `tooLarge`）：库里那条叫什么、什么类型。 */
  memory?: { id: string; name: string; type: MemoryType }
  /** 出现在哪几个版本里。 */
  versions: number[]
}

export interface PackScanRequest {
  name: string
  versions: number[]
  cwd?: string
  session?: string
}

export interface PackScanResponse {
  name: string
  items: PackScanItem[]
  /** 资料目录（有才给）：总是整个打包。 */
  assets: { location: string; files: number; bytes: number } | null
  /** 绝对路径的产出根目录（换台机器不一定有）。 */
  roots: string[]
  /** 总大小上限。 */
  limit: number
  /** 各选中版本的工作流和触发卡片在哪些地方设了会话设置。 */
  choices: ChoiceSpot[]
  /** 选中的版本里的触发卡片（按 id 合并，取最新版本里的样子）。 */
  triggers: PackTrigger[]
  /** 触发脚本（`triggers/` 下除各卡片的密钥、脚本数据以外的）：留下的卡片里有要跑命令的才带。 */
  triggerScripts: { files: number; bytes: number } | null
}

/** 导出清单里的一张触发卡片。 */
export interface PackTrigger {
  node: string
  /** 卡片名（没起名是空串）。 */
  label: string
  source: TriggerSource
  /** 最新选中版本里卡片开着时才给。 */
  enabled?: true
  /** 要跑命令（定时检查、监听）。 */
  command: boolean
  /** 出现在哪几个版本里。 */
  versions: number[]
  /** 卡片目录里的密钥（`secrets/`）：有文件才给，列文件名。 */
  secrets?: { names: string[]; bytes: number }
  /** 脚本自己记的东西（`data/`）：有文件才给。 */
  data?: { files: number; bytes: number }
}

/** 留下的卡片里有要跑命令的：触发脚本整个带上。 */
export function packsScripts(triggers: readonly PackTrigger[], keep: ReadonlySet<string>): boolean {
  return triggers.some((card) => card.command && keep.has(card.node))
}

export interface PackExportRequest extends PackScanRequest {
  /** 要打包的项（`PackScanItem.key`）。 */
  pack: string[]
  /** 工作流设置带哪些会话设置。旧请求没给 triggerChoices / stepChoices 时也用于所有触发卡片 / 步骤。 */
  choice?: ChoiceKeep
  /** 各卡片单独勾选的会话设置。列表中未指定的卡片沿用缺省勾选。 */
  triggerChoices?: { node: string; choice: ChoiceKeep }[]
  /** 各步骤单独勾选的执行设置（只看模型、预设）。列表中未指定的步骤沿用缺省勾选。 */
  stepChoices?: { step: string; choice: ChoiceKeep }[]
  /** 留下的触发卡片（id）；不给 = 全留。没留的从包里各版本去掉。 */
  triggers?: string[]
  /** 带上密钥（`secrets/`）的卡片。 */
  secrets?: string[]
  /** 带上脚本数据（`data/`）的卡片。 */
  triggerData?: string[]
  /** 发布地址（源清单或包的地址），写进包里；空的不写。 */
  source?: string
}

/** `pack/publish`：打包后写进一个文件夹，并生成或更新那里的源清单 `wflite.json`。 */
export interface PackPublishRequest extends PackExportRequest {
  /** 本机文件夹（绝对路径）。 */
  folder: string
  /** 这个文件夹在网上的地址（有的话写进包里当发布地址）。 */
  baseUrl?: string
  /** 来源名称（清单里还没有名称时用；缺省是文件夹名）。 */
  sourceName?: string
}

export interface PackPublishResponse {
  folder: string
  /** 写下的包文件名。 */
  file: string
  /** 清单里这条的 id。 */
  entry: string
  /** 来源最新的版本号。 */
  version: number
  /** 清单是这次新建的。 */
  created: boolean
  /** 清单里一共几条。 */
  entries: number
}

export interface PackExportResponse {
  token: string
  /** zip 的字节数。 */
  bytes: number
  fileName: string
}

export interface PackReadRequest {
  token: string
  offset: number
}

export interface PackReadResponse {
  /** 这一块的 base64。 */
  data: string
  /** 下一块从哪读；读完了是 `null`。 */
  next: number | null
}

export interface PackUploadRequest {
  /** 第一块不给，主机发一个。 */
  token?: string
  offset: number
  data: string
}

export interface PackUploadResponse {
  token: string
  received: number
}

export interface PackTokenRequest {
  token: string
  cwd?: string
  session?: string
}

/** 本机上已有的同名 skill 和包里的比：`new` 没有、`same` 内容一样、`different` 不一样。 */
export type PackSkillState = 'new' | 'same' | 'different'

export interface PackSkillPreview {
  name: string
  source: string
  files: { path: string; bytes: number }[]
  bytes: number
  state: PackSkillState
  /** 装到哪（绝对路径）。 */
  target: string
  /** 本机已有的那份在哪（`same` / `different` 时给）。 */
  existing?: string
  /** 能不能覆盖：已有的那份在 `~/.agents/skills` 里才行（别处的不动）。 */
  overwritable: boolean
  /** 换名安装时用的名字。 */
  rename: string
}

export interface PackImportPreview {
  token: string
  format: number
  plugin: string
  exportedAt: string
  /** 包里的工作流名。 */
  name: string
  current: number
  versions: PackVersionMeta[]
  /** 同名工作流已经在了。 */
  exists: boolean
  /** 已有的那张现在的内容没存成版本（并入会替换掉它）。 */
  unsaved: boolean
  /** 一个空着的名字（另存为新名字时预填）。 */
  suggested: string
  /** `<dataDir>/assets`：资料目录的根（前端按选的名字拼出目标路径给人看）。 */
  assetsRoot: string
  assets: { path: string; bytes: number }[]
  /** 并入时资料目录里同一路径内容不同的文件。 */
  clashes: string[]
  /** `~/.agents/skills`。 */
  skillsRoot: string
  skills: PackSkillPreview[]
  memories: PackMemoryPreview[]
  /** 包里没带的引用，本机有没有（`null` = 相对路径，查不了）。 */
  external: (PackExternal & { found: boolean | null })[]
  /** 导入后用的那一版里的触发卡片（没有是 `null`）：按导出时的开关预选，导入的人逐张调整。 */
  triggers: PackTriggerPreview | null
  /** 能记住的来源（从链接读的，或包里写了发布地址）；没有不给。 */
  origin?: PackOrigin
  /** 同名那张已经在了（`exists`）才有：它已有的版本，和两种选法并进去各自怎么落。 */
  merge?: PackMergePreview
}

/**
 * 导入哪几版：包里的全部，或只要导入后用的那一版（包里的当前版本，一般就是最新的）。
 * 当前版本总会带上——导入后工作流的内容就是它。
 */
export type PackVersionPick = 'latest' | 'all'

/** 这种选法导入包里的哪几版（照包里的顺序）。 */
export function pickVersions<V extends { n: number }>(
  versions: readonly V[],
  current: number,
  pick: PackVersionPick,
): V[] {
  return pick === 'all' ? [...versions] : versions.filter((version) => version.n === current)
}

/** 包里的版本并进同名那张会怎样（试排，没写任何东西）。 */
export interface PackMergePlan {
  /** 包里每一版落到本机哪一版（和已有的一样就落在那一版上）。 */
  placed: { from: number; to: number }[]
  /** 和本机已有内容一样、不再存的（包里的编号）。 */
  duplicates: number[]
}

export interface PackMergePreview {
  /** 本机已有的版本，旧的在前。 */
  existing: { n: number; note: string }[]
  plans: Record<PackVersionPick, PackMergePlan>
}

/** 导入时能记住的来源：`from` 是怎么来的（链接、源清单、包里写的发布地址）。 */
export interface PackOrigin extends PackSource {
  from: 'link' | 'index' | 'manifest'
}

export interface PackTriggerPreview {
  /** 用的那一版里的卡片，按图里的顺序。 */
  cards: PackImportTrigger[]
  /** 包里带的密钥文件数。 */
  secrets: number
}

/** 包里的一张触发卡片。 */
export interface PackImportTrigger {
  node: string
  label: string
  kind: TriggerSource['kind']
  /** 导出时开着（导入预览按这个预选）。 */
  enabled: boolean
  /** 本机缺少的依赖或已占用的地址。 */
  gaps: PackTriggerGap[]
}

/**
 * 触发卡片在这台机器上缺的依赖，或已经被占用的地址：
 * `workspace` 会话工作区；`session` 发进的固定会话（是导出那台机器上的）；`shell` 跑命令用的 shell；
 * `provider` / `model` 新建会话用的服务商、模型；`preset` Agent 预设；`permission` 运行权限；`hook` HTTP 地址；`after` 接续上游。
 */
export type PackTriggerGap =
  | { kind: 'workspace' }
  | { kind: 'session' }
  | { kind: 'shell'; path: string }
  | { kind: 'provider'; provider: string }
  | { kind: 'model'; provider: string; model: string }
  | { kind: 'preset'; preset: string }
  | { kind: 'permission'; permission: string }
  | { kind: 'hook'; hook: string; workflow: string }
  | { kind: 'after'; workflow: string; reason: AfterDependencyProblem }

/** 并入会替换目标的当前图，所以目标原有的 HTTP 地址不算占用。 */
export function importTriggerGaps(
  gaps: readonly PackTriggerGap[],
  replacing?: string,
): readonly PackTriggerGap[] {
  const target = replacing?.toLowerCase()
  if (target === undefined) return gaps
  return gaps.filter((gap) => gap.kind !== 'hook' || gap.workflow.toLowerCase() !== target)
}

/** 包里的一条记忆，和本机记忆库比。 */
export interface PackMemoryPreview {
  id: string
  type: MemoryType
  name: string
  /** 带了几个文件（没带内容是 0：导入后是一条空记忆）。 */
  files: number
  bytes: number
  /** 本机记忆库里已经有这个 id。 */
  exists: boolean
  /** 本机那条的名称（`exists` 时给）。 */
  existingName?: string
  /** 「另存一份」时用的新 id。 */
  rename: string
}

/** 包里的记忆已经有同 id 的：`use` 用本机已有的（包里那份不进），`copy` 用导入的（换个新 id 存下，工作流改用它）。 */
export type PackMemoryAction = 'use' | 'copy'

/** 本机已有同 id 的记忆，缺省怎么办：包里带了内容就用导入的；只带了名称和描述，用本机攒下的那条。 */
export function defaultMemoryAction(memory: { files: number }): PackMemoryAction {
  return memory.files > 0 ? 'copy' : 'use'
}

export type PackSkillAction = 'install' | 'skip' | 'overwrite' | 'rename'

export interface PackApplyRequest {
  token: string
  mode: 'new' | 'merge'
  /** 新名字（`new`）或并入的那张（`merge`）。 */
  name: string
  /** 并入时资料目录撞了：用包里的还是保留本机的。缺省保留本机的。 */
  assets?: 'package' | 'local'
  /** 每个 skill 怎么办；没给的：新的装，其余跳过。 */
  skills?: Record<string, PackSkillAction>
  /** 已有同 id 的记忆怎么办；没给的用本机已有的。 */
  memories?: Record<string, PackMemoryAction>
  /**
   * 导入后开着的触发卡片，其余关掉（只认这台机器上打得开的）。
   * 不给 = 照导出时的开关（打不开的关掉）。
   */
  enable?: string[]
  /** 记住来源（预览里有 `origin` 时才有用）：之后能检查更新。 */
  remember?: boolean
  /** 导入哪几版；缺省全部。 */
  versions?: PackVersionPick
  cwd?: string
  session?: string
}

export interface PackApplyResponse {
  name: string
  /** 写下的版本号（并入时是重新编过的号）。 */
  versions: number[]
  /** 和已有版本内容一样、没再存的包里版本。 */
  duplicates: number[]
  /** 包里每个版本落到了本机哪一版（重复的落到内容一样的那一版）。 */
  placed: { from: number; to: number }[]
  /** 写进资料目录的文件数。 */
  assets: number
  skills: { name: string; as: string; action: PackSkillAction }[]
  /** `create` 本机没有、照包里的建了。 */
  memories: { id: string; as: string; action: PackMemoryAction | 'create' }[]
}
