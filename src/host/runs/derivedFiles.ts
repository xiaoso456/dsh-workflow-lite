/**
 * dsh-workflow-lite — 派生实例里的文件：派生实例只在内存里，`RunService` 的读取面看不到它。
 *
 * 这里把派生文档与实例工作区当成一份实例记录，**复用** `files.ts` / `lines.ts` 的解析与读取函数
 * （`resolveRunFile` / `readRunFile` / `readRunDir` / `readRunLines` / `readRunImage`），
 * 路径规则与磁盘实例完全一致；派生实例没有存下的历史版本，带 `version` 的请求按不存在处理。
 *
 * @module @xiaoso/dsh-workflow-lite/host/runs/derivedFiles
 */

import { isAbsolute, join } from 'node:path'
import { idKey, isResource } from '../../shared/model.ts'
import type { WorkflowDocument } from '../../shared/types.ts'
import type {
  RunDirResponse,
  RunFileResponse,
  RunImageResponse,
  RunLatestResponse,
  RunLinesRequest,
  RunLinesResponse,
  RunStatResponse,
} from '../../shared/wire/run.ts'
import type { Outcome } from '../store/repoResult.ts'
import {
  cleanSub,
  itemLocation,
  type RunFileTarget,
  readRunDir,
  readRunFile,
  readRunImage,
  realInside,
  resolveImageRef,
  resolveRunFile,
  resolveSelfImage,
  statRunPath,
} from './files.ts'
import { LineScanner, patternError, readRunLines, SlowPatternError } from './lines.ts'
import { fail } from './runCore.ts'

/** 派生实例的读取源：内存里的图与实例工作区。 */
export interface DerivedSource {
  document: WorkflowDocument
  cwd?: string
}

/** 行扫描器：带正则筛选时在工作线程里跑（与磁盘实例共用同一个类）。 */
const scanner = new LineScanner()

/** 派生实例没有存下的历史版本。 */
function versionRefused(target: RunFileTarget): Outcome<never> | null {
  if (!('node' in target) || target.version === undefined) return null
  return fail('not_found', `派生实例没有存下的第 ${target.version} 版`)
}

/**
 * 解析到绝对路径；文件夹项再挡一次软链越界
 * （与 `RunReader.resolveTarget` 的 `realInside` 同一条）。
 */
async function locate(
  source: DerivedSource,
  target: RunFileTarget,
): Promise<Outcome<{ full: string; display: string }>> {
  const resolved = resolveRunFile({ cwd: source.cwd }, source.document, target)
  if (!resolved.ok) return resolved
  if (
    resolved.result.root !== undefined &&
    !(await realInside(resolved.result.root, resolved.result.full))
  ) {
    return fail('invalid_args', '只能看文件夹里面的东西')
  }
  return { ok: true, result: { full: resolved.result.full, display: resolved.result.display } }
}

function readFailure(error: unknown): Outcome<never> {
  return fail('io_error', `读文件失败：${error instanceof Error ? error.message : String(error)}`)
}

/** `run/file`：派生实例里的文件（路径规则与磁盘实例一致）。 */
export async function readDerivedFile(
  source: DerivedSource,
  target: RunFileTarget,
  options: { tail?: boolean } = {},
): Promise<Outcome<RunFileResponse>> {
  const refused = versionRefused(target)
  if (refused !== null) return refused
  const found = await locate(source, target)
  if (!found.ok) return found
  try {
    return {
      ok: true,
      result: await readRunFile(found.result.full, found.result.display, options),
    }
  } catch (error) {
    return readFailure(error)
  }
}

/** `run/lines`：按行读（翻页、续读、筛选与磁盘实例共用 `readRunLines`）。 */
export async function readDerivedLines(
  source: DerivedSource,
  target: RunFileTarget,
  request: Omit<RunLinesRequest, 'id' | 'node' | 'item' | 'sub' | 'version'>,
): Promise<Outcome<RunLinesResponse>> {
  if (!('node' in target)) return fail('invalid_args', 'run/lines 只认资源项')
  const bad = patternError(request.filter)
  if (bad !== null) return fail('invalid_args', `正则写得不对：${bad}`)
  const refused = versionRefused(target)
  if (refused !== null) return refused
  const found = await locate(source, target)
  if (!found.ok) return found
  try {
    return {
      ok: true,
      result: await readRunLines(found.result.full, found.result.display, request, scanner),
    }
  } catch (error) {
    if (error instanceof SlowPatternError) return fail('invalid_args', error.message)
    return readFailure(error)
  }
}

