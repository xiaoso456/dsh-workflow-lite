/**
 * dsh-workflow-lite — 派生图的**用户设置**：派生图不落盘，但设置算不回来，得存。
 *
 * 存 `<dataDir>/derived-settings/<图名>.json`，内容就是 {@link WorkflowSettings}（只存用户改得动的
 * 那些键）。与 `layouts/` 同属用户数据、同按图名归属，但**分开两个文件**：删布局不该丢设置。
 *
 * 读：没有文件 / 坏 JSON / 坏形状一律回 `undefined`（派生图的默认设置），不让一张派生图打不开。
 * 写：与图文件同一条原子写协议（`atomic.writeFileAtomic`）；写之前用 `readSettings` 做一次形状
 * 归一——`outputRoot` 的 `.`（明确要工作区根目录）原样保留，与「没配」区分开。
 *
 * @module @xiaoso/dsh-workflow-lite/host/store/derivedSettings
 */

import { readSettings } from '../../shared/model.ts'
import { normalizeName } from '../../shared/naming.ts'
import type { WorkflowSettings } from '../../shared/types.ts'
import { ensureDir, readFileText, writeFileAtomic } from './atomic.ts'
import { derivedSettingsDir, derivedSettingsFile } from './paths.ts'

/**
 * 图名 → 设置文件名。派生图名由任务标题清洗过，通常本来就合法；这里兜底把路径分隔符与
 * Windows 非法字符换成 `-`（图名里有 `/` 时不能写到别的目录去），清洗后空就回 `graph`。
 */
export function derivedSettingsSlug(rawName: string): string {
  const name = normalizeName(rawName)
  const cleaned = name
    .replace(/[<>:"/\\|?*：\s]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[-.]+|[-.]+$/gu, '')
  return cleaned === '' ? 'graph' : cleaned
}

/** 一份设置文件的实际路径（读写与报错都按它，名字先经 {@link derivedSettingsSlug} 转换）。 */
export function derivedSettingsPath(dataDir: string, rawName: string): string {
  return derivedSettingsFile(dataDir, derivedSettingsSlug(rawName))
}

/** 读派生图的用户设置；没有 / 读不出 / 形状不对都回 `undefined`（用派生默认设置）。 */
export async function readDerivedSettings(
  dataDir: string,
  rawName: string,
): Promise<WorkflowSettings | undefined> {
  const file = derivedSettingsPath(dataDir, rawName)
  let text: string | null
  try {
    text = await readFileText(file)
  } catch {
    return undefined
  }
  if (text === null) return undefined
  try {
    return readSettings(JSON.parse(text))
  } catch {
    return undefined
  }
}

/**
 * 写派生图的用户设置（原子写）；目录按需创建。
 * 设置全是默认值（`undefined` / 空对象）时写一份 `{}`——读回同样是 `undefined`（用派生默认设置）。
 */
export async function saveDerivedSettings(
  dataDir: string,
  rawName: string,
  settings: WorkflowSettings | undefined,
): Promise<void> {
  const file = derivedSettingsPath(dataDir, rawName)
  await ensureDir(derivedSettingsDir(dataDir))
  const normalized = readSettings(settings ?? {}) ?? {}
  await writeFileAtomic(file, `${JSON.stringify(normalized, null, 2)}\n`)
}
