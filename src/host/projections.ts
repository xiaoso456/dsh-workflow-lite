/**
 * dsh-workflow-lite — 派生图的**投影缓存**（事件溯源 projection + tracking record）。
 *
 * `specruneTask.ensure` 每轮 assemble 已经把「读会话 → 画图」算完了（5500 事件、几秒）；把结果和
 * 游标（主会话最后事件的 seq/time）存成 `dataDir/projections/<slug>.json`，`graph/load` 打开历史
 * 派生图时直接读它——**不调 `readSession`**，秒开（J）。
 *
 * 投影是**只读缓存**：可删、自动重建；坏了按「没有投影」回退（phase 第一步）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/projections
 */

import { mkdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { WorkflowDocument } from '../shared/types.ts'
import type { ShownStep, TaskFact } from './deriveGraph.ts'
import { readFileText, writeFileAtomic } from './store/atomic.ts'

/** 游标：生产方（ensure）处理到的主会话事件位置。 */
export interface ProjectionCursor {
  /** 主会话最后事件的 `seq`（旧适配器没有 seq 时用事件条数）。 */
  seq: number
  /** 主会话最后事件的 `time`（epoch 毫秒）。 */
  time: number
}

/** 一份派生图投影：任务事实 + 游标 + 触发步骤 + 画好的图。 */
export interface DerivedProjection {
  task: TaskFact
  cursor: ProjectionCursor
  steps: ShownStep[]
  document: WorkflowDocument
  /** 写入时刻（ISO 8601）。 */
  savedAt: string
}

/**
 * `taskRef` 归一成文件名：去掉 `.specrune/tasks/` 前缀（含 `archive/<YYYY-MM>/`），`/` → `-`。
 * 归档任务与活跃任务同名时不再共用文件（`archive-2026-12-12-03-x` vs `12-03-x`）。
 */
export function projectionSlug(taskRef: string): string {
  const match = /(?:^|\/)\.specrune\/tasks\/(.+)$/u.exec(taskRef)
  const rel = match === null ? taskRef : (match[1] as string)
  const slug = rel.replace(/[\\/]+/gu, '-').replace(/^-+|-+$/gu, '')
  return slug === '' ? 'task' : slug
}

/** 旧版文件名（只取最后一段）：读不到新 slug 时回退它（兼容旧文件）。 */
function legacySlug(taskRef: string): string {
  return basename(taskRef) || 'task'
}

/** 投影文件路径：`dataDir/projections/<slug>.json`。 */
export function projectionPath(dataDir: string, taskRef: string): string {
  return join(dataDir, 'projections', `${projectionSlug(taskRef)}.json`)
}

/**
 * 读一份投影；没有 / 读不出 / 形状不对都回 `null`（调用方按「没有投影」回退）。
 * 只校验最小的形状（document + cursor），字段细节由画布自己容错。
 */
async function readProjectionAt(dataDir: string, slug: string): Promise<DerivedProjection | null> {
  try {
    const text = await readFileText(join(dataDir, 'projections', `${slug}.json`))
    if (text === null) return null
    const parsed = JSON.parse(text) as Partial<DerivedProjection> | null
    if (typeof parsed !== 'object' || parsed === null) return null
    if (typeof parsed.document !== 'object' || parsed.document === null) return null
    if (!Array.isArray(parsed.document.nodes) || !Array.isArray(parsed.document.edges)) return null
    if (typeof parsed.cursor !== 'object' || parsed.cursor === null) return null
    if (typeof parsed.cursor.seq !== 'number' || typeof parsed.cursor.time !== 'number') return null
    if (!Array.isArray(parsed.steps)) return null
    return parsed as DerivedProjection
  } catch {
    return null
  }
}

/** 读投影：先试新 slug，读不到回退旧 basename（旧文件仍可秒开）。 */
export async function readProjection(
  dataDir: string,
  taskRef: string,
): Promise<DerivedProjection | null> {
  const slug = projectionSlug(taskRef)
  const found = await readProjectionAt(dataDir, slug)
  if (found !== null) return found
  const legacy = legacySlug(taskRef)
  if (legacy === slug) return null
  return readProjectionAt(dataDir, legacy)
}

/** 写一份投影（原子写：先写临时文件再 rename，读方不会读到半份）。 */
export async function saveProjection(
  dataDir: string,
  projection: DerivedProjection,
): Promise<void> {
  const target = projectionPath(dataDir, projection.task.taskRef)
  await mkdir(dirname(target), { recursive: true })
  await writeFileAtomic(target, JSON.stringify(projection, null, 2))
}