/** `run/dir`：资源里的文件夹（只列这一层）。 */
export async function readDerivedDir(
  source: DerivedSource,
  target: { node: string; item: number; sub?: string },
): Promise<Outcome<RunDirResponse>> {
  const found = await locate(source, target)
  if (!found.ok) return found
  const sub = cleanSub(target.sub)
  if (!sub.ok) return sub
  try {
    return {
      ok: true,
      result: await readRunDir(found.result.full, found.result.display, sub.result),
    }
  } catch (error) {
    return fail(
      'io_error',
      `读文件夹失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** `run/image`：文档里引用的相对路径图片，或文件自己（与磁盘实例同一套解析）。 */
export async function readDerivedImage(
  source: DerivedSource,
  target: RunFileTarget,
  src?: string,
): Promise<Outcome<RunImageResponse>> {
  const refused = versionRefused(target)
  if (refused !== null) return refused
  const found = await locate(source, target)
  if (!found.ok) return found
  let file: RunFileResponse
  try {
    file = await readRunFile(found.result.full, found.result.display)
  } catch (error) {
    return readFailure(error)
  }
  if (!file.exists) return fail('not_found', `文档不存在：${file.display}`)
  const resolved =
    src === undefined
      ? resolveSelfImage(found.result.full)
      : resolveImageRef(source.cwd, found.result.full, src)
  if (!resolved.ok) return resolved
  try {
    return await readRunImage(resolved.result.full, resolved.result.mime)
  } catch (error) {
    return fail('io_error', `读图片失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * `run/stat`：展示卡隔一会儿问一次「在不在、多大、什么时候改的」。
 * 派生实例没有存下的各版，`versions` / `revision` 恒为 0。
 */
export async function readDerivedStat(
  source: DerivedSource,
  targets: readonly { node: string; item: number }[],
): Promise<RunStatResponse> {
  const stats = await Promise.all(
    targets.map(async ({ node, item }) => {
      const missing = { exists: false, size: 0, mtime: 0, versions: 0, revision: 0 }
      const location = itemLocation(source.document, node, item)
      if (location === null) return missing
      const resource = source.document.nodes.find(
        (candidate) => idKey(candidate.id) === idKey(node),
      )
      const kind =
        resource !== undefined && isResource(resource) ? resource.data.items[item]?.kind : undefined
      const full =
        isAbsolute(location) || source.cwd === undefined ? location : join(source.cwd, location)
      const found = await statRunPath(full, kind === 'folder' ? 'folder' : 'file')
      return found === null ? missing : { exists: true, ...found, versions: 0, revision: 0 }
    }),
  )
  return { stats }
}

/**
 * `run/latest`：模板视图问「上次执行」时，派生图的答案就是它自己那个内存实例。
 * 按资源 id + 路径原文找到项，再 stat 一次；与磁盘实例的 `RunReader.latest` 同一套匹配与解析。
 */
export async function readDerivedLatest(
  source: DerivedSource,
  instance: string,
  targets: readonly { node: string; value: string }[],
): Promise<RunLatestResponse> {
  const latest = await Promise.all(
    targets.map(async ({ node, value }) => {
      const resource = source.document.nodes.find(
        (candidate) => idKey(candidate.id) === idKey(node),
      )
      if (resource === undefined || !isResource(resource)) return null
      const item = resource.data.items.findIndex(
        (candidate) =>
          (candidate.kind === 'file' || candidate.kind === 'folder') &&
          candidate.value.trim() === value.trim(),
      )
      if (item < 0) return null
      const want = resource.data.items[item]?.kind === 'folder' ? 'folder' : 'file'
      const location = itemLocation(source.document, resource.id, item)
      if (location === null) return null
      const full =
        isAbsolute(location) || source.cwd === undefined ? location : join(source.cwd, location)
      const found = await statRunPath(full, want)
      return found === null ? null : { instance, item, ...found }
    }),
  )
  return { latest }
}
