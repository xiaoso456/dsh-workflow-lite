/**
 * dsh-workflow-lite — 派生实例：跟随 SpecRune 任务的运行状态，**只存在进程内存里**。
 *
 * 派生图是任务的投影，实例也只是「这个任务推进到哪一步」的投影：图能由 `deriveDocument`
 * 现场生成，状态能由会话事件与任务阶段重建。所以它不写 `runs/<id>/graph.json`（图副本）、
 * 不写 `state.yaml`（`.workflow-lite/.gitignore` 也就不会被创建），也不进 `instances.json`——
 * 重启后由 `host/specruneTask.ts` 重新 ensure、按当前 step/phase 重建
 * （req:plugins/dsh-plugin-conventions#derived-not-persisted）。
 *
 * 实例 id 由图名确定性推导：重启后同一个任务还是同一个 id，画布记住的实例 id 仍能命中。
 * 派生实例**不占** `index.current[session]`：工具的 `resume` / `state` 不给实例 id 时
 * 永远落不到它上面（派生图不可执行）。
 *
 * @module @xiaoso/dsh-workflow-lite/host/runs/derived
 */

import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isResource, isStep } from '../../shared/model.ts'
import {
  type InstanceSummary,
  type InstanceView,
  initialRunState,
  isoNow,
  type NodeRunState,
  progressOf,
  type RunState,
  statusFields,
} from '../../shared/runState.ts'
import type { WorkflowDocument } from '../../shared/types.ts'
import type { DerivedSource } from './derivedFiles.ts'
import { NODE_EVENT, type StatePatch } from './runProgress.ts'

/** 一个派生实例：图、状态、归属会话都在内存里。 */
export interface DerivedInstance {
  id: string
  workflow: string
  /** 第一次跟随它的会话（暂停 / 继续落在这里）。 */
  session?: string
  /**
   * 从投影恢复的历史实例（`run/list` 重启后建回来）：**没有正在跟随的会话**。
   * 暂停 / 继续对它没有意义——`follow/control` 会拒绝，别去停「打开列表的那个会话」。
   */
  restored?: true
  cwd?: string
  createdAt: number
  document: WorkflowDocument
  state: RunState
}

/** 图名 → 稳定 id（重启后同一个任务还是同一个 id）。 */
export function derivedId(workflow: string): string {
  return `derived-${createHash('sha256').update(workflow).digest('hex').slice(0, 8)}`
}

/** 一个派生实例的读取源（图 + 工作区）；`run/file`、`run/latest` 用。 */
function sourceOfInstance(instance: DerivedInstance): DerivedSource {
  return {
    document: instance.document,
    ...(instance.cwd === undefined ? {} : { cwd: instance.cwd }),
  }
}

/** 派生实例表：进程内，不落盘。 */
export class DerivedRuns {
  private readonly instances = new Map<string, DerivedInstance>()

  /** 确保这个图有一个实例（同图复用；重启后重新建，状态按接下来的 patch 重建）。 */
  ensure(input: {
    workflow: string
    document: WorkflowDocument
    session?: string
    cwd?: string
    restored?: true
  }): DerivedInstance {
    const id = derivedId(input.workflow)
    const existing = this.instances.get(id)
    if (existing !== undefined) {
      // 图结构只随任务与 workflow.md 变；每次 ensure 用最新生成结果（内存里，不算副本）。
      existing.document = input.document
      // 图可能增长（已触发的步骤变多）或变化（phase 推进）：state 的步骤集合跟着图走，
      // 新步骤从 pending 起、图里没有的步骤删掉。否则 `apply` 只更新图内节点时，
      // 新出现的步骤永远拿不到状态，`run/load` 的步数也会与图对不上。
      const ids = new Set(input.document.nodes.filter(isStep).map((node) => node.id))
      const before = Object.keys(existing.state.nodes).join('|')
      for (const key of Object.keys(existing.state.nodes)) {
        if (!ids.has(key)) delete existing.state.nodes[key]
      }
      for (const key of ids) {
        if (existing.state.nodes[key] === undefined) {
          existing.state.nodes[key] = { status: 'pending' }
        }
      }
      // 图增长了（新步骤出现）：详情列表要看到更新（P1-7 / R1-5）。
      if (Object.keys(existing.state.nodes).join('|') !== before) {
        existing.state.updatedAt = isoNow()
      }
      if (existing.session === undefined && input.session !== undefined) {
        existing.session = input.session
      }
      // 真有人跟上了（不是从投影恢复）：清掉标记，暂停 / 继续恢复正常（R12）。
      if (input.restored !== true) delete existing.restored
      return existing
    }
    const steps = input.document.nodes.filter(isStep).map((node) => node.id)
    const instance: DerivedInstance = {
      id,
      workflow: input.workflow,
      ...(input.session === undefined ? {} : { session: input.session }),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      ...(input.restored === true ? { restored: true as const } : {}),
      createdAt: Date.now(),
      document: input.document,
      state: initialRunState({
        instance: id,
        workflow: input.workflow,
        plan: '',
        graph: '',
        mode: 'auto',
        now: isoNow(),
        steps,
      }),
    }
    this.instances.set(id, instance)
    return instance
  }

