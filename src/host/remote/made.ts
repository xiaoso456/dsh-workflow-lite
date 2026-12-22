/**
 * dsh-workflow-lite — 在本机做的来源：一个来源一个文件夹 `<数据目录>/sources/<id>/`，里面就是它的 `wflite.json`。
 *
 * 它和加来的来源记在同一张表里（`store.ts`），地址写成 `local:<id>`；读清单、取包时在 `fetchers.ts` 认出这种地址，
 * 改从文件夹里读，别处不用分。清单里写相对路径的包也从这个文件夹里找——和放到网上之后的规则一样。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/made
 */

import { randomBytes } from 'node:crypto'
import { readFile, rm, rmdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { PACK_MAX_BYTES } from '../../shared/pack.ts'
import {
  madeSourceId,
  readSourceIndex,
  SOURCE_FILE,
  type SourceIndex,
} from '../../shared/source.ts'
import { readSourceFile, writeSourceFile } from '../pack/sourceFile.ts'
import { ensureDir } from '../store/atomic.ts'
import { sourcesDir } from '../store/paths.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'

export function newMadeAddress(): string {
  return `local:${randomBytes(8).toString('hex')}`
}

export function isMade(address: string): boolean {
  return madeSourceId(address) !== null
}

/** 这个来源的文件夹；不是本机做的回 `null`。 */
function madeFolder(dataDir: string, address: string): string | null {
  const id = madeSourceId(address)
  return id === null ? null : join(sourcesDir(dataDir), id)
}

/** 它的清单文件（界面上的写法：绝对路径，分隔符 `/`）；不是本机做的回 `null`。 */
export function madeFile(dataDir: string, address: string): string | null {
  const folder = madeFolder(dataDir, address)
  return folder === null ? null : resolve(folder, SOURCE_FILE).replace(/\\/gu, '/')
}

export async function readMade(dataDir: string, address: string): Promise<Outcome<SourceIndex>> {
  const folder = madeFolder(dataDir, address)
  if (folder === null) return fail('invalid_args', `不是本机的来源：${address}`)
  const read = await readSourceFile(folder)
  if (!read.ok) return read
  return read.result === null ? fail('not_found', `${SOURCE_FILE} 不在了`) : ok(read.result)
}

/** 写它的清单。有条目不合规矩整份不写；文件里原来的读不出来（手改坏了）也不写，免得盖掉。 */
export async function writeMade(
  dataDir: string,
  address: string,
  raw: unknown,
): Promise<Outcome<SourceIndex>> {
  const folder = madeFolder(dataDir, address)
  if (folder === null) return fail('invalid_args', '只有自己做的来源能改')
  const read = readSourceIndex(raw)
  if (!read.ok) return fail('invalid_args', read.message)
  if (read.index.workflows.length !== (raw as { workflows: unknown[] }).workflows.length) {
    return fail('invalid_args', '有的工作流没填好名称、版本或地址')
  }
  const existing = await readSourceFile(folder)
  if (!existing.ok) return existing
  try {
    await ensureDir(folder)
  } catch (error) {
    return fail('io_error', `建不了文件夹：${error instanceof Error ? error.message : error}`)
  }
  return writeSourceFile(folder, read.index)
}

/** 删掉它的清单；文件夹里还有别的（放进去的包）就留着文件夹。 */
export async function dropMade(dataDir: string, address: string): Promise<void> {
  const folder = madeFolder(dataDir, address)
  if (folder === null) return
  await rm(join(folder, SOURCE_FILE), { force: true })
  await rmdir(folder).catch(() => undefined)
}

/** 取清单里写相对路径的那个包：从来源的文件夹里读，不许跑到文件夹外面。 */
export async function readMadePackage(
  dataDir: string,
  address: string,
  path: string,
): Promise<Outcome<Uint8Array>> {
  const folder = madeFolder(dataDir, address)
  const name = decoded(path)
  if (folder === null || name === null) return fail('invalid_args', `包地址不对：${path}`)
  const file = resolve(folder, name)
  const inside = relative(folder, file)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    return fail('invalid_args', `包地址不对：${path}`)
  }
  try {
    if ((await stat(file)).size > PACK_MAX_BYTES) return fail('invalid_args', '工作流包太大了')
    return ok(await readFile(file))
  } catch {
    return fail(
      'not_found',
      `来源的文件夹里没有「${name}」：先在「工作流」页导出它，放到 ${SOURCE_FILE} 旁边`,
    )
  }
}

function decoded(path: string): string | null {
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}
