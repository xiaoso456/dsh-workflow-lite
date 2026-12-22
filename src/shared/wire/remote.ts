/**
 * dsh-workflow-lite — 线格式：`remote/*` 端点形状：从链接读取、来源（「发现」页）、导入后记住的来源与更新。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/wire/remote
 */

import type { PackSkillAction, PackSkillPreview } from '../pack.ts'
import type { SourceEntry, SourceIndex } from '../source.ts'

/**
 * 这一次和镜像的关系（没开镜像、地址套不上镜像时不给）：
 * 经镜像取到（镜像名、实际请求的地址）；或镜像没取到、改从原地址取到（镜像名、镜像那边的原因）。
 */
export type MirrorUse = { mirror: string; url: string } | { mirror: string; fellBack: string }

/** 取一次远端内容的经过（读取步骤里给人看）。 */
export interface FetchTrace {
  /** 要取的地址（原地址，没经镜像）。 */
  url: string
  /** 跟随跳转之后的地址（经镜像时是原地址）。 */
  final: string
  mirror?: MirrorUse
  bytes: number
}

/** 清单里的一条，加上本机的情况。 */
export interface SourceEntryView extends SourceEntry {
  /** 解析成完整地址的包地址（自己做的来源里，相对路径照原样）；解析不出来是 `null`。 */
  href: string | null
  /**
   * 本机已经从这条导入过的工作流（按身份找，改了名也认得）。
   * `own` = 自己做的来源里，这条列的就是本机的那张，不是导入来的。
   */
  local?: { workflow: string; received: number | null; own?: true }
}

/** 上次读远端的情况（来源和导入后记住的来源都记）。 */
export interface ReadStatus {
  /** 上次读的时间、上次读到的时间（毫秒时间戳）。 */
  checkedAt?: number
  okAt?: number
  /** 上次没读到的原因（列出来的是上次读到的内容）。 */
  error?: string
  /** 上次没读到是因为没连通（连不上、超时）：GitHub 的地址可以建议经镜像下载。 */
  unreachable?: true
  /** 上次读的时候和镜像的关系（没读到时不给）。 */
  mirror?: MirrorUse
}

/** 一个来源（加过的，或刚读到的清单）。 */
export interface SourceView extends ReadStatus {
  /** 清单的网址；自己做的来源是它在本机的编号（只当键用，给人看的是 `file`）。 */
  url: string
  /** 自己做的来源才有：它的 `wflite.json`（完整路径，分隔符 `/`）。 */
  file?: string
  name: string
  description: string
  entries: SourceEntryView[]
  /** 已经在「发现」的来源里。 */
  added: boolean
  /** 插件自带的来源。 */
  builtin?: true
}

/** `remote/read`：读一个链接。是包就暂存好（接着走 `pack/inspect`），是清单就列出来。 */
export interface RemoteReadRequest {
  url: string
}

export type RemoteReadResponse =
  | { kind: 'package'; token: string; trace: FetchTrace }
  | { kind: 'index'; trace: FetchTrace; source: SourceView }

/** `remote/entry`：取清单里的一条（暂存好，接着走 `pack/inspect`）。 */
export interface RemoteEntryRequest {
  /** 清单地址。 */
  url: string
  entry: string
}

export interface RemoteStaged {
  token: string
  trace: FetchTrace
}

// ── 来源（「发现」页）─────────────────────

export interface RemoteSourcesResponse {
  sources: SourceView[]
}

export interface RemoteSourceRequest {
  url: string
}

/** `remote/sourceSave`：存一个自己做的来源；不给 `url` 是新的一个。 */
export interface RemoteSourceSaveRequest {
  url?: string
  index: SourceIndex
}

/** `remote/sourceRefresh`：重读一个来源；不给 `url` 重读全部。 */
export interface RemoteSourceRefreshRequest {
  url?: string
}

// ── 导入后记住的来源 ─────────────────────

/**
 * 一张工作流和来源的关系：
 * `unknown` 还没检查过；`latest` 本机收过来源最新的版本；`update` 来源有本机没收过的版本；
 * `broken` 上次没读到；`gone` 清单里没有这一条了。
 */
export type OriginState = 'unknown' | 'latest' | 'update' | 'broken' | 'gone'