  /**
   * 认领这个图的 owner 会话（已有 owner 就不动）：viewer 先建实例、owner 后到且图没变时，
   * `ensure` 不会重写实例，必须单独补这一步（R1-1）。
   */
  claimSession(workflow: string, session: string): void {
    const instance = this.byWorkflow(workflow)
    if (instance === undefined) return
    if (instance.session === undefined) instance.session = session
    // 真有人认领了（owner 的 `ensureDerived`）：清掉「从投影恢复」的标记，暂停 / 继续恢复正常（R12）。
    // 这条路径不走 `ensure`——图没变时 `ensureDerived` 会跳过 `ensure`，只 `claimSession`。
    delete instance.restored
  }

  /** 这个图当前的图结构（没有实例回 `undefined`）；用来判断图有没有变，不必重算整份实例。 */
  documentOf(workflow: string): WorkflowDocument | undefined {
    return this.byWorkflow(workflow)?.document
  }

  /** 这个派生实例的图与工作区（`run/file` 等读文件用；不建完整视图、不碰磁盘）。 */
  sourceOf(id: string): DerivedSource | undefined {
    const instance = this.instances.get(id)
    return instance === undefined ? undefined : sourceOfInstance(instance)
  }

  /** 这个图名当前的派生实例（`run/latest` 按图名找它）；没有回 `undefined`。 */
  sourceOfWorkflow(workflow: string): { id: string; source: DerivedSource } | undefined {
    const instance = this.byWorkflow(workflow)
    return instance === undefined
      ? undefined
      : { id: instance.id, source: sourceOfInstance(instance) }
  }

  /**
   * 按图名应用一次状态改动（内存）。实例不存在回 `false`。
   *
   * 与普通实例的 `RunProgress.applyPatch` 同源：`statusFields()` 补 `round` / `startedAt` /
   * `finishedAt`，并**合成流水**（`start` → `done`/`failed`）——派生实例没有磁盘状态文件，
   * 画布已走边、甘特条、时间轴、`runCursor` 都要靠这些（P0-2）。
   */
  apply(workflow: string, patch: StatePatch): boolean {
    const instance = this.byWorkflow(workflow)
    if (instance === undefined) return false
    const now = isoNow()
    const previous = instance.state.updatedAt
    let changed = false
    if (patch.status !== undefined && patch.status !== instance.state.status) {
      instance.state.status = patch.status
      changed = true
    }
    if (patch.note !== undefined) {
      if (patch.note === '') delete instance.state.note
      else instance.state.note = patch.note
    }
    for (const [id, nodePatch] of Object.entries(patch.nodes ?? {})) {
      // 只更新图里有的步骤：patch 的步骤表可能比当前图宽（图只画已触发的步骤），
      // 往 state 里写图外节点会让 `run/load` 的步骤数与图对不上。
      const current = instance.state.nodes[id]
      if (current === undefined) continue
      const next: NodeRunState = { ...current }
      if (nodePatch.status !== undefined && nodePatch.status !== current.status) {
        changed = true
        // 事件时间（epoch 毫秒）：派生实例的步骤由 `followPatch` 一次性写入，用触发它的会话事件
        // 时间当区间；没有 `at`（旧投影 / 现场建实例）回退 `now`，与之前的 `now` 一致。
        const atIso = nodePatch.at === undefined ? now : new Date(nodePatch.at).toISOString()
        const fromIso =
          nodePatch.from === undefined ? atIso : new Date(nodePatch.from).toISOString()
        const fields = statusFields(current, nodePatch.status, atIso)
        const record = next as unknown as Record<string, unknown>
        for (const [key, value] of Object.entries(fields)) {
          if (value === null) delete record[key]
          else record[key] = value
        }
        // 派生实例没有更早的历史：done/failed 缺 startedAt 时用区间起点补，甘特才有宽度。
        // 没有 `from` 时退回上一状态时间（与改动前一致），不让旧投影的段退化成零宽。
        if (
          (nodePatch.status === 'done' || nodePatch.status === 'failed') &&
          next.startedAt === undefined
        ) {
          next.startedAt = nodePatch.from === undefined ? previous : fromIso
        }
        // 合成流水：running 只写一条 start（别和 NODE_EVENT 的 start 重复，R1-7）；
        // 其他状态先 start（时间取 startedAt / 区间起点），再结果事件（时间取本步事件时间）。
        if (nodePatch.status === 'running') {
          instance.state.log.push({
            at: next.startedAt ?? fromIso,
            node: id,
            event: 'start',
            ...(next.round === undefined ? {} : { round: next.round }),
          })
        } else {
          instance.state.log.push({
            at: next.startedAt ?? fromIso,
            node: id,
            event: 'start',
            ...(next.round === undefined ? {} : { round: next.round }),
          })
          instance.state.log.push({
            at: atIso,
            node: id,
            event: NODE_EVENT[nodePatch.status],
            ...(next.round === undefined ? {} : { round: next.round }),
            ...(nodePatch.status === 'done' && next.verdict !== undefined
              ? { verdict: next.verdict }
              : {}),
          })
        }
      }
      for (const key of ['summary', 'verdict', 'error', 'by'] as const) {
        const value = nodePatch[key]
        if (value === undefined) continue
        if (value.trim() === '') delete next[key]
        else next[key] = value
        changed = true
      }
      instance.state.nodes[id] = next
    }
    // `updatedAt` 取本批事件时间的最大值（不是 `now`）：`runSpans` 非 live 时用它当横轴右端，
    // 用 `now` 会把「任务耗时」算成「从首个事件到打开实例」的墙钟时间（R1-1）。
    let latestAt = 0
    for (const nodePatch of Object.values(patch.nodes ?? {})) {
      if (nodePatch.at !== undefined && nodePatch.at > latestAt) latestAt = nodePatch.at
    }
    // 状态没变：不重复写合成流水（viewer 与 owner 都会 apply 同一份 patch）。但**时间要修正**：
    // 旧实例是甘特条改动前 apply 的（`startedAt`/`finishedAt` 都是当时的 `now`），重启后状态
    // 全是 done、`changed` 恒假，时间就永远停在旧值——甘特条一根长条、耗时算成「到那一刻」（R2-1）。
    if (!changed) {
      fixTimes(instance.state, patch)
      if (latestAt > 0) instance.state.updatedAt = new Date(latestAt).toISOString()
      return true
    }
    instance.state.updatedAt = latestAt > 0 ? new Date(latestAt).toISOString() : now
    return true
  }

