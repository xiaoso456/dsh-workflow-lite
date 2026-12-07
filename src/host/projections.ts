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

import { mkdir, readdir } from 'node:fs/promises'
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

/**
 * 投影格式版本：**2** 起 `steps` 带 `at`；**3** 修了归档任务的文件类步骤信号（缺 1.1/1.3/2.2 的旧投影作废重算）；**4** bash 重定向按 `cd` 前缀解析（`cd <任务目录>` 后 `cat > prd.md` 的 1.1 不再丢）（事件时间，甘特条据此给真实区间）。
 * 版本不符（含旧文件没有 `version` 字段）仍返回投影、标 `stale`——旧投影的 `steps` 缺 `at`，
 * 时间要重算，但 `steps` 本身是完整的（恢复实例要靠它推状态）。
 */
export const PROJECTION_VERSION = 4

/**
 * **步骤识别逻辑**的版本（与格式版本独立）：改了「哪一步做过」的判定（文件信号、命令信号、
 * 重定向解析、子代理派发…）就 +1。投影记下这个号，读回时不一致即作废重算——
 * 否则旧缓存永远被信任，改了识别逻辑等于没改（2026-12-07 的教训）。
 *
 * 历史：
 * - 1 起：归档任务的文件类信号按目录名兜底 + bash 重定向按 `cd` 前缀解析。
 */
export const SIGNALS_REV = 1

/** 一份派生图投影：版本 + 任务事实 + 游标 + 触发步骤 + 画好的图。 */
export interface DerivedProjection {
  /** 格式版本：写盘时由 `saveProjection` 补 {@link PROJECTION_VERSION}；读回的旧投影可能是旧值。 */
  version: number
  task: TaskFact
  cursor: ProjectionCursor
  steps: ShownStep[]
  document: WorkflowDocument
  /**
   * 写这份投影的**跟随会话**（owner）：版本不符要重算时用它，不能拿「打开图的那个会话」
   * 顶替——跨会话打开归档任务会把别的任务的步骤串进来（R1-1）。
   */
  session?: string
  /** 写这份投影时的步骤识别逻辑版本（{@link SIGNALS_REV}）；不一致 → 作废重算。 */
  signals?: number
  /** 写入时刻（ISO 8601）。 */
  savedAt: string
  /**
   * 旧格式投影（`version !== PROJECTION_VERSION`，含没有 `version` 字段）：`steps` 缺 `at`，
   * 时间要重算；`steps` 本身仍可用（步骤集合是完整的，恢复实例靠它推状态）。
   */
  stale?: true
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

/**
 * 有投影的任务 slug 集合（`run/list` 重启后按它把实例建回来）。
 * 读不出目录（第一次运行）回空集合。
 */
export async function listProjectionSlugs(dataDir: string): Promise<Set<string>> {
  try {
    const names = await readdir(join(dataDir, 'projections'))
    return new Set(
      names.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length)),
    )
  } catch {
    return new Set()
  }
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
 * 版本不符回带 `stale` 标记的投影：图与 `steps` 都仍可用，只是时间要重算。
 * 只校验最小的形状（版本 + document + cursor），字段细节由画布自己容错。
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
    // 版本不符（含旧文件没有 `version`）：**document 与 `steps` 仍可用**（图与步骤集合是完整的，
    // 恢复实例靠 `steps` 推状态），只是 `steps` 缺 `at`、给不了甘特条真实区间——标 `stale` 让
    // 调用方重算时间（R1-1：不能整份作废，否则跨会话打开归档任务会退回 phase 单步）。
    if (parsed.version !== PROJECTION_VERSION || parsed.signals !== SIGNALS_REV) {
      return { ...(parsed as DerivedProjection), stale: true }
    }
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

/**
 * 写一份投影（原子写：先写临时文件再 rename，读方不会读到半份）。
 * 版本号由这里补，调用方不用传。
 */
export async function saveProjection(
  dataDir: string,
  projection: Omit<DerivedProjection, 'version'>,
): Promise<void> {
  const target = projectionPath(dataDir, projection.task.taskRef)
  await mkdir(dirname(target), { recursive: true })
  await writeFileAtomic(
    target,
    JSON.stringify({ ...projection, version: PROJECTION_VERSION, signals: SIGNALS_REV }, null, 2),
  )
}
