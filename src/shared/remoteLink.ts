/**
 * dsh-workflow-lite — 导入用的链接：认出是什么（工作流包、源清单、仓库），仓库与网页上的文件链接换成能直接下载的地址；
 * 以及「下载镜像」怎么改写 GitHub 的地址。
 *
 * 只看地址的样子，不联网：输入框边打字边认（图标、小字），主机取之前也过一遍。取回来的到底是什么，
 * 主机按内容再判断一次（这里认成包的，取回来是清单也照清单办）。
 *
 * 镜像只改「从哪下载」：来源、包地址一律按原地址记，相对路径也按原地址解析。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/remoteLink
 */

import { PACK_SUFFIX } from './pack.ts'
import { SOURCE_FILE } from './source.ts'

/** 从地址的样子看出来的类型；`link` = 看不出来（取回来再说）。 */
export type LinkKind = 'package' | 'index' | 'repo' | 'link'

export interface ParsedLink {
  kind: LinkKind
  /** 规范化之后要去取的地址（仓库换成清单文件，网页上的文件链接换成原始文件）。 */
  url: string
}

/** 解析输入框里的一段字：不是 http(s) 地址回 `null`。 */
export function parseLink(input: string): ParsedLink | null {
  const raw = input.trim()
  if (raw === '' || /\s/u.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '') return null
  const host = url.hostname.toLowerCase()
  if (host === 'github.com' || host === 'www.github.com') return github(url) ?? plain(url)
  if (host === 'gitee.com' || host === 'www.gitee.com') return gitee(url) ?? plain(url)
  return plain(url)
}

/** 普通地址：按文件名的后缀猜。 */
function plain(url: URL): ParsedLink {
  return { kind: kindByPath(url.pathname), url: url.href }
}

function kindByPath(pathname: string): LinkKind {
  const path = safeDecode(pathname).toLowerCase()
  if (path.endsWith(PACK_SUFFIX) || path.endsWith('.zip')) return 'package'
  if (path.endsWith('.json')) return 'index'
  return 'link'
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** 去掉空段与仓库名末尾的 `.git`。 */
function segmentsOf(url: URL): string[] {
  const parts = url.pathname.split('/').filter((part) => part !== '')
  if (parts[1]?.endsWith('.git') === true) parts[1] = parts[1].slice(0, -4)
  return parts
}

/**
 * GitHub：
 * - `github.com/o/r` → 默认分支根目录的 `wflite.json`；
 * - `github.com/o/r/tree/<分支>/<目录>` → 那个目录里的 `wflite.json`；
 * - `github.com/o/r/blob/<分支>/<文件>` → 原始文件；
 * - Release 附件（`/releases/download/…`）原样（GitHub 自己会跳到下载地址）。
 */
function github(url: URL): ParsedLink | null {
  const parts = segmentsOf(url)
  const [owner, repo, mode, ref, ...rest] = parts
  if (owner === undefined || repo === undefined) return null
  const raw = (branch: string, path: readonly string[]): string =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path.join('/')}`
  if (mode === undefined) return { kind: 'repo', url: raw('HEAD', [SOURCE_FILE]) }
  if (mode === 'tree' && ref !== undefined) {
    return { kind: 'repo', url: raw(ref, [...rest, SOURCE_FILE]) }
  }
  if ((mode === 'blob' || mode === 'raw') && ref !== undefined && rest.length > 0) {
    const target = raw(ref, rest)
    return { kind: kindByPath(new URL(target).pathname), url: target }
  }
  return null
}

/** Gitee：同 GitHub，原始文件走 `gitee.com/o/r/raw/<分支>/<路径>`（`HEAD` 是默认分支）。 */
function gitee(url: URL): ParsedLink | null {
  const parts = segmentsOf(url)
  const [owner, repo, mode, ref, ...rest] = parts
  if (owner === undefined || repo === undefined) return null
  const raw = (branch: string, path: readonly string[]): string =>
    `https://gitee.com/${owner}/${repo}/raw/${branch}/${path.join('/')}`
  if (mode === undefined) return { kind: 'repo', url: raw('HEAD', [SOURCE_FILE]) }
  if (mode === 'tree' && ref !== undefined) {
    return { kind: 'repo', url: raw(ref, [...rest, SOURCE_FILE]) }
  }
  if ((mode === 'blob' || mode === 'raw') && ref !== undefined && rest.length > 0) {
    const target = raw(ref, rest)
    return { kind: kindByPath(new URL(target).pathname), url: target }
  }
  return null
}