  /** 实例详情（画布 `run/load` 用）；不在时 `undefined`。 */
  view(id: string): InstanceView | undefined {
    const instance = this.instances.get(id)
    if (instance === undefined) return undefined
    const progress = progressOf(instance.state)
    const summary: InstanceSummary = {
      id: instance.id,
      workflow: instance.workflow,
      planId: '',
      mode: 'auto',
      ...(instance.cwd === undefined ? {} : { cwd: instance.cwd }),
      ...(instance.session === undefined ? {} : { session: instance.session }),
      tracked: true,
      // 派生实例的 `createdAt` 是**实例创建时刻**（内存里刚建），不是任务开始时刻：
      // 实例页的横轴右端与「耗时」会拿它兜底（`runSpans`），用创建时刻会把耗时算成
      // 「从首个事件到打开实例」的墙钟时间（R1-1）。有步骤时间就用最早的那个。
      createdAt: earliestStartedAt(instance) ?? instance.createdAt,
      // 从投影恢复的历史快照：状态是 `running` 也只是当时的样子（横轴别拉到打开实例的时刻）。
      ...(instance.restored === true ? { restored: true as const } : {}),
      current: false,
      status: instance.state.status,
      done: progress.done,
      total: progress.total,
      updatedAt: instance.state.updatedAt,
    }
    return {
      summary,
      document: instance.document,
      state: instance.state,
      issues: [],
      mtime: Date.now(),
      files: this.files(instance),
      answers: {},
    }
  }

  /** 实例列表（`run/list` 追加）；`all` 为假时只列这个会话的。 */
  list(session: string | undefined, all: boolean): InstanceSummary[] {
    const rows: InstanceSummary[] = []
    for (const instance of this.instances.values()) {
      // 无主实例（从投影恢复的旧实例）不过滤：它不属于任何会话，谁都该看得见。
      if (
        !all &&
        session !== undefined &&
        instance.session !== undefined &&
        instance.session !== session
      ) {
        continue
      }
      const view = this.view(instance.id)
      if (view !== undefined) rows.push(view.summary)
    }
    return rows
  }

  /** 这张图的实例属于哪个会话（暂停 / 继续落在它上面）。 */
  sessionOf(workflow: string): string | undefined {
    return this.byWorkflow(workflow)?.session
  }

