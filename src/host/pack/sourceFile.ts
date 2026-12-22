/**
 * dsh-workflow-lite — 文件夹里的源清单 `wflite.json`：读、写（「发布到文件夹」、自己做的来源都用它）。
 *
 * 写之前总是先读一遍那里原有的：读不出来就不写，别把作者手改过的清单覆盖掉。
 *
 * @module @xiaoso/dsh-workflow-lite/host/pack/sourceFile
 */

import { join } from 'node:path'
import { readSourceIndex, SOURCE_FILE, type SourceIndex, sourceText } from '../../shared/source.ts'
import { readFileText, writeFileAtomic } from '../store/atomic.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'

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