// ─────────────────────────────────────────────────────────────
// 下载镜像
// ─────────────────────────────────────────────────────────────

/** 「下载镜像」设置里 jsDelivr 那一项存的值（它不是加前缀，是换一种地址）。 */
export const JSDELIVR = 'jsdelivr'

/**
 * 几个常用的预设（实现时核实过能用）：前两个是加在原地址前面的前缀，jsDelivr 只认仓库里的文件
 * （Release 附件照原地址下载），分支上的文件有缓存，作者刚发的新版本可能要过一阵才看得到。
 */
export const MIRROR_PRESETS: readonly { value: string; label: string }[] = [
  { value: 'https://gh-proxy.com/', label: 'gh-proxy.com' },
  { value: 'https://gh-proxy.org/', label: 'gh-proxy.org' },
  { value: JSDELIVR, label: 'jsDelivr' },
]

const GITHUB_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'objects.githubusercontent.com',
  'codeload.github.com',
])

/** 设置里的值能不能用：空（不用）、jsDelivr，或一个 http(s) 地址前缀。 */
export function isMirrorSetting(value: string): boolean {
  if (value === '' || value === JSDELIVR) return true
  return mirrorPrefix(value) !== null
}

/** 自定义前缀的规范写法：http(s) 地址，末尾补 `/`；不像地址回 `null`。 */
export function mirrorPrefix(value: string): string | null {
  const text = value.trim()
  if (/\s/u.test(text)) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.search !== '' || url.hash !== '') return null
    return text.endsWith('/') ? text : `${text}/`
  } catch {
    return null
  }
}

/** 镜像给人看的名字（读取步骤里写「经 某某 镜像」）。 */
export function mirrorLabel(setting: string): string {
  const preset = MIRROR_PRESETS.find((item) => item.value === setting)
  if (preset !== undefined) return preset.label
  try {
    return new URL(setting).host
  } catch {
    return setting
  }
}

/** 这个地址经镜像该从哪下载；不用镜像、不是 GitHub 的地址、镜像不支持的回 `null`（照原地址下载）。 */
export function mirrorUrl(url: string, setting: string): string | null {
  if (setting === '') return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) return null
  if (setting === JSDELIVR) return jsdelivr(parsed)
  const prefix = mirrorPrefix(setting)
  return prefix === null ? null : `${prefix}${parsed.href}`
}

/** jsDelivr 只认仓库里的文件：`raw.githubusercontent.com/o/r/<分支>/<路径>` → `cdn.jsdelivr.net/gh/o/r@<分支>/<路径>`。 */
function jsdelivr(url: URL): string | null {
  const parts = url.pathname.split('/').filter((part) => part !== '')
  const host = url.hostname.toLowerCase()
  let owner: string | undefined
  let repo: string | undefined
  let ref: string | undefined
  let rest: string[] = []
  if (host === 'raw.githubusercontent.com') {
    ;[owner, repo, ref, ...rest] = parts
  } else if (host === 'github.com' || host === 'www.github.com') {
    if (parts[2] !== 'raw' && parts[2] !== 'blob') return null
    owner = parts[0]
    repo = parts[1]
    ref = parts[3]
    rest = parts.slice(4)
  } else {
    return null
  }
  if (owner === undefined || repo === undefined || ref === undefined || rest.length === 0) {
    return null
  }
  return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${rest.join('/')}`
}

/** 一个地址经某个预设镜像的下载地址。 */
export interface MirrorChoice {
  /** 「下载镜像」设置里存的值。 */
  value: string
  label: string
  /** 经这个镜像要去取的地址。 */
  url: string
}

/**
 * 这个地址能经哪些预设镜像下载：输入框里的仓库、网页链接先换成要取的文件，再按镜像改写；
 * 不是 GitHub 的地址、镜像不支持的不列（如 jsDelivr 不认 Release 附件）。
 */
export function mirrorChoices(input: string): MirrorChoice[] {
  const target = parseLink(input)?.url ?? input.trim()
  return MIRROR_PRESETS.flatMap((preset) => {
    const url = mirrorUrl(target, preset.value)
    return url === null ? [] : [{ value: preset.value, label: preset.label, url }]
  })
}