  /** 这张图的实例是不是「从投影恢复的历史实例」（`follow/control` 据此拒绝暂停 / 继续）。 */
  restoredOf(workflow: string): boolean {
    return this.byWorkflow(workflow)?.restored === true
  }

  /** 这个 id 是不是派生实例（`run/save` / `run/delete` 拒绝用）。 */
  has(id: string): boolean {
    return this.instances.has(id)
  }

  /** 按实例 id 删（`run/delete` 用；派生实例只在内存里）。 */
  removeById(id: string): boolean {
    return this.instances.delete(id)
  }

  /** 任务没了：实例跟着消失（内存里删掉即可）。 */
  remove(workflow: string): void {
    const instance = this.byWorkflow(workflow)
    if (instance !== undefined) this.instances.delete(instance.id)
  }

  private byWorkflow(workflow: string): DerivedInstance | undefined {
    return this.instances.get(derivedId(workflow))
  }

  /** 资源里的文件 / 文件夹在不在（派生图没有磁盘路径映射，绝对路径直接用）。 */
  private files(instance: DerivedInstance): Record<string, (boolean | null)[]> {
    const files: Record<string, (boolean | null)[]> = {}
    for (const node of instance.document.nodes) {
      if (!isResource(node)) continue
      files[node.id] = node.data.items.map((item) => {
        if (item.kind !== 'file' && item.kind !== 'folder') return null
        const full =
          isAbsolute(item.value) || instance.cwd === undefined
            ? item.value
            : join(instance.cwd, item.value)
        try {
          const info = statSync(full)
          return item.kind === 'folder' ? info.isDirectory() : info.isFile()
        } catch {
          return false
        }
      })
    }
    return files
  }
}

/** 实例里最早的步骤开始时间（epoch 毫秒）；没有回 `undefined`。 */
function earliestStartedAt(instance: DerivedInstance): number | undefined {
  let earliest: number | undefined
  for (const node of Object.values(instance.state.nodes)) {
    if (node.startedAt === undefined) continue
    const at = Date.parse(node.startedAt)
    if (Number.isNaN(at)) continue
    if (earliest === undefined || at < earliest) earliest = at
  }
  return earliest
}

/**
 * 把旧实例的步骤时间按事件时间修正一次（幂等）：只修**已经结束**（`done`/`failed`）的节点，
 * 只修**最后一组**流水（最后一个 `start` 到最后一个结果），历史轮次不动（R1-2）。
 *
 * 不碰 `running`：它的 `finishedAt` 本来就不该有，`startedAt` 是真实开始时间——正常执行中
 * `changed === false` 每轮都会发生，无条件写会把运行中的步骤标成「已结束」（R1-1）。
 *
 * @returns 有没有改到什么。
 */
function fixTimes(state: RunState, patch: StatePatch): boolean {
  let fixed = false
  for (const [id, nodePatch] of Object.entries(patch.nodes ?? {})) {
    if (nodePatch.at === undefined) continue
    if (nodePatch.status !== 'done' && nodePatch.status !== 'failed') continue
    const node = state.nodes[id]
    if (node === undefined) continue
    if (node.status !== 'done' && node.status !== 'failed') continue
    const at = new Date(nodePatch.at).toISOString()
    const from = new Date(nodePatch.from ?? nodePatch.at).toISOString()
    if (node.finishedAt !== at) {
      node.finishedAt = at
      fixed = true
    }
    // `startedAt` 也按事件时间写：旧实例是当时 apply 的「上一状态时间」（可能比事件时间早很多），
    // 留着会让同页的「从 01:47 开始 · 耗时 2h21m」和甘特条的 85s 自相矛盾（R2-2）。
    // 只对 `done`/`failed` 写（`running` 已被上面的过滤挡掉），不影响 R1-1。
    if (node.startedAt !== from) {
      node.startedAt = from
      fixed = true
    }
    if (fixLastRound(state.log, id, from, at)) fixed = true
  }
  return fixed
}

/** 只改这个节点**最后一组**流水的时间（最后一个 `start` 到最后一个结果）；没有 `start` 就跳过。 */
function fixLastRound(log: RunState['log'], id: string, from: string, at: string): boolean {
  let startIndex = -1
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index]
    if (entry?.node === id && entry.event === 'start') {
      startIndex = index
      break
    }
  }
  if (startIndex < 0) return false
  let fixed = false
  for (let index = startIndex; index < log.length; index += 1) {
    const entry = log[index]
    if (entry === undefined || entry.node !== id) continue
    const next = entry.event === 'start' ? from : at
    if (entry.at !== next) {
      entry.at = next
      fixed = true
    }
  }
  return fixed
}
