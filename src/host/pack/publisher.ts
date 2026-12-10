/**
 * dsh-workflow-lite — 「发布到文件夹」：把包写进一个文件夹，并生成或更新那里的源清单 `wflite.json`。
 *
 * 作者不用手写清单：已有清单时只更新这张工作流那一条（按条目 id，即这张工作流的身份），其余不动；
 * 包地址写相对路径（就是包的文件名），整个文件夹放到 Pages、仓库、对象存储或内网服务器上都能用。
 * 填了文件夹在网上的地址时，清单地址写进包里当发布地址：包被转发到别处，导入的人照样知道去哪检查更新。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/publisher
 */

import { randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { PackPublishRequest, PackPublishResponse } from '../../shared/pack.ts'
import {
  emptySourceIndex,
  readSourceIndex,
  SOURCE_FILE,
  type SourceIndex,
  sourceText,
  upsertEntry,
} from '../../shared/source.ts'
import { readFileText, writeFileAtomic } from '../store/atomic.ts'
import { pathKind } from '../store/paths.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { buildPack, isAbsolutePath, type PackDeps } from './exporter.ts'
import { sha256 } from './tree.ts'

/** 文件夹在网上的地址：http(s)，末尾补 `/`；空的回 `null`，不像地址回 `undefined`。 */
export function folderUrl(value: string | undefined): string | null | undefined {
  const text = value?.trim() ?? ''
  if (text === '') return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (url.search !== '' || url.hash !== '') return undefined
    return text.endsWith('/') ? text : `${text}/`
  } catch {
    return undefined
  }
}

export async function publishPack(
  deps: PackDeps,
  request: PackPublishRequest,
): Promise<Outcome<PackPublishResponse>> {
  const folder = request.folder.trim()
  if (!isAbsolutePath(folder)) return fail('invalid_args', '要选一个本机文件夹（完整路径）')
  if ((await pathKind(folder)) !== 'dir') return fail('not_found', `文件夹不在：${folder}`)
  const base = folderUrl(request.baseUrl)
  if (base === undefined) return fail('invalid_args', '文件夹的网址要是 http 或 https 地址')
  const id = deps.repository.workflowByName(request.name)?.id
  if (id === undefined) return fail('not_found', `工作流 ${request.name} 不存在`)

  // 先读清单：读不出来就不动（别把作者手改过的清单覆盖掉）。
  const indexFile = join(folder, SOURCE_FILE)
  const existing = await readFileText(indexFile)
  let index: SourceIndex
  let created = false
  if (existing === null) {
    index = emptySourceIndex(request.sourceName?.trim() || basename(folder))
    created = true
  } else {
    let raw: unknown
    try {
      raw = JSON.parse(existing.replace(/^﻿/u, ''))
    } catch {
      return fail('invalid_args', `文件夹里的 ${SOURCE_FILE} 不是合法的 JSON，先修好或挪走它`)
    }
    const read = readSourceIndex(raw)
    if (!read.ok) return fail('invalid_args', `文件夹里的 ${SOURCE_FILE}：${read.message}`)
    index = read.index
    if (index.name === '' && request.sourceName?.trim()) index.name = request.sourceName.trim()
  }

  const built = await buildPack(deps, {
    ...request,
    ...(base === null ? {} : { source: `${base}${SOURCE_FILE}` }),
  })
  if (!built.ok) return built
  const { zip, fileName, manifest } = built.result
  const target = join(folder, fileName)
  const temp = join(folder, `.${fileName}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    await writeFile(temp, zip)
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    return fail('io_error', `写包失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const version = Math.max(...manifest.versions.map((item) => item.n))
  const previous = index.workflows.find((item) => item.id === id)
  const next = upsertEntry(index, {
    id,
    name: manifest.workflow.name,
    description: previous?.description ?? '',
    tags: manifest.tags,
    version,
    updatedAt: new Date(deps.now?.() ?? Date.now()).toISOString(),
    url: encodeURIComponent(fileName),
    sha256: sha256(zip),
    bytes: zip.length,
  })
  try {
    await writeFileAtomic(indexFile, sourceText(next))
  } catch (error) {
    return fail('io_error', `写清单失败：${error instanceof Error ? error.message : String(error)}`)
  }
  return ok({
    folder,
    file: fileName,
    entry: id,
    version,
    created,
    entries: next.workflows.length,
  })
}
