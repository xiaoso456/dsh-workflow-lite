/**
 * dsh-workflow-lite — `graph/*`：工作流图与节点模板的增删改查、版本。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/graph
 */

import { isStepColor } from '../../shared/appearance.ts'
import type { MemoryVersionEntry } from '../../shared/memoryLib.ts'
import { isStep, normalizeDocument, readNodeData as readDataFields } from '../../shared/model.ts'
import { memoryRefs } from '../../shared/presets.ts'
import type { NodeData } from '../../shared/types.ts'
import type { GraphLoadResponse } from '../../shared/wire/graph.ts'
import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import {
  assertGraphShape,
  deriveDocument,
  resolveSteps,
  withDerivedSettings,
} from '../deriveGraph.ts'
import { followEntry } from '../followTasks.ts'
import { readProjection } from '../projections.ts'
import {
  derivedSettingsPath,
  readDerivedSettings,
  saveDerivedSettings,
} from '../store/derivedSettings.ts'
import { applyLayout, layoutOf, readLayout, saveLayout } from '../store/layouts.ts'
import { hasMemory } from '../store/memories.ts'
import { saveMemoryVersion } from '../store/memoryVersions.ts'
import { mapWriteFailure, problemsToWarnings } from '../store/repoResult.ts'
import type { LoadResult } from '../store/repoWorkflows.ts'
import { readTriggeredSteps } from '../workflowSteps.ts'
import {
  asRecord,
  fail,
  failFrom,
  ok,
  optionalString,
  type RpcDeps,
  type RpcResult,
  requireString,
  requireVersion,
} from './shared.ts'

/**
 * 把线上来的 `data` 形状归一成节点的 `data` 本体：只认 `label` / `prompt` / `output`。
 *
 * `prompt` 缺省当**空串**：空 prompt 是编译级问题（由图上的校验面板去说），
 * 不该在这里被拦成"参数不合法"——那会把"内容还没写完的模板"变成"建不出来"。
 */
function readNodeData(value: unknown): NodeData {
  const input = value === undefined || value === null ? {} : asRecord(value)
  const data = readDataFields(input)
  if (data.label === '') delete data.label
  if (data.description === '') delete data.description
  return { ...data, prompt: data.prompt ?? '' }
}

/** 连同工作流版本一起存：它现在引用的每条记忆各存一份（内容没变的跳过，不在库里的不存）。 */
async function saveWorkflowMemories(
  deps: RpcDeps,
  name: string,
  note: string,
): Promise<{ id: string; version: MemoryVersionEntry | null; error?: string }[]> {
  const load = await deps.repository.load(name)
  if (load.document === null) return []
  const results: { id: string; version: MemoryVersionEntry | null; error?: string }[] = []
  for (const id of memoryRefs(load.document)) {
    if (!(await hasMemory(deps.dataDir(), id))) continue
    const saved = await saveMemoryVersion(deps.dataDir(), id, note, { skipSame: true })
    results.push(
      saved.ok ? { id, version: saved.result } : { id, version: null, error: saved.error.message },
    )
  }
  return results
}

/**
 * 派生图实例所属会话的 agent 在不在跑；没有实例、会话不在、宿主没有会话服务都算「不知道」
 * （`undefined`：界面据此把暂停 / 继续都禁用，不误点）。
 */
/** 会话的工作目录（派生图列表的兜底工作区）；读不到回 `undefined`。 */
async function sessionCwd(deps: RpcDeps, session: string | undefined): Promise<string | undefined> {
  if (session === undefined) return undefined
  try {
    const snapshot = await deps.sessionQuery?.()?.readSession(session)
    const cwd = (snapshot as { session?: { cwd?: unknown } } | undefined)?.session?.cwd
    return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
  } catch {
    return undefined
  }
}

async function sessionRunning(deps: RpcDeps, workflow: string): Promise<boolean | undefined> {
  const session = deps.derived.sessionOf(workflow)
  if (session === undefined) return undefined
  try {
    return await deps.sessions.running(session)
  } catch {
    return undefined
  }
}

