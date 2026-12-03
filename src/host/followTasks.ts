/**
 * dsh-workflow-lite — 扫描工作区里的 SpecRune 任务，生成「跟随任务」的派生图条目。
 *
 * 派生图没有图文件，列表来源是**任务目录本身**：`.specrune/tasks/` 与 `.specrune/tasks/archive/`。
 * 归档任务一样扫得到（「归档后还能看」天然成立），任务删了图自然消失（不存在孤儿）。
 *
 * 跨项目靠 `ctx.workspaceRegistry.list()` 枚举工作区；服务不在且没给 `fallbackCwd` 时**不列**
 * （不拿宿主进程的 cwd 冒充会话工作区，不崩）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/followTasks
 */

import type { Dirent } from 'node:fs'
import { statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkflowEntry } from '../shared/types.ts'
import { FOLLOW_SOURCE, type TaskFact, workflowNameFor } from './deriveGraph.ts'
import { readWorkflowSteps, type WorkflowStep } from './workflowSteps.ts'

/** 一个被跟随的任务：图名 + 任务事实 + 步骤表。 */
export interface FollowTask {
  /** 派生图的图名（标题清洗后，冲突加目录名后缀）。 */
  name: string
  fact: TaskFact
  /** `workflow.md` 的步骤（空 = 任务工作流没有步骤）。 */
  steps: WorkflowStep[]
  nodeCount: number
  /** `task.json` 的修改时间（列表「最近修改」用）。 */
  updatedAt: number
  archived: boolean
  /** 任务所在工作区（绝对路径）。 */
  workspace: string
}

export interface FollowIndex {
  tasks: FollowTask[]
  byName: Map<string, FollowTask>
}

/** 派生图的读取面：每次现场扫（派生数据不缓存，任务数上百时再按 mtime 优化）。 */
export interface FollowPort {
  /**
   * 扫一遍派生图；`reserved` 给定时用它当已占用的文件图名（省一次目录读）。
   * `cwd` 给定时作为 `workspaceRegistry` 缺失时的兜底工作区（调用方会话的 cwd）——
   * 否则 registry 为空时派生图列表会整页空掉。
   */
  index(reserved?: Iterable<string>, cwd?: string): Promise<FollowIndex>
}

/** 读取面的装配选项。 */
export interface FollowPortOptions {
  /** `workspaceRegistry` 不在时用哪个目录（不给 = 不列，不拿宿主 cwd 冒充会话工作区）。 */
  fallbackCwd?: () => string | undefined
  /** 已有文件图的名字：派生图名要避开它们（否则同名条目互相遮蔽）。 */
  reserved?: () => Promise<Iterable<string>>
}

/** 造一个读取面。 */
export function createFollowPort(ctx: Context, options: FollowPortOptions = {}): FollowPort {
  return {
    index: async (reserved, cwd) => {
      const names =
        reserved ?? (options.reserved === undefined ? undefined : await options.reserved())
      return listFollowTasks(ctx, cwd ?? options.fallbackCwd?.(), {
        ...(names === undefined ? {} : { reserved: names }),
      })
    },
  }
}

/** `workspaceRegistry` 的最小面（服务不在时返回 `undefined`）。 */
interface WorkspaceRegistryLike {
  list(): readonly { path?: unknown }[]
}

const isDirectoryEntry = (entry: { isDirectory(): boolean }): boolean => entry.isDirectory()

/** 一个任务目录：读 task.json 与 mtime；读不出 title 时退回目录名。 */
async function readTask(
  workspace: string,
  taskRef: string,
  fallbackTitle: string,
): Promise<{ title: string; status: string; updatedAt: number } | null> {
  const taskDir = join(workspace, ...taskRef.split('/'))
  try {
    const [raw, info] = await Promise.all([
      readFile(join(taskDir, 'task.json'), 'utf8'),
      stat(join(taskDir, 'task.json')),
    ])
    const data = JSON.parse(raw) as Record<string, unknown>
    const title =
      typeof data.title === 'string' && data.title.trim() !== '' ? data.title : fallbackTitle
    const status = typeof data.status === 'string' ? data.status : ''
    return { title, status, updatedAt: info.mtimeMs }
  } catch {
    // 任务目录在、task.json 坏了：仍然列出来（标题用目录名），修好之前也能看。
    try {
      const info = await stat(taskDir)
      return { title: fallbackTitle, status: '', updatedAt: info.mtimeMs }
    } catch {
      return null
    }
  }
}