export interface OriginView extends ReadStatus {
  /** 本机的工作流名（改过名也跟着走）。 */
  workflow: string
  /** 源清单或包的地址（原地址）。 */
  url: string
  /** 清单里的条目 id。 */
  entry?: string
  /** 本机收过的来源最新版本号（来源那边的编号）；还没收过是 `null`。 */
  received: number | null
  /** 上次检查时来源的最新版本号。 */
  latest: number | null
  state: OriginState
  /** 现在用的那版：本机编号，是来源的版本时带来源那边的编号；内容没存成版本是 `null`。 */
  current: { n: number; upstream: number | null } | null
}

export interface RemoteOriginsResponse {
  origins: OriginView[]
}

/** `remote/check`：检查更新；不给 `workflow` 检查全部。回的是整张记录（没查的照原样）。 */
export interface RemoteCheckRequest {
  workflow?: string
}

export interface RemoteWorkflowRequest {
  workflow: string
}

/** `remote/relink`：换地址（条目 id 照留；地址改成包链接时用不上它）。 */
export interface RemoteRelinkRequest {
  workflow: string
  url: string
}

// ── 更新 ─────────────────────

export interface RemoteUpdateRequest {
  workflow: string
  cwd?: string
  session?: string
}

/** 更新之后的一个版本（预览）。 */
export interface UpdateVersionRow {
  /** 本机编号（新的是接下来要用的编号）。 */
  n: number
  createdAt: number
  note: string
  /** 来源那边的编号（是来源的版本才有）。 */
  upstream?: number
  nodeCount: number
  /** 这次新加的。 */
  fresh: boolean
  /** 现在用的就是这一版。 */
  current: boolean
  /** 切换之前自动存的那份（切到的版本号）。 */
  autoBefore?: number
}

export interface UpdatePreview {
  token: string
  workflow: string
  trace: FetchTrace
  /** 更新之后的版本，新的在前。 */
  versions: UpdateVersionRow[]
  /** 来源的版本本机都收过了。 */
  nothing: boolean
  /** 现在的内容没存成版本。 */
  unsaved: boolean
  /** 现在用的那版（本机编号；没存的改动是 `null`）。 */
  current: number | null
  /** 现在用的那版是来源的第几版（不是来源的版本是 `null`）。 */
  currentUpstream: number | null
  /** 「切到最新的来源版本」切到哪一版（本机编号）和它是来源的第几版。 */
  target: { n: number; upstream: number } | null
  /** 切的时候没存的改动会先存成第几版。 */
  autoSave: number | null
  /** 缺省切不切：现在用的就是来源的版本才切。 */
  defaultSwitch: boolean
  /** 资料目录里本机也改过的文件。 */
  clashes: string[]
  skillsRoot: string
  /** 包里的 skill（和导入预览同一个样子）。 */
  skills: PackSkillPreview[]
  /** 包里的记忆：本机已有的照用本机的（`kept`），没有的照包里建（`created`）。 */
  memories: { kept: number; created: number }
}

export interface RemoteUpdateApplyRequest {
  token: string
  workflow: string
  /** 切到最新的来源版本。 */
  switch: boolean
  /** 资料目录撞了用哪边；缺省跟着切不切走（切 = 用来源的）。 */
  assets?: 'package' | 'local'
  skills?: Record<string, PackSkillAction>
  cwd?: string
  session?: string
}

export interface RemoteUpdateApplyResponse {
  workflow: string
  /** 新加的版本（本机编号）。 */
  added: number[]
  /** 切到的版本（没切是 `null`）。 */
  switched: number | null
  /** 切之前自动存的那份（没存是 `null`）。 */
  saved: number | null
}

// ── 镜像测速 ─────────────────────

/** `remote/probeMirrors`：没连通时，看这个地址经各个预设镜像能不能取到、多快。 */
export interface RemoteProbeRequest {
  /** 没取到的地址（输入框里的原样也行）。 */
  url: string
}

/** 一个镜像的测速结果。 */
export interface MirrorProbe {
  /** 「下载镜像」设置里存的值。 */
  mirror: string
  label: string
  /** 取到第一块内容用的毫秒数；没取到是 `null`。 */
  ms: number | null
  /** 没取到的原因。 */
  error?: string
}

export interface RemoteProbeResponse {
  /** 按预设的顺序；这个地址用不了的镜像不列。 */
  probes: MirrorProbe[]
}