export async function dispatchGraph(
  deps: RpcDeps,
  endpoint: Extract<WorkflowLiteEndpoint, `graph/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  switch (endpoint) {
    case 'graph/list': {
      const input = asRecord(payload)
      const session = optionalString(input, 'session')
      // 调用方带了 cwd 就别再读会话（DSH 的 readSession 全量 5500 事件，R1-5）。
      const cwd = optionalString(input, 'cwd') ?? (await sessionCwd(deps, session))
      const list = await deps.repository.list()
      // 派生图是**追加**，不是替换：文件图的代码路径一行不改。
      // `workspaceRegistry` 缺失/为空时用调用方会话的 cwd 兜底——否则派生图列表整页空。
      const follow = await deps.follow.index(
        list.workflows.map((entry) => entry.name),
        cwd,
      )
      // 派生图的步数按**实际画出来的图**给（有实例用实例的图，否则只画有证据的步骤），
      // 不用 workflow.md 的步骤总数——否则列表显示 14 步、打开只有 4 步（R1-2）。
      // 列表步数：有实例用实例图；没有实例时按 phase 回退（不逐任务读会话）。
      // 475 个历史任务每个 `readTriggeredSteps` 要解析一遍会话（5500 事件），串行也要十几秒，
      // 客户端 RPC 等不到（2026-12-03 `catalog=null`）；精确步数在打开图建实例后给出。
      // running 只对有实例的任务读（少数，快）。
      const derived = await Promise.all(
        follow.tasks.map(async (task) => {
          const document = deps.derived.documentOf(task.name)
          // 无实例时读投影的图（R1-3：与打开图一致，不逐任务读会话）；没投影才 phase 回退。
          const projection =
            document === undefined && deps.dataDir !== undefined
              ? await readProjection(deps.dataDir(), task.fact.taskRef)
              : null
          const nodeCount =
            document?.nodes.filter(isStep).length ??
            projection?.document.nodes.filter(isStep).length ??
            resolveSteps({
              defs: task.steps,
              phase: task.fact.phase,
              projection: null,
              fresh: [],
              taskDir: task.fact.taskDir,
            }).length
          return followEntry(task, nodeCount, await sessionRunning(deps, task.name))
        }),
      )
      return ok({
        ...list,
        workflows: [...list.workflows, ...derived],
        tagColors: await deps.repository.tagColors(),
        limits: deps.limits(),
      })
    }

    case 'graph/load': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const session = optionalString(input, 'session')
      const load: LoadResult = await deps.repository.load(name)
      if (!load.exists) {
        // 派生图：现场生成，不读任何图文件、不写整图（布局单独存在 `layouts/`）。
        const follow = await deps.follow.index()
        const task = follow.byName.get(name)
        if (task === undefined) return fail('not_found', `图 ${name} 不存在`)
        // 打开图优先用**实例 document**（`ensure` 最新算好的图，内存），其次投影缓存（秒开）。
        // 投影的 `document` 与格式版本无关：版本不符（`stale`）时图本身仍完整，可直接显示。
        // 都没有（从没被跟随过的任务）→ 现场读**打开会话**生成。
        // **不写投影**：投影只由 owner 的 `ensure` 写（带 `session`，重算时用得上）。viewer 写投影
        // 会覆盖 owner 的历史记录——跨会话打开归档任务时，打开会话里可能根本没有这个任务的事件
        //（甚至只有别的任务的），写下去就是永久污染（R1-1）。
        const instanceDoc = deps.derived.documentOf(name)
        const projection = await readProjection(deps.dataDir(), task.fact.taskRef)
        // 用户改过的设置存在 `derived-settings/`：实例 / 投影里的 `settings` 是生成那一刻的，
        // 可能比用户现在的值旧，读出来按现值再盖一次。
        const settings = await readDerivedSettings(deps.dataDir(), name)
        // 投影里的图可能是在任务归档**之前**生成的（资源路径还是活跃目录，文件已经搬走）：
        // 用投影的 `steps` 按**当前** `taskDir` 重新生成结构，别把旧路径固化成图。
        let generated = instanceDoc
        if (generated === undefined && projection !== null) {
          // stale 投影的 `steps` 可能是「用打开图的会话现场生成」的（`cursor.seq: 0`），会缺步骤：
          // 先重算一次（`requireScoped` 认得出本任务才返回，认不出回空，不把别的任务的步骤串进来）。
          // **优先用投影记录的 owner 会话**：打开图的人可能在另一个会话里，那个会话没有这个任务的
          // 历史记录，用它会重算出空（退回旧 steps，1.1 永远补不回来）。
          const source = projection.session ?? session
          const fresh =
            projection.stale === true && source !== undefined
              ? await readTriggeredSteps(deps.sessionQuery?.(), source, task.fact.taskDir, {
                  skipChildren: true,
                  requireScoped: true,
                })
              : []
          // 步骤集合统一走 `resolveSteps`（并集 + 按定义展示 + 产物证据兜底）。
          generated = deriveDocument({
            task: task.fact,
            steps: resolveSteps({
              defs: task.steps,
              phase: task.fact.phase,
              projection,
              fresh,
              taskDir: task.fact.taskDir,
            }),
          })
        }
        if (generated === undefined) {
          const triggered =
            session === undefined
              ? []
              : await readTriggeredSteps(deps.sessionQuery?.(), session, task.fact.taskDir, {
                  skipChildren: true,
                })
          generated = deriveDocument({
            task: task.fact,
            steps: resolveSteps({
              defs: task.steps,
              phase: task.fact.phase,
              projection: null,
              fresh: triggered,
              taskDir: task.fact.taskDir,
            }),
            settings,
          })
        }
        // 布局（用户摆的位置与视口）单独存盘；没有就按生成时的默认位置。
        const layout = await readLayout(deps.dataDir(), name)
        const merged = withDerivedSettings(generated, settings)
        const document = layout === null ? merged : applyLayout(merged, layout)
        // 图完整性自检：步骤顺序单调、非单步图无孤立节点。
        // 级别用 `hint`（与 `stray_entry` 一致）：派生图是自动生成的，用户改不了；这些是给模型/排查用的提示。
        const warnings = assertGraphShape(document, task.steps).map((message) => ({
          level: 'hint' as const,
          code: 'derived_shape' as const,
          message,
        }))
        return ok({
          name,
          document,
          hash: '',
          problems: [],
          warnings,
          source: 'specrune',
        })
      }
      const response: GraphLoadResponse = {
        name: load.name,
        // 保存级破损时给空壳文档——画布据此进只读错误态；原文一并回给模型/用户去修。
        document: load.document ?? { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
        hash: load.hash ?? '',
        problems: load.problems,
        warnings: problemsToWarnings(load.problems),
        ...(load.text === null ? {} : { raw: load.text }),
      }
      return ok(response)
    }

    case 'graph/save': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const parsed = normalizeDocument(input.document)
      if (parsed.document === null) {
        return fail(
          'invalid_args',
          `提交的文档形状不合法：${parsed.problems.map((problem) => problem.message).join('；')}`,
        )
      }
      // 派生图的内容只读（防线①），但**位置、视口与工作流设置是用户数据**：布局写进
      // `layouts/<图名>.json`、设置写进 `derived-settings/<图名>.json`，整图仍不落盘。
      // 文件图先走原路径：只有盘上没这张时才去认派生图，文件图的保存不为跟随功能付扫描成本。
      if (!(await deps.repository.load(name)).exists) {
        if ((await deps.follow.index()).byName.has(name)) {
          const saved = await saveLayout(deps.dataDir(), name, layoutOf(parsed.document))
          if (!saved.ok) return failFrom(saved.error)
          // 没有这份设置文件时 `deriveDocument` 用派生默认值；写下去之后每次 derive 都合并它。
          try {
            await saveDerivedSettings(deps.dataDir(), name, parsed.document.settings)
          } catch (error) {
            const failure = mapWriteFailure(error, derivedSettingsPath(deps.dataDir(), name))
            return failFrom(failure.error)
          }
          return ok({ hash: '', warnings: [], conflictIds: [] })
        }
      }
      const baseHash = optionalString(input, 'baseHash') ?? null
      // 「保留我的」只在画布（人在场、看过冲突清单）时有意义；工具写路径不传，也就拿不到。
      const force = input.force === true
      const outcome = await deps.repository.save(name, parsed.document, { baseHash, force })
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({
        hash: outcome.result.hash,
        warnings: outcome.result.warnings,
        // 成功路径上恒为空：真冲突在非 force 时走 `error.detail.ids` 返回（不写盘），
        // 而 force 时冲突 id 已按本地为准写完，没有"未能合并"的残留。
        conflictIds: [],
      })
    }

    case 'graph/create': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('conflict', `图 ${name} 是跟随 SpecRune 任务的派生图，换一个名字`)
      }
      const outcome = await deps.repository.create(name)
      if (!outcome.ok) return failFrom(outcome.error)
      // 撞名加序号时，实际生成的名字在 changed 里。
      const created = outcome.result.changed[0]?.id ?? name
      return ok({ name: created, warnings: outcome.result.warnings })
    }

    case 'graph/rename': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const to = requireString(input, 'to')
      const byName = (await deps.follow.index()).byName
      // 派生图的名字由任务标题决定：改了下一轮扫描又变回去，所以源是派生图也挡住。
      if (byName.has(name)) return fail('blocked', '派生图名由任务标题决定，不能改名')
      if (byName.has(to)) {
        return fail('conflict', `图 ${to} 是跟随 SpecRune 任务的派生图，换一个名字`)
      }
      const outcome = await deps.repository.rename(name, to)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ name: to, warnings: outcome.result.warnings })
    }

    case 'graph/delete': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 派生图没有图文件可删（防线①）；布局是另一份用户数据，不跟着删。
      if (!(await deps.repository.load(name)).exists) {
        if ((await deps.follow.index()).byName.has(name)) {
          return fail('blocked', `图 ${name} 是跟随 SpecRune 任务的派生图，没有可删的文件`)
        }
      }
      const outcome = await deps.repository.remove(name)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ warnings: outcome.result.warnings })
    }

    case 'graph/tags': {
      const input = asRecord(payload)
      if (!Array.isArray(input.tags)) return fail('invalid_args', 'tags 要是一组字符串')
      const name = requireString(input, 'name')
      // 标签存在 tags.json 里、按图名归属：派生图没有图文件，不给它挂孤儿标签。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图不能打标签')
      }
      const outcome = await deps.repository.setTags(name, input.tags)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ tags: outcome.result })
    }

    case 'graph/tagRename': {
      const input = asRecord(payload)
      const outcome = await deps.repository.renameTag(
        requireString(input, 'from'),
        requireString(input, 'to'),
      )
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'graph/tagColor': {
      const input = asRecord(payload)
      const color = input.color
      if (color !== null && !isStepColor(color))
        return fail('invalid_args', 'color 要是色板里的一种或 null')
      const outcome = await deps.repository.setTagColor(requireString(input, 'tag'), color)
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'graph/tagDelete': {
      const input = asRecord(payload)
      const outcome = await deps.repository.deleteTag(requireString(input, 'tag'))
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'graph/versions': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 派生图没有版本；右栏打开它时给空表，不报「不存在」。
      if ((await deps.follow.index()).byName.has(name)) return ok({ versions: [] })
      const outcome = await deps.repository.listVersions(name)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ versions: outcome.result })
    }

    case 'graph/versionSave': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 派生图的内容实时生成、没有图文件：版本（回滚）对它没有意义。挡在存之前，
      // 不然读盘会报成误导性的「图 X 不存在」。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图实时生成，不存版本')
      }
      const note = typeof input.note === 'string' ? input.note : ''
      const outcome = await deps.repository.saveVersion(name, note)
      if (input.memories !== true) {
        return outcome.ok ? ok({ version: outcome.result }) : failFrom(outcome.error)
      }
      // 连同记忆：工作流和某一版一样就不另存，记忆照存（记忆可能变了）。
      const same = outcome.ok ? undefined : outcome.error.detail?.same
      if (!outcome.ok && typeof same !== 'number') return failFrom(outcome.error)
      return ok({
        version: outcome.ok ? outcome.result : null,
        ...(typeof same === 'number' ? { same } : {}),
        memories: await saveWorkflowMemories(deps, name, note),
      })
    }

    case 'graph/versionLoad': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 同上：派生图没有版本可读，别让读盘报成「图不存在」。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图实时生成，不存版本')
      }
      const outcome = await deps.repository.readVersion(name, requireVersion(input))
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ version: outcome.result.entry, document: outcome.result.document })
    }

    case 'graph/versionRestore': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 派生图没有版本可恢复（同 versionLoad：别让读盘报成「图不存在」）。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图实时生成，不存版本')
      }
      const switches = input.switches
      if (switches !== undefined && switches !== 'keep' && switches !== 'off') {
        throw new Error('switches must be keep or off')
      }
      const outcome = await deps.repository.restoreVersion(name, requireVersion(input), switches)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'graph/versionNote': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 同上：派生图没有版本说明可写。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图实时生成，不存版本')
      }
      const note = typeof input.note === 'string' ? input.note : ''
      const outcome = await deps.repository.noteVersion(name, requireVersion(input), note)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ version: outcome.result })
    }

    case 'graph/versionDelete': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      // 同上：派生图没有版本可删。
      if ((await deps.follow.index()).byName.has(name)) {
        return fail('blocked', '跟随 SpecRune 任务的派生图实时生成，不存版本')
      }
      const outcome = await deps.repository.deleteVersion(name, requireVersion(input))
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'graph/templates': {
      const list = await deps.repository.list()
      return ok(list.templates)
    }

    case 'graph/nodeTemplate': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const outcome = await deps.repository.readTemplate(name)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ name, data: outcome.result })
    }

    case 'graph/nodeTemplateCreate': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const outcome = await deps.repository.createNodeTemplate(name, readNodeData(input.data))
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ name, warnings: outcome.result.warnings })
    }

    case 'graph/nodeTemplateDraft': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const outcome = await deps.repository.readNodeTemplateDraft(name)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ name, data: outcome.result })
    }

    case 'graph/nodeTemplateSave': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const from = optionalString(input, 'from')
      const outcome = await deps.repository.saveNodeTemplate(name, readNodeData(input.data), from)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ name, warnings: outcome.result.warnings })
    }

    case 'graph/nodeTemplateDelete': {
      const input = asRecord(payload)
      const name = requireString(input, 'name')
      const outcome = await deps.repository.deleteNodeTemplate(name)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ warnings: outcome.result.warnings })
    }

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}