const PHASES: Record<string, TaskFact['phase']> = {
  planning: 'plan',
  in_progress: 'execute',
  completed: 'finish',
}

/** 工作区里的任务目录：活跃的 `tasks/*` + 归档的 `tasks/archive/<YYYY-MM>/*`。 */
async function scanWorkspace(workspace: string): Promise<
  {
    dir: string
    taskRef: string
    archived: boolean
    title: string
    status: string
    updatedAt: number
  }[]
> {
  const found: {
    dir: string
    taskRef: string
    archived: boolean
    title: string
    status: string
    updatedAt: number
  }[] = []
  const tasksRoot = join(workspace, '.specrune', 'tasks')
  let entries: Dirent[]
  try {
    entries = await readdir(tasksRoot, { withFileTypes: true })
  } catch {
    return found
  }
  // task.json 并发读：475 个串行读要几百毫秒，并发读只要几十毫秒（列表/打开图都会用到）。
  const pending: { dir: string; taskRef: string; archived: boolean }[] = []
  for (const entry of entries) {
    if (!isDirectoryEntry(entry)) continue
    if (entry.name === 'archive') {
      const archiveRoot = join(tasksRoot, 'archive')
      let months: Dirent[]
      try {
        months = await readdir(archiveRoot, { withFileTypes: true })
      } catch {
        continue
      }
      for (const month of months) {
        if (!isDirectoryEntry(month)) continue
        let archivedEntries: Dirent[]
        try {
          archivedEntries = await readdir(join(archiveRoot, month.name), { withFileTypes: true })
        } catch {
          continue
        }
        for (const task of archivedEntries) {
          if (!isDirectoryEntry(task)) continue
          pending.push({
            dir: task.name,
            taskRef: `.specrune/tasks/archive/${month.name}/${task.name}`,
            archived: true,
          })
        }
      }
      continue
    }
    pending.push({ dir: entry.name, taskRef: `.specrune/tasks/${entry.name}`, archived: false })
  }
  const metas = await Promise.all(
    pending.map((item) => readTask(workspace, item.taskRef, item.dir)),
  )
  for (let index = 0; index < pending.length; index += 1) {
    const meta = metas[index]
    const item = pending[index]
    if (meta === null || item === undefined) continue
    found.push({ ...item, ...meta })
  }
  return found
}

/** 工作区列表：registry 在就用它；不在时用调用方给的 fallback，没有就不列。 */
function workspacePaths(ctx: Context, fallbackCwd: string | undefined): string[] {
  const registry = ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined
  const paths: string[] = []
  if (registry !== undefined && typeof registry.list === 'function') {
    try {
      for (const workspace of registry.list()) {
        // DSH 不同版本的工作区字段名：`path`（2.0 之前）/ `root` / `dir`——都认。
        const candidate =
          (workspace as { path?: unknown; root?: unknown; dir?: unknown } | undefined)?.path ??
          (workspace as { root?: unknown } | undefined)?.root ??
          (workspace as { dir?: unknown } | undefined)?.dir
        if (typeof candidate === 'string' && candidate !== '') paths.push(candidate)
      }
    } catch {
      /* 服务坏了就退回当前工作区 */
    }
  }
  if (paths.length === 0 && fallbackCwd !== undefined && fallbackCwd !== '') {
    paths.push(fallbackCwd)
  }
  return [...new Set(paths)]
}

