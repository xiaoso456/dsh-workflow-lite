/**
 * dsh-workflow-lite — `run/*`：工作流实例的列表、读写、启动，以及实例里文件、图片、目录的浏览。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/run
 */

import { normalizeDocument } from '../../shared/model.ts'
import type { StateEdit } from '../../shared/runState.ts'
import { readSessionAgent } from '../../shared/sessionChoice.ts'
import type { LineFilter } from '../../shared/types.ts'
import { RUN_STAT_MAX, type RunLinesRequest } from '../../shared/wire/run.ts'
import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import {
  deriveDocument,
  mergeSteps,
  shownSteps,
  unionSteps,
  withArtifactEvidence,
} from '../deriveGraph.ts'
import type { FollowIndex } from '../followTasks.ts'
import { listProjectionSlugs, projectionSlug, readProjection } from '../projections.ts'
import {
  readDerivedDir,
  readDerivedFile,
  readDerivedImage,
  readDerivedLatest,
  readDerivedLines,
  readDerivedStat,
} from '../runs/derivedFiles.ts'
import type { RunFileTarget } from '../runs/files.ts'
import type { GraphEdit } from '../runs/runEdits.ts'
import { storageAction } from '../runs/storage.ts'
import { ensureDerived, followPatch } from '../specruneTask.ts'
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
} from './shared.ts'

/** `run/file`、`run/image` 的目标：资源的第几项（文件夹项可带 `sub`），或工作区里的相对路径。 */
function runFileTarget(input: Record<string, unknown>, route: string): RunFileTarget {
  const node = optionalString(input, 'node')
  const path = optionalString(input, 'path')
  if (node === undefined && path === undefined) throw new Error(`${route} requires node or path`)
  if (node === undefined) return { path: path ?? '' }
  const sub = optionalString(input, 'sub')
  const item = typeof input.item === 'number' && Number.isInteger(input.item) ? input.item : 0
  const version =
    typeof input.version === 'number' && Number.isInteger(input.version) && input.version > 0
      ? input.version
      : undefined
  return {
    node,
    item,
    ...(sub === undefined ? {} : { sub }),
    ...(version === undefined ? {} : { version }),
  }
}

/** `run/lines` 的筛选：空的当没筛；正则太长（多半是贴错了）拒绝。 */
function readLineFilter(raw: unknown): LineFilter | undefined {
  if (raw === undefined || raw === null) return undefined
  const input = asRecord(raw)
  const pattern = typeof input.pattern === 'string' ? input.pattern : ''
  if (pattern === '') return undefined
  if (pattern.length > 500) throw new Error('filter.pattern is too long')
  const context =
    typeof input.context === 'number' && Number.isInteger(input.context) ? input.context : 0
  return {
    pattern,
    ...(input.regex === true ? { regex: true } : {}),
    ...(input.caseSensitive === true ? { caseSensitive: true } : {}),
    ...(input.invert === true ? { invert: true } : {}),
    ...(context > 0 ? { context: Math.min(3, context) } : {}),
  }
}

/** 一处状态改动：路径是字符串数组，值只能是文字、数字、文字列表或 `null`（删掉）。 */
function readEdit(raw: unknown): StateEdit {
  const input = asRecord(raw)
  const path = input.path
  if (!Array.isArray(path) || path.some((key) => typeof key !== 'string')) {
    throw new Error('edit.path must be an array of strings')
  }
  return { path: path as string[], from: readEditValue(input.from), to: readEditValue(input.to) }
}

function readEditValue(value: unknown): StateEdit['to'] {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'number') return value
  if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    return value as string[]
  throw new Error('edit value must be a string, number, string[] or null')
}

