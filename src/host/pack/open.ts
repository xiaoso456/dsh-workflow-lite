/**
 * dsh-workflow-lite — 解开工作流包并校验（{@link openPack}）：导入预览、导入、从来源更新、检查更新都从这里读包。
 *
 * 解包这一步就挡掉坏包：条目路径不安全（zip-slip）、总大小 / 文件数超限、清单与文件对不上（哈希）、
 * 版本读不出来、包格式比本插件新。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/open
 */

import { unzipSync } from 'fflate'
import { checkName, normalizeName } from '../../shared/naming.ts'
import {
  isSafeRelative,
  PACK_MAX_BYTES,
  PACK_MAX_FILES,
  PACK_PATHS,
  type PackManifest,
  readManifest,
} from '../../shared/pack.ts'
import { fail, type Outcome } from '../store/repoResult.ts'
import type { ImportVersion } from '../store/versionPlan.ts'
import { parseVersion } from '../store/versions.ts'
import { sha256 } from './tree.ts'

/** 解开、校验过的包。 */
export interface OpenedPack {
  manifest: PackManifest
  /** 包里的版本（按编号从小到大），图已读好。 */
  versions: ImportVersion[]
  /** 相对顶层目录的路径 → 内容。 */
  entries: Map<string, Uint8Array>
}

/**
 * 解开一个包。顶层可以是一层同名目录（导出的样子），也可以直接是清单（用户解开又重新压过）。
 */
export function openPack(zip: Uint8Array): Outcome<OpenedPack> {
  let raw: Record<string, Uint8Array>
  let total = 0
  let count = 0
  let tooBig = false
  try {
    raw = unzipSync(zip, {
      filter: (file) => {
        if (file.name.endsWith('/')) return false
        total += file.originalSize
        count += 1
        if (total > PACK_MAX_BYTES || count > PACK_MAX_FILES) tooBig = true
        return !tooBig
      },
    })
  } catch (error) {
    return fail(
      'invalid_args',
      `读不了这个 zip：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (tooBig) {
    return fail(
      'invalid_args',
      `包太大了（上限 ${PACK_MAX_FILES} 个文件、${Math.round(PACK_MAX_BYTES / 1024 / 1024)} MB）`,
    )
  }
  const names = Object.keys(raw)
  for (const name of names) {
    if (!isSafeRelative(name)) return fail('invalid_args', `包里有不安全的路径：${name}`)
  }
  let prefix = ''
  if (raw[PACK_PATHS.manifest] === undefined) {
    const first = names[0]?.split('/')[0]
    const single = first !== undefined && names.every((name) => name.startsWith(`${first}/`))
    if (!single || raw[`${first}/${PACK_PATHS.manifest}`] === undefined) {
      return fail('invalid_args', '这不是工作流包：找不到 manifest.json')
    }
    prefix = `${first}/`
  }
  const entries = new Map<string, Uint8Array>()
  let actual = 0
  for (const name of names) {
    const data = raw[name] as Uint8Array
    actual += data.length
    entries.set(name.slice(prefix.length), data)
  }
  if (actual > PACK_MAX_BYTES) return fail('invalid_args', '包太大了')

  const decoder = new TextDecoder()
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(entries.get(PACK_PATHS.manifest)))
  } catch {
    return fail('invalid_args', 'manifest.json 不是合法的 JSON')
  }
  const read = readManifest(parsed)
  if (!read.ok) {
    return fail(
      'invalid_args',
      read.message,
      read.newer === undefined ? undefined : { newer: read.newer },
    )
  }
  const manifest = read.manifest
  const workflowName = normalizeName(manifest.workflow.name)
  if (checkName(workflowName) !== null) {
    return fail('invalid_args', `包里的工作流名不能当文件名：${manifest.workflow.name}`)
  }

  const check = (path: string, expected: { bytes: number; sha256: string }): string | null => {
    const data = entries.get(path)
    if (data === undefined) return `少了 ${path}`
    if (data.length !== expected.bytes || sha256(data) !== expected.sha256)
      return `${path} 内容对不上`
    return null
  }
  for (const file of manifest.assets) {
    const problem = check(PACK_PATHS.asset(file.path), file)
    if (problem !== null) return fail('invalid_args', `包坏了：${problem}`)
  }
  for (const skill of manifest.skills) {
    if (!skill.files.some((file) => file.path.toLowerCase() === 'skill.md')) {
      return fail('invalid_args', `包坏了：skill ${skill.name} 没有 SKILL.md`)
    }
    for (const file of skill.files) {
      const problem = check(PACK_PATHS.skill(skill.name, file.path), file)
      if (problem !== null) return fail('invalid_args', `包坏了：${problem}`)
    }
  }
  for (const memory of manifest.memories) {
    for (const file of memory.files) {
      const problem = check(PACK_PATHS.memory(memory.id, file.path), file)
      if (problem !== null) return fail('invalid_args', `包坏了：${problem}`)
    }
  }
  const versions: ImportVersion[] = []
  for (const meta of manifest.versions) {
    const data = entries.get(PACK_PATHS.version(meta.n))
    if (data === undefined) return fail('invalid_args', `包坏了：少了 v${meta.n}`)
    const version = parseVersion(decoder.decode(data), meta.n)
    if (version.document === null) return fail('invalid_args', `包坏了：v${meta.n} 读不出来`)
    versions.push({
      n: meta.n,
      createdAt: version.createdAt,
      note: version.note,
      document: version.document,
    })
  }
  return {
    ok: true,
    result: { manifest: { ...manifest, workflow: { name: workflowName } }, versions, entries },
  }
}
