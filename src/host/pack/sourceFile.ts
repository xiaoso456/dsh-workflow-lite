/**
 * dsh-workflow-lite — 文件夹里的源清单 `wflite.json`：读、写，以及「制作自己的来源」页打开和保存它。
 *
 * 写之前总是先读一遍那里原有的：读不出来就不写，别把作者手改过的清单覆盖掉。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/sourceFile
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { readSourceIndex, SOURCE_FILE, type SourceIndex, sourceText } from '../../shared/source.ts'
import type { SourceFolderView, SourceSaveResponse } from '../../shared/wire/source.ts'
import { ensureDir, readFileText, writeFileAtomic } from '../store/atomic.ts'
import { pathKind } from '../store/paths.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import { isAbsolutePath } from './exporter.ts'

/** 没选过文件夹时用的那个（主目录下）。 */
const DEFAULT_FOLDER = 'my-workflows'

/** 读文件夹里的清单；没有回 `null`。 */
export async function readSourceFile(folder: string): Promise<Outcome<SourceIndex | null>> {
  const text = await readFileText(join(folder, SOURCE_FILE))
  if (text === null) return ok(null)
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''))
  } catch {
    return fail('invalid_args', `文件夹里的 ${SOURCE_FILE} 不是合法的 JSON，先修好或挪走它`)
  }
  const read = readSourceIndex(raw)
  return read.ok
    ? ok(read.index)
    : fail('invalid_args', `文件夹里的 ${SOURCE_FILE}：${read.message}`)
}

/** 写清单（文件夹要已经在）。 */
export async function writeSourceFile(
  folder: string,
  index: SourceIndex,
): Promise<Outcome<SourceIndex>> {
  try {
    await writeFileAtomic(join(folder, SOURCE_FILE), sourceText(index))
    return ok(index)
  } catch (error) {
    return fail('io_error', `写清单失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 界面上的路径：绝对路径，分隔符统一成 `/`（和选文件夹时列出来的一个写法）。 */
function shownPath(folder: string): string {
  return resolve(folder).replace(/\\/gu, '/')
}

/** 看一个文件夹里有没有清单；不给就看缺省的那个。文件夹还不在也行（保存时才建）。 */
export async function openSourceFolder(
  folder: string | undefined,
  home = homedir(),
): Promise<Outcome<SourceFolderView>> {
  const wanted = folder?.trim() || join(home, DEFAULT_FOLDER)
  if (!isAbsolutePath(wanted)) return fail('invalid_args', '要选一个本机文件夹（完整路径）')
  const kind = await pathKind(wanted)
  if (kind === 'file') return fail('invalid_args', `不是文件夹：${shownPath(wanted)}`)
  const view = { folder: shownPath(wanted), exists: kind === 'dir' }
  const read = await readSourceFile(wanted)
  return read.ok
    ? ok({ ...view, index: read.result })
    : ok({ ...view, index: null, problem: read.error.message })
}

/** 把清单写进文件夹，文件夹不在就新建。条目不合规矩的整份不写。 */
export async function saveSourceFolder(
  folder: string,
  raw: unknown,
): Promise<Outcome<SourceSaveResponse>> {
  const wanted = folder.trim()
  if (!isAbsolutePath(wanted)) return fail('invalid_args', '要选一个本机文件夹（完整路径）')
  const read = readSourceIndex(raw)
  if (!read.ok) return fail('invalid_args', read.message)
  const given = (raw as { workflows: unknown[] }).workflows.length
  if (read.index.workflows.length !== given) {
    return fail('invalid_args', '有的工作流没填好名称、版本或地址')
  }
  if ((await pathKind(wanted)) === 'file') {
    return fail('invalid_args', `不是文件夹：${shownPath(wanted)}`)
  }
  const existing = await readSourceFile(wanted)
  if (!existing.ok) return existing
  try {
    await ensureDir(wanted)
  } catch (error) {
    return fail(
      'io_error',
      `建不了文件夹：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const written = await writeSourceFile(wanted, read.index)
  if (!written.ok) return written
  const shown = shownPath(wanted)
  return ok({ folder: shown, file: `${shown}/${SOURCE_FILE}`, index: written.result })
}