export async function dispatchRun(
  deps: RpcDeps,
  endpoint: Extract<WorkflowLiteEndpoint, `run/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  switch (endpoint) {
    case 'run/list': {
      const input = asRecord(payload)
      const session = optionalString(input, 'session')
      const all = input.all === true || session === undefined
      // 派生实例只在内存：重启后是空的。有投影的任务先建回来（fast path 命中 → 不读会话），
      // 否则「运行实例」页要等某个任务被 ensure 才出现一行（用户反馈）。
      await restoreDerived(deps, session)
      const instances = [
        ...(await deps.runs.list(session, all)),
        ...deps.derived.list(session, all),
      ]
      const current = session === undefined ? undefined : await deps.runs.currentOf(session)
      return ok({ instances, ...(current === undefined ? {} : { current }) })
    }

    case 'run/load': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      // 派生实例只在内存里：先查它，再走磁盘上的实例。
      const derived = deps.derived.view(id)
      if (derived !== undefined) return ok(derived)
      const since = typeof input.since === 'number' ? input.since : undefined
      const outcome = await deps.runs.view(id, optionalString(input, 'session'), since)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/bind': {
      const input = asRecord(payload)
      const outcome = await deps.runs.bind(
        requireString(input, 'id'),
        requireString(input, 'session'),
      )
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/save': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      // 派生实例只读：没有文件可写，也不接受画布上的状态改动。
      if (deps.derived.has(id)) {
        return fail('blocked', '这是跟随 SpecRune 任务的派生实例，只读；进度由任务推进')
      }
      if (!Array.isArray(input.edits)) throw new Error('edits must be an array')
      const edits = input.edits.map(readEdit)
      const note = optionalString(input, 'note')
      let graph: GraphEdit | undefined
      if (input.graph !== undefined) {
        const raw = asRecord(input.graph)
        const parsed = normalizeDocument(raw.document)
        if (parsed.document === null) {
          return fail(
            'invalid_args',
            `提交的图形状不合法：${parsed.problems.map((problem) => problem.message).join('；')}`,
          )
        }
        graph = { base: requireString(raw, 'base'), document: parsed.document }
      }
      if (input.notify !== undefined && typeof input.notify !== 'boolean') {
        throw new Error('notify must be a boolean')
      }
      const outcome = await deps.runs.save(
        id,
        optionalString(input, 'session'),
        edits,
        note,
        graph,
        {
          notify: input.notify !== false,
        },
      )
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/delete': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      // 派生实例只在内存里：删掉即可（下一轮 ensure 会按任务重建），没有文件要删（P1-5）。
      if (deps.derived.has(id)) {
        deps.derived.removeById(id)
        return ok({ warnings: [] })
      }
      const outcome = await deps.runs.remove(id, input.withState === true)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/storage': {
      const input = asRecord(payload)
      const action = optionalString(input, 'action') ?? 'stats'
      if (
        action !== 'stats' &&
        action !== 'clearDispatch' &&
        action !== 'clearFinished' &&
        action !== 'clearHistory'
      ) {
        throw new Error(`unknown storage action ${action}`)
      }
      return ok(await storageAction(deps.runs, deps.dataDir(), action))
    }

    case 'run/start': {
      const input = asRecord(payload)
      const workflow = requireString(input, 'workflow')
      const session = requireString(input, 'session')
      const cwd = optionalString(input, 'cwd')
      const load = await deps.repository.load(workflow)
      if (!load.exists) {
        // 派生图不可执行（防线③）：执行会新建会话、重新开任务，正是要防的事。
        if ((await deps.follow.index()).byName.has(workflow)) {
          return fail(
            'blocked',
            `图 ${workflow} 是跟随 SpecRune 任务的派生图，不能执行；请在对话里继续任务`,
          )
        }
        return failFrom({ code: 'not_found', message: `图 ${workflow} 不存在` })
      }
      if (!load.loadable || load.document === null) {
        return failFrom({
          code: 'blocked',
          message: `图 ${workflow} 有保存级问题，无法执行`,
          detail: { problems: load.problems },
        })
      }
      const outcome = await deps.runs.start({
        workflow,
        document: load.document,
        problems: load.problems,
        session: { id: session, ...(cwd === undefined ? {} : { cwd }) },
        answers: input.answers,
        agent: readSessionAgent(input.agent),
      })
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/file': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      const target = runFileTarget(input, 'run/file')
      const source = deps.derived.sourceOf(id)
      // 派生实例只在内存里，`RunService` 看不到它：用同一套路径规则直接读。
      const outcome =
        source === undefined
          ? await deps.runs.file(id, target, { tail: input.tail === true })
          : await readDerivedFile(source, target, { tail: input.tail === true })
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/lines': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      const target = runFileTarget(input, 'run/lines')
      if (!('node' in target)) throw new Error('run/lines requires node')
      const mode = input.mode === 'head' ? 'head' : input.mode === 'follow' ? 'follow' : 'tail'
      const offset = (field: string): number | undefined => {
        const value = input[field]
        return typeof value === 'number' && Number.isInteger(value) && value >= 0
          ? value
          : undefined
      }
      const limit = offset('limit') ?? 200
      const before = offset('before')
      const from = offset('from')
      const owed = offset('owed')
      const tag = optionalString(input, 'tag')
      const filter = readLineFilter(input.filter)
      const request: Omit<RunLinesRequest, 'id' | 'node' | 'item' | 'sub' | 'version'> = {
        mode,
        limit,
        ...(before === undefined ? {} : { before }),
        ...(from === undefined ? {} : { from }),
        ...(tag === undefined ? {} : { tag }),
        ...(owed === undefined ? {} : { owed }),
        ...(filter === undefined ? {} : { filter }),
      }
      const source = deps.derived.sourceOf(id)
      const outcome =
        source === undefined
          ? await deps.runs.lines(id, target, request)
          : await readDerivedLines(source, target, request)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/image': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      const src = optionalString(input, 'src')
      const target = runFileTarget(input, 'run/image')
      const source = deps.derived.sourceOf(id)
      const outcome =
        source === undefined
          ? await deps.runs.image(id, target, src)
          : await readDerivedImage(source, target, src)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/stat': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      if (!Array.isArray(input.targets)) throw new Error('targets must be an array')
      if (input.targets.length > RUN_STAT_MAX) throw new Error(`at most ${RUN_STAT_MAX} targets`)
      const targets = input.targets.map((raw) => {
        const target = asRecord(raw)
        const node = requireString(target, 'node')
        const item =
          typeof target.item === 'number' && Number.isInteger(target.item) ? target.item : 0
        return { node, item }
      })
      // 派生实例的展示卡也问「在不在」：内存实例直接 stat，不去磁盘实例里找。
      const source = deps.derived.sourceOf(id)
      if (source !== undefined) return ok(await readDerivedStat(source, targets))
      const outcome = await deps.runs.stat(id, targets)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/history': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      const node = requireString(input, 'node')
      const item = typeof input.item === 'number' && Number.isInteger(input.item) ? input.item : 0
      const outcome = await deps.runs.versions(id, node, item)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    case 'run/latest': {
      const input = asRecord(payload)
      const workflow = requireString(input, 'workflow')
      // 调用方带着会话：现场建实例时也能读触发集合（重启后实例还没建时，图不该只剩第一步）。
      const session = optionalString(input, 'session')
      if (!Array.isArray(input.targets)) throw new Error('targets must be an array')
      if (input.targets.length > RUN_STAT_MAX) throw new Error(`at most ${RUN_STAT_MAX} targets`)
      const targets = input.targets.map((raw) => {
        const target = asRecord(raw)
        return { node: requireString(target, 'node'), value: requireString(target, 'value') }
      })
      // 派生图只在内存里，`RunService` 的磁盘实例里找不到：模板视图的「上次执行」用它自己的实例。
      const derived = deps.derived.sourceOfWorkflow(workflow)
      if (derived !== undefined) {
        return ok(await readDerivedLatest(derived.source, derived.id, targets))
      }
      // 模板视图可能在任何会话都没跟随这个任务时打开（工作流中心直接开图）：现场建一个内存实例，
      // 让「上次执行」和随后的 `run/file` 都有东西可读。图内容仍不落盘。
      const task = (await deps.follow.index()).byName.get(workflow)
      if (task !== undefined) {
        // 与跟随任务走同一个入口（P1-2）：viewer 现场建实例，不写 owner 会话（P1-3）。
        const ensured = await ensureDerived(deps, task.fact, session, { owner: false })
        const steps = ensured?.steps ?? shownSteps(task.steps, [], task.fact.phase)
        const document = ensured?.document ?? deriveDocument({ task: task.fact, steps })
        const instance = deps.derived.ensure({
          workflow: task.name,
          document,
          // 打开图的会话就是它的归属：`follow/control` 的暂停按 `sessionOf` 停会话，
          // 无主实例会回退到请求里的 session（R13）——这里直接记上，行为就对了。
          ...(session === undefined ? {} : { session }),
          cwd: task.fact.repoRoot,
        })
        // 没有会话（`ensureDerived` 只画 phase 第一步）：按 phase 落一次初始进度。
        if (ensured === null) {
          const patch = followPatch({ ...task, steps }, task.fact, null, true)
          if (patch !== null) deps.derived.apply(task.name, patch)
        }
        return ok(
          await readDerivedLatest({ document, cwd: task.fact.repoRoot }, instance.id, targets),
        )
      }
      return ok(await deps.runs.latest(workflow, targets))
    }

    case 'run/dir': {
      const input = asRecord(payload)
      const id = requireString(input, 'id')
      const node = requireString(input, 'node')
      const sub = optionalString(input, 'sub')
      const item = typeof input.item === 'number' && Number.isInteger(input.item) ? input.item : 0
      const request = { node, item, ...(sub === undefined ? {} : { sub }) }
      const source = deps.derived.sourceOf(id)
      const outcome =
        source === undefined
          ? await deps.runs.dir(id, request)
          : await readDerivedDir(source, request)
      if (!outcome.ok) return failFrom(outcome.error)
      return ok(outcome.result)
    }

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}

/**
 * 按投影把派生实例建回来（`run/list` 用）：**按投影的 `steps` 推状态、按当前 `taskDir` 重建图**——
 * 不写投影、不认领会话。
 *
 * - 步骤集合：旧投影（无 `version`，标 `stale`）的 `steps` 可能是「用打开列表的会话现场生成」的
 *   （`cursor.seq: 0`），会缺步骤——先用**当前会话**重算一次（`requireScoped` 认得出本任务才用），
 *   拿到步骤就以重算的为准（连事件时间 `at` 一起）；认不出才退回投影的 `steps`（R1/R4）。
 * - 不认领：`owner: true` 的 `claimSession` 会让「暂停」停掉打开列表的用户会话（R2）。
 * - 新旧文件名都试：归档任务的旧投影用 basename 命名，只按新 slug 匹配会全部跳过（R6）。
 */
/** 恢复节流：`run/list` 会被 UI 频繁调用，别每次都扫 489 个任务（宿主 CPU 会飙）。 */
const RESTORE_INTERVAL_MS = 30_000
let restoredAt = 0

/** 测试用：清掉节流时间戳（否则同一进程里的第二个用例不会恢复）。 */
export function resetRestoreThrottle(): void {
  restoredAt = 0
}

async function restoreDerived(deps: RpcDeps, session: string | undefined): Promise<void> {
  if (session === undefined) return
  const now = Date.now()
  if (now - restoredAt < RESTORE_INTERVAL_MS) return
  restoredAt = now
  const slugs = await listProjectionSlugs(deps.dataDir())
  if (slugs.size === 0) return
  let index: FollowIndex
  try {
    index = await deps.follow.index()
  } catch {
    return
  }
  for (const task of index.tasks) {
    if (deps.derived.documentOf(task.name) !== undefined) continue
    const ref = task.fact.taskRef
    const legacy = ref.split('/').at(-1) ?? ref
    if (!slugs.has(projectionSlug(ref)) && !slugs.has(legacy)) continue
    try {
      const projection = await readProjection(deps.dataDir(), ref)
      if (projection === null) continue
      // 投影文件名不含工作区身份：同名任务（如各工作区的 `00-bootstrap-guidelines`）会共用一份。
      // 用投影里记的 `repoRoot` 校验，别把别的工作区的图恢复成这个任务的实例（R5）。
      if (projection.task.repoRoot !== task.fact.repoRoot) continue
      // **重新生成图结构**（不是直接用投影的 `document`）：任务归档后 `taskDir` 变了，
      // 投影里记的还是归档前的路径（`.specrune/tasks/x/prd.md`），点资源卡读不到文件
      // （用户看到的「半天加载不出来」）。`deriveDocument` 是纯函数（只查文件存在、不读会话），
      // 资源路径按**当前 taskDir** 算。
      //
      // stale 投影的 `steps` 可能是「用打开图的会话现场生成」的（`cursor.seq: 0`），会缺步骤：
      // 先用**当前会话**重算一次（`requireScoped` 认得出本任务才返回，认不出回空，不把别的
      // 任务的步骤串进来）；拿到步骤就以重算的为准（`shownSteps` 连事件时间一起带上），
      // 拿不到才退回投影的 `steps`（旧格式投影的 `steps` 可能被清空、或与图对不上）。
      // 会话来源：**优先投影记录的 owner 会话**。打开列表的人可能在另一个会话里，
      // 那个会话没有这个任务的历史，用它重算会得空、退回旧 steps（1.1 永远补不回）。
      const source = projection.session ?? session
      const triggered =
        projection.stale === true && source !== undefined
          ? await readTriggeredSteps(deps.sessionQuery?.(), source, task.fact.taskDir, {
              // 只看主会话（不为几十个子代理会话再读一遍）；且**只信本任务的记录**。
              skipChildren: true,
              requireScoped: true,
            })
          : []
      // 并集：重算只认出几步时不能把投影里已有的步骤丢掉（否则实例只剩一步）。
      const combined = triggered.length > 0 ? unionSteps(projection.steps, triggered) : []
      const structure =
        combined.length > 0
          ? shownSteps(task.steps, combined, task.fact.phase)
          : mergeSteps(projection.document, projection.steps)
      // 产物证据兜底：老投影没 owner / 写入没被识别时，已有实质内容的任务文档说明这一步做过。
      const document = deriveDocument({
        task: task.fact,
        steps: withArtifactEvidence(task.steps, task.fact, structure),
      })
      deps.derived.ensure({
        workflow: task.name,
        document,
        // 归属用**投影记录的 owner 会话**：`follow/control` 的暂停按 `sessionOf` 停会话，
        // 设成「打开列表的会话」会让暂停停错人（R2）。旧投影没有 `session` 就**不设**——
        // 无主实例在列表里不过滤，`restored` 让暂停 / 继续直接拒绝（别去停打开列表的会话）。
        ...(projection.session === undefined ? {} : { session: projection.session }),
        cwd: task.fact.repoRoot,
        // 只有「没有 owner 会话」的旧投影才标 restored（暂停 / 继续无意义）；
        // 新投影记了 owner，暂停该停它——标成 restored 会把暂停目标丢掉（R12）。
        ...(projection.session === undefined ? { restored: true as const } : {}),
      })
      // 有步骤就按它推状态。恢复传 `inferred: false`：按任务 `phase` 推（进行中的任务有
      // `running`，`finish` 走 followPatch 第一分支全 `done`），不把全部步骤标 done。
      //
      // 步骤集合：重算成功（`triggered` 非空）用重算的——`shownSteps` 已按 id 带上事件时间 `at`；
      // 认不出这个任务才用投影的 `steps`。旧投影的 `steps` 只有 id / via、**缺 `at`**，
      // 拿不到时间时 `followPatch` 的 `timesOf` 会退到 `now`、实例变成 `startedAt === finishedAt`
      // （甘特条零宽、耗时 0 秒）——所以下面用投影的 `savedAt` 兜底。
      // 不写投影：重算结果与补的时间只进内存实例（owner-only 写入约束不变）。
      let steps = triggered.length > 0 ? structure : projection.steps
      // 拿不到事件时间（会话里认不出这个任务，比如别的会话跑的）：用**投影自己记的写入时刻**兜底，
      // 别回退 `now`——否则实例的「建立/更新」显示成「打开 app 的时刻」，像刚跑过一样。
      if (steps.every((step) => step.at === undefined)) {
        const saved = Date.parse(projection.savedAt)
        const fallback = Number.isNaN(saved) ? projection.cursor.time : saved
        if (Number.isFinite(fallback) && fallback > 0) {
          steps = steps.map((step) => ({ ...step, at: fallback }))
        }
      }
      if (steps.length > 0) {
        const patch = followPatch({ steps }, task.fact, null, false)
        if (patch !== null) deps.derived.apply(task.name, patch)
      }
    } catch {
      // 任务已删 / 投影读不出：跳过它，别让整个列表失败。
    }
  }
}