/**
 * 扫描全部工作区的任务，按标题分配图名（同标题加任务目录名后缀）。
 *
 * @param ctx - 插件上下文（读 `workspaceRegistry`）。
 * @param fallbackCwd - registry 不在时用哪个目录（通常是当前会话的工作区）。
 */
/** 扫描缓存：`graph/list` 每次扫 475 个 task.json + workflow.md，轮询时累积会把 host 打爆。 */
const scanCache = new Map<string, { at: number; mtime: number; found: ScanEntry[] }>()
/** 兜底 TTL：目录 mtime 没变时最多这么久重扫一次（新任务主要靠 mtime 失效立刻可见）。 */
const SCAN_CACHE_TTL_MS = 30_000

/** `.specrune/tasks` 目录的 mtime（新任务 / 归档都会改它）；读不到回 0（视为总变）。 */
function tasksRootMtime(workspace: string): number {
  try {
    return statSync(join(workspace, '.specrune', 'tasks')).mtimeMs
  } catch {
    return 0
  }
}

type ScanEntry = Awaited<ReturnType<typeof scanWorkspace>>[number]

/** 清扫描缓存（测试用；生产靠目录 mtime + 30 秒兜底）。 */
export function clearScanCache(): void {
  scanCache.clear()
}

export async function listFollowTasks(
  ctx: Context,
  fallbackCwd?: string,
  options: { reserved?: Iterable<string> } = {},
): Promise<FollowIndex> {
  const tasks: FollowTask[] = []
  // 文件图的名字先占住：派生图名与文件图同名会让 `graph/load` 被文件图遮蔽。
  const taken = new Set([...(options.reserved ?? [])].map((name) => name.toLowerCase()))
  for (const workspace of workspacePaths(ctx, fallbackCwd)) {
    const steps = await readWorkflowSteps(workspace)
    const cached = scanCache.get(workspace)
    const mtime = tasksRootMtime(workspace)
    // 目录 mtime 变了（新任务 / 归档）立刻重扫，不靠 TTL 等 5 分钟（R1-4）。
    const fresh =
      cached !== undefined && cached.mtime === mtime && Date.now() - cached.at < SCAN_CACHE_TTL_MS
    const found = fresh ? cached.found : await scanWorkspace(workspace)
    if (!fresh) scanCache.set(workspace, { at: Date.now(), mtime, found })
    // 活跃在前、归档在后；同一类按目录名。
    found.sort((a, b) => Number(a.archived) - Number(b.archived) || a.dir.localeCompare(b.dir))
    for (const item of found) {
      const fact: TaskFact = {
        taskRef: item.taskRef,
        taskDir: join(workspace, ...item.taskRef.split('/')),
        repoRoot: workspace,
        title: item.title,
        status: item.status,
        phase: PHASES[item.status] ?? 'plan',
        stale: false,
      }
      const name = workflowNameFor(fact, taken)
      taken.add(name)
      tasks.push({
        name,
        fact,
        steps,
        nodeCount: steps.length,
        updatedAt: item.updatedAt,
        archived: item.archived,
        workspace,
      })
    }
  }
  return { tasks, byName: new Map(tasks.map((task) => [task.name, task])) }
}

/**
 * 派生图条目 → 列表线格式（`source` / `workspace` / `status` / `running` 是新增字段）。
 *
 * `nodeCount` 是**图里实际画出来的步骤数**（由调用方按派生实例或阶段回退算），
 * 不是 `workflow.md` 的步骤总数：派生图只画已触发的步骤（R1-2）。
 *
 * `running` 只给「有实例会话」的图：没有实例时留空，界面据此把暂停 / 继续都禁用。
 */
export function followEntry(
  task: FollowTask,
  nodeCount: number = task.nodeCount,
  running?: boolean,
): WorkflowEntry {
  return {
    name: task.name,
    nodeCount,
    updatedAt: task.updatedAt,
    runState: true,
    source: FOLLOW_SOURCE,
    workspace: task.workspace,
    status: task.fact.status,
    ...(running === undefined ? {} : { running }),
  }
}
