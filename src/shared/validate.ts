/**
 * dsh-workflow-lite — 四级校验。
 *
 * **本节是校验级别的唯一出处**。四条级别的语义：
 * - **保存级**：结构性破损——拒绝加载 / 拒绝写入。JSON 不合法一律走这里，
 *   新结构没有"坏一个节点"这回事。
 * - **编译级**：语义问题——**允许落盘**（画布标红），但**阻塞编译**。
 * - **警告** / **提示**：不阻塞任何操作，走同一条 `warnings` 通道、带 `level` 区分。
 *
 * 处理性失败（IO 中断、写前哈希冲突、物化失败）**不是校验级别**，不进这里。
 *
 * 纯函数，不碰磁盘、不 import DSH 包。
 * @module @xiaoso/dsh-workflow-lite/shared/validate
 */

import { executorsApply, hasExecutor } from './executor.ts'
import {
  analyzeGraph,
  byId,
  classifyShape,
  cycleHasNoExit,
  edgeWhen,
  type GraphAnalysis,
} from './graph.ts'
import { inputKind, isChoiceKind, normalizeAnswer } from './inputs.ts'
import {
  CONTROL_CHARS,
  MAX_OPTIONS,
  MAX_RESOURCE_ITEMS,
  MAX_RESOURCE_TEXT_CODEPOINTS,
  MAX_VALUE_CODEPOINTS,
  WELL_KNOWN_WHEN,
} from './limits.ts'
import { portTypesCompatible } from './linkRules.ts'
import { idKey, isInput, isResource, isStep, isTrigger, outputSpecs } from './model.ts'
import {
  checkLabel,
  checkName,
  checkOutput,
  checkText,
  checkWhen,
  codepointLength,
  isVerdictWhen,
} from './naming.ts'
import { checkOutputRoot, outputKey } from './outputPaths.ts'
import { memoryItemsOk, memoryMisplaced, memoryOf } from './presets.ts'
import {
  edgeKind,
  flowEdges,
  isWritable,
  nodeIndex,
  resourceGraph,
  resourceTitle,
} from './resources.ts'
import { launchOf, sourceProblem } from './trigger.ts'
import type {
  InputData,
  NodePorts,
  PortSpec,
  ResourceData,
  ResourceItem,
  ValidationCode,
  ValidationLevel,
  ValidationProblem,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from './types.ts'

export interface ValidateOptions {
  /** 图名——校验文件名约束用。 */
  workflowName: string
  /** 单图节点数上限（`Config.maxNodes`）。 */
  maxNodes: number
  /** `workflows/` 下存在同名**目录**（md 版遗留）——算撞名占位。 */
  dirCollision?: boolean
  /** 记忆库里有没有这条记忆；给了才查（记忆卡引用的不在库里就给警告）。 */
  hasMemory?: (id: string) => boolean
  /** 端口子类型词表。 */
  subtypes?: Record<string, string[]>
}

export interface ValidationReport {
  save: ValidationProblem[]
  compile: ValidationProblem[]
  warning: ValidationProblem[]
  hint: ValidationProblem[]
  /** 保存级为空才能加载。 */
  canLoad: boolean
  /** 编译级为空才能出计划。 */
  canCompile: boolean
}

function mk(
  level: ValidationLevel,
  code: ValidationCode,
  message: string,
  extra?: Pick<ValidationProblem, 'node' | 'edge'>,
): ValidationProblem {
  return { level, code, message, ...extra }
}

/** 边的条件键：`when` 缺省与空串同义（都是无条件边）。 */
function edgeKey(edge: WorkflowEdge): string {
  return `${idKey(edge.source)}\u0000${idKey(edge.target)}\u0000${edgeWhen(edge) ?? ''}`
}

/**
 * 校验一张图。
 * @param document - 已规范化的文档。
 * @param options - 图名与上限。
 * @param extra - 读入阶段已报出的问题（未知 `type`/字段、坐标补位、viewport 回落、
 *   旧结构检测…），按级别合进结果，避免上层再分拣一遍。
 */
export function validateDocument(
  document: WorkflowDocument,
  options: ValidateOptions,
  extra: readonly ValidationProblem[] = [],
  analysis: GraphAnalysis = analyzeGraph(document),
): ValidationReport {
  const save: ValidationProblem[] = []
  const compile: ValidationProblem[] = []
  const warning: ValidationProblem[] = []
  const hint: ValidationProblem[] = []

  const steps = document.nodes.filter(isStep)
  const nodes = nodeIndex(document)
  const flow = flowEdges(document)

  // ── 保存级：图名与节点 id 的文件名约束 ──────────────────────
  const nameProblem = checkName(options.workflowName)
  if (nameProblem !== null) {
    save.push(mk('save', nameProblem.code, `图名不合法：${nameProblem.message}`))
  }
  if (options.dirCollision === true) {
    save.push(
      mk(
        'save',
        'workflow_dir_collision',
        `同名目录占位：workflows/${options.workflowName}/ 与同名 .json 不能并存`,
      ),
    )
  }

  // ── 保存级：工作流设置 ──────────────────────────────────────
  const root = document.settings?.outputRoot
  const rootProblem = root === undefined ? null : checkOutputRoot(root)
  if (rootProblem !== null) save.push(mk('save', rootProblem.code, rootProblem.message))

  // ── 保存级：id 唯一性（大小写不敏感——它们会撞同一个载荷文件名） ──
  const byKey = new Map<string, string[]>()
  for (const node of document.nodes) {
    const key = idKey(node.id)
    byKey.set(key, [...(byKey.get(key) ?? []), node.id])
  }
  for (const [key, ids] of byKey) {
    if (ids.length < 2) continue
    const distinct = new Set(ids)
    const code: ValidationCode = distinct.size > 1 ? 'node_id_case_collision' : 'node_id_duplicate'
    save.push(
      mk(
        'save',
        code,
        distinct.size > 1
          ? `节点 id 只差大小写：${ids.join(' / ')}——它们会撞同一个载荷文件名`
          : `节点 id 重复：${key}`,
        { node: ids[0] },
      ),
    )
  }
  for (const node of document.nodes) {
    const problem = checkName(node.id)
    if (problem !== null) {
      save.push(mk('save', problem.code, `节点 id 不合法：${problem.message}`, { node: node.id }))
    }
  }

  // ── 保存级：每个节点的字段规则 ──────────────────────────────
  for (const node of document.nodes) {
    if (isTrigger(node)) {
      // 触发源写得不对只是警告：触发器开不了，但不挡保存，也不挡手动执行。
      const { source } = node.data
      const problem =
        sourceProblem(source) ??
        (source.kind === 'after' &&
        source.workflow !== '' &&
        source.workflow === (document.workflowId ?? options.workflowName)
          ? '不能等自己跑完（会一直触发自己）'
          : null)
      if (problem !== null) {
        warning.push(
          mk('warning', 'trigger_invalid', `触发 ${node.id} 设置得不对：${problem}`, {
            node: node.id,
          }),
        )
      }
      continue
    }
    if (isInput(node)) {
      const problem = inputProblem(node.data)
      if (problem !== null) {
        save.push(
          mk('save', 'input_invalid', `输入 ${node.id} 不合法：${problem.message}`, {
            node: node.id,
          }),
        )
      }
      continue
    }
    if (isResource(node)) {
      const problem = resourceProblem(node.data)
      if (problem !== null) {
        save.push(
          mk('save', 'resource_invalid', `资源 ${node.id} 不合法：${problem.message}`, {
            node: node.id,
          }),
        )
      }
      continue
    }
    for (const spec of outputSpecs(node.data.output)) {
      const problem = checkOutput(spec.path)
      if (problem !== null) {
        save.push(
          mk('save', problem.code, `节点 ${node.id} 的 output 不合法：${problem.message}`, {
            node: node.id,
          }),
        )
      }
    }
    if (typeof node.data.description === 'string') {
      const problem = checkText(node.data.description, '描述')
      if (problem !== null) {
        save.push(
          mk('save', 'label_invalid', `节点 ${node.id} 的描述不合法：${problem.message}`, {
            node: node.id,
          }),
        )
      }
    }
    if (typeof node.data.label === 'string') {
      const problem = checkLabel(node.data.label)
      if (problem !== null) {
        save.push(
          mk('save', problem.code, `节点 ${node.id} 的 label 不合法：${problem.message}`, {
            node: node.id,
          }),
        )
      }
    }
    if (node.data.ports !== undefined) {
      save.push(...checkPorts(node.data.ports, node.id))
    }
  }

  // ── 保存级：边的字段规则与唯一性 ────────────────────────────
  const seenEdgeIds = new Map<string, number>()
  const seenEdgeKeys = new Map<string, WorkflowEdge[]>()
  for (const edge of document.edges) {
    seenEdgeIds.set(edge.id, (seenEdgeIds.get(edge.id) ?? 0) + 1)
    const key = edgeKey(edge)
    seenEdgeKeys.set(key, [...(seenEdgeKeys.get(key) ?? []), edge])
    if (edge.data?.when !== undefined) {
      const problem = checkWhen(edge.data.when)
      if (problem !== null) {
        save.push(
          mk('save', problem.code, `边 ${edge.id} 的 when 不合法：${problem.message}`, {
            edge: edge.id,
          }),
        )
      }
    }
    const handoff = edge.data?.handoff
    if (
      handoff !== undefined &&
      handoff !== false &&
      checkText(handoff.note, '交接说明') !== null
    ) {
      save.push(mk('save', 'handoff_invalid', `边 ${edge.id} 的交接说明太长`, { edge: edge.id }))
    }
    // 线的种类由两端决定：条件与交接只属于步骤间的线，写入方式只属于步骤 → 资源。
    const kind = edgeKind(nodes, edge)
    const misplaced =
      kind === 'invalid'
        ? invalidReason(nodes.get(idKey(edge.source)), nodes.get(idKey(edge.target)))
        : kind !== 'flow' && (edge.data?.when !== undefined || handoff !== undefined)
          ? '连着资源或输入的线不能带条件或交接'
          : kind !== 'write' && edge.data?.update === true
            ? '只有「步骤 → 资源」的线才有写入方式'
            : null
    if (misplaced !== null) {
      save.push(
        mk('save', 'resource_edge_invalid', `边 ${edge.id}：${misplaced}`, { edge: edge.id }),
      )
    }
  }
  for (const [id, count] of seenEdgeIds) {
    if (count > 1) save.push(mk('save', 'edge_id_duplicate', `边 id 重复：${id}`, { edge: id }))
  }

  // ── 保存级：悬空 edge（端点不存在 ⇒ 整图不可加载） ──────────
  for (const edge of analysis.danglingEdges) {
    save.push(
      mk(
        'save',
        'edge_dangling',
        `边 ${edge.source} → ${edge.target} 指向不存在的节点——它会让批次与分支静默少一条路径`,
        { edge: edge.id },
      ),
    )
  }

  // ── 编译级 ──────────────────────────────────────────────────
  if (steps.length === 0) {
    compile.push(mk('compile', 'no_nodes', '图内没有步骤，无法编译'))
  }
  if (document.nodes.length > options.maxNodes) {
    compile.push(
      mk(
        'compile',
        'too_many_nodes',
        `节点数 ${document.nodes.length} 超过上限 ${options.maxNodes}`,
      ),
    )
  }
  for (const node of steps) {
    if (node.data.prompt === undefined || node.data.prompt === '') {
      compile.push(
        mk('compile', 'prompt_empty', `节点 ${node.id} 没有提示词正文——执行者会拿到一个空任务`, {
          node: node.id,
        }),
      )
    }
  }

  for (const node of document.nodes) {
    if (!isInput(node)) continue
    if (node.data.question.trim() === '') {
      compile.push(
        mk('compile', 'input_question_empty', `输入 ${node.id} 还没写问题——执行时没法问用户`, {
          node: node.id,
        }),
      )
    }
    if (isChoiceKind(inputKind(node.data)) && (node.data.options?.length ?? 0) === 0) {
      compile.push(
        mk('compile', 'input_options_empty', `输入 ${node.id} 是选择题，但还没有选项`, {
          node: node.id,
        }),
      )
    }
  }

  const resources = resourceGraph(document)
  for (const info of resources.values()) {
    const { resource } = info
    if (resource.data.items.length === 0) {
      compile.push(
        mk('compile', 'resource_empty', `资源 ${resource.id} 还是空的——添加文件、网址等内容`, {
          node: resource.id,
        }),
      )
      continue
    }
    const blank = resource.data.items.findIndex((item) => item.value.trim() === '')
    if (blank >= 0) {
      compile.push(
        mk('compile', 'resource_item_empty', `资源 ${resource.id} 的第 ${blank + 1} 项还没填`, {
          node: resource.id,
        }),
      )
    }
    if (memoryOf(resource.data) !== undefined) {
      if (!memoryItemsOk(resource.data)) {
        compile.push(
          mk(
            'compile',
            'memory_invalid',
            `记忆 ${resource.id} 没有引用记忆库里的哪一条，换一条或新建一条`,
            {
              node: resource.id,
            },
          ),
        )
      }
      continue
    }
    if (info.writers.length > 0 && !resource.data.items.some(isWritable)) {
      compile.push(
        mk(
          'compile',
          'resource_unwritable',
          `${info.writers.map((writer) => writer.id).join(' / ')} 写资源「${resource.id}」，但它里面没有文件或文件夹——网址、Skill、MCP、自定义只能读`,
          { node: resource.id },
        ),
      )
    }
  }

  // ── 编译级：具名端口数据绑定 ─────────────────────────────────
  compile.push(...checkBindings(document, options.subtypes))

  // ── 警告 ────────────────────────────────────────────────────
  for (const node of document.nodes) {
    if (!isInput(node) || node.data.default === undefined) continue
    if (!isChoiceKind(inputKind(node.data)) || (node.data.options?.length ?? 0) === 0) continue
    const picked = normalizeAnswer(node.data, node.data.default)
    const given = [node.data.default].flat()
    if (picked === undefined || [picked].flat().length !== given.length) {
      warning.push(
        mk(
          'warning',
          'input_default_invalid',
          `输入 ${node.id} 的默认值 ${given.join('、')} 不在选项里——执行时会当没有默认值`,
          { node: node.id },
        ),
      )
    }
  }
  // 编辑器换成选择题、加一个选项时先填「选项 1」「选项 2」占位：没改过就原样进了计划，用户被问时只看到几个编号。
  for (const node of document.nodes) {
    if (!isInput(node) || !isChoiceKind(inputKind(node.data))) continue
    const seeded = (node.data.options ?? []).filter((option) =>
      /^(?:选项|option)\s*\d+$/iu.test(option.trim()),
    )
    if (seeded.length === 0) continue
    warning.push(
      mk(
        'warning',
        'input_options_placeholder',
        `输入 ${node.id} 的选项（${seeded.join('、')}）还是编辑器填的占位——换成真正的选项；要用户自己写回答，就把题型改成文字`,
        { node: node.id },
      ),
    )
  }
  for (const cycle of analysis.cycles) {
    if (cycleHasNoExit(cycle)) {
      warning.push(
        mk(
          'warning',
          'loop_without_exit',
          `循环体 ${cycle.nodes.join(' → ')} 没有出口——会无限重复`,
          { node: cycle.entry },
        ),
      )
    }
  }
  for (const node of steps) {
    if (classifyShape(flow.filter((edge) => idKey(edge.source) === idKey(node.id))) === 'mixed') {
      warning.push(
        mk(
          'warning',
          'mixed_conditional_edges',
          `节点 ${node.id} 混用了有/无条件出边——并行还是分支有歧义`,
          { node: node.id },
        ),
      )
    }
  }
  // 执行设置只在派得出执行者的执行方式下生效：串行、自动时留着，但这次不会用上。
  if (!executorsApply(document.settings?.mode)) {
    for (const node of steps) {
      if (!hasExecutor(node.data)) continue
      hint.push(
        mk(
          'hint',
          'executor_mode_ignored',
          `步骤 ${node.id} 设了执行者用的预设或模型，但执行方式不是「主 agent + 子代理」或「Agent 团队」，这次不会生效`,
          { node: node.id },
        ),
      )
    }
  }
  // 微停：等用户确认的这段时间里这次执行不算结束（结束只认 done / failed / cancelled）。
  const pauses = steps.filter((node) => node.data.pauseAfter === true)
  if (pauses.length > 0) {
    const listed = pauses
      .map((node) => node.id)
      .sort(byId)
      .join(' / ')
    // 设定目标让主 agent 把整次执行当目标做完（长流程不做一半就停），跟微停对着干。
    if (document.settings?.setGoal !== false) {
      warning.push(
        mk(
          'warning',
          'pause_after_goal_conflict',
          `步骤 ${listed} 要等你确认才继续，但工作流开着「设定目标」——主 agent 会把这次执行当目标做完，不会停在中途。关掉「设定目标」，或去掉这几步的微停`,
        ),
      )
    }
    // 跳过 / 排队按运行状态判断上一次结束没有：微停期间不算结束，卡片会一直等。
    for (const node of document.nodes) {
      if (!isTrigger(node) || launchOf(node.data).overlap === 'parallel') continue
      warning.push(
        mk(
          'warning',
          'pause_after_trigger_overlap',
          `触发卡片 ${node.id} 选了「上次执行未结束时」跳过 / 排队：微停时这次执行不算结束，卡片会一直跳过或排队。把它改成「同时运行」，或去掉这几步的微停`,
          { node: node.id },
        ),
      )
    }
  }
  for (const edges of seenEdgeKeys.values()) {
    if (edges.length < 2) continue
    const first = edges[0]
    if (first === undefined) continue
    warning.push(
      mk(
        'warning',
        'duplicate_edge',
        `边 ${first.source} → ${first.target}（when=${edgeWhen(first) ?? '无条件'}）重复写了两遍——编译器渲染时去重`,
        { edge: first.id },
      ),
    )
  }
  // 两个被写的资源里放着同一个路径：它们其实是同一份东西，应该放进一个资源。
  const pathOwners = new Map<string, string[]>()
  for (const info of resources.values()) {
    if (info.writers.length === 0) continue
    const keys = new Set(
      info.resource.data.items
        .filter((item) => isWritable(item) && item.value.trim() !== '')
        .map((item) => outputKey(item.value)),
    )
    for (const key of keys) pathOwners.set(key, [...(pathOwners.get(key) ?? []), info.resource.id])
  }
  for (const [path, owners] of pathOwners) {
    if (owners.length < 2) continue
    warning.push(
      mk(
        'warning',
        'shared_output',
        `资源 ${[...owners].sort(byId).join(' / ')} 都写 ${path}——它们是同一份东西，放进一个资源再让各步骤连过来`,
        { node: owners[0] },
      ),
    )
  }
  for (const info of resources.values()) {
    const memory = memoryOf(info.resource.data)
    if (memory !== undefined && memoryItemsOk(info.resource.data)) {
      if (options.hasMemory !== undefined && !options.hasMemory(memory.memory)) {
        warning.push(
          mk(
            'warning',
            'memory_missing',
            `记忆 ${info.resource.id} 引用的「${memory.memory}」不在记忆库里（删掉了？），执行时会从空的开始攒`,
            { node: info.resource.id },
          ),
        )
      }
      if (memoryMisplaced(document, info.resource)) {
        warning.push(
          mk(
            'warning',
            'memory_misplaced',
            memory.type === 'step'
              ? `步骤记忆 ${info.resource.id} 没有步骤写它：连到它是哪一步的做法，或换成工作流记忆`
              : `工作流记忆 ${info.resource.id} 连在了步骤上：它是整个工作流的做法，不连线；一步的做法用步骤记忆`,
            { node: info.resource.id },
          ),
        )
      }
    }
    // 不止一个步骤整份写它：后写的会把先写的覆盖掉。
    const producers = info.writers.filter((writer) => !writer.update).map((writer) => writer.id)
    if (producers.length > 1 && memoryOf(info.resource.data) === undefined) {
      warning.push(
        mk(
          'warning',
          'resource_overwritten',
          `${[...producers].sort(byId).join(' / ')} 都整份写入资源 ${resourceTitle(info.resource)}——后写的会覆盖先写的；要接着写请把后面的改成「更新」`,
          { node: info.resource.id },
        ),
      )
    }
    // 同一步既读它又更新它：「更新」本来就是先读再在原文件上改，那条读线是重复的，画布上也多一根线。
    for (const writer of info.writers) {
      if (!writer.update) continue
      const read = document.edges.find(
        (edge) =>
          idKey(edge.source) === idKey(info.resource.id) &&
          idKey(edge.target) === idKey(writer.id) &&
          edgeKind(nodes, edge) === 'read',
      )
      if (read === undefined) continue
      warning.push(
        mk(
          'warning',
          'read_and_update',
          `${writer.id} 既读取又更新资源 ${resourceTitle(info.resource)}——「更新」已经包含先读，删掉那条读线就行`,
          { node: writer.id, edge: read.id },
        ),
      )
    }
    // 种类是「文件」、路径却以 / 结尾：计划里会写成「文件：…/」，执行者拿不准它是文件还是目录。
    for (const item of info.resource.data.items) {
      const value = item.value.trim()
      if (item.kind !== 'file' || !/[\\/]$/u.test(value)) continue
      warning.push(
        mk(
          'warning',
          'file_looks_folder',
          `资源 ${resourceTitle(info.resource)} 的文件项 ${value} 以 / 结尾，像是一个文件夹——是文件夹就把种类改成「文件夹」，计划里才会按目录交代`,
          { node: info.resource.id },
        ),
      )
    }
  }

  // ── 提示 ────────────────────────────────────────────────────
  for (const cycle of analysis.cycles) {
    if (cycle.backEdges.length > 1) {
      hint.push(
        mk(
          'hint',
          'multi_back_edges',
          `同一个循环体内出现多条回边（多环交叠）：${cycle.backEdges.join(' / ')}`,
          { node: cycle.entry },
        ),
      )
    }
  }
  for (const info of resources.values()) {
    if (info.writers.length === 0) continue
    const title = resourceTitle(info.resource)
    // 读它的步骤不在任何一个写它的步骤下游：执行到它时，这份东西可能还没写出来。
    for (const reader of info.readers) {
      if (info.writers.some((writer) => writer.id === reader)) continue
      const reached = info.writers.some((writer) => reaches(analysis, writer.id, reader))
      if (reached) continue
      hint.push(
        mk(
          'hint',
          'resource_order',
          `${reader} 读取资源 ${title}，但写它的步骤不在 ${reader} 的上游——执行到 ${reader} 时它可能还没写出来`,
          { node: reader },
        ),
      )
    }
  }

  for (const info of resources.values()) {
    // 写出来却没有步骤读：下游只拿到交接里的执行结果。写它的步骤里有终点（没有下游）的，算交给用户的成品，不提示。
    // 记忆不算：步骤记忆是那一步自己读写的，不交给下游。
    if (info.writers.length === 0 || info.readers.length > 0) continue
    if (memoryOf(info.resource.data) !== undefined) continue
    const terminal = info.writers.some(
      (writer) => (analysis.successors.get(writer.id) ?? []).length === 0,
    )
    if (terminal) continue
    hint.push(
      mk(
        'hint',
        'resource_unread',
        `${info.writers.map((writer) => writer.id).join(' / ')} 写资源「${resourceTitle(info.resource)}」，但没有步骤读它——下游只拿到交接里的执行结果；要用它就从资源连线到需要它的步骤`,
        { node: info.resource.id },
      ),
    )
  }

  const multiStep = steps.length > 1
  for (const node of steps) {
    const incoming = flow.filter((edge) => idKey(edge.target) === idKey(node.id))
    const outgoing = flow.filter((edge) => idKey(edge.source) === idKey(node.id))
    if (multiStep && incoming.length === 0 && outgoing.length === 0) {
      hint.push(
        mk('hint', 'stray_entry', `节点 ${node.id} 既没有上游也没有下游——孤立节点`, {
          node: node.id,
        }),
      )
    }

    const whens = new Set(
      outgoing
        .map((edge) => edgeWhen(edge))
        .filter((value): value is string => value !== undefined),
    )
    const preset = WELL_KNOWN_WHEN.filter((value) => whens.has(value))
    if (whens.size > 0 && preset.length === 1) {
      hint.push(
        mk(
          'hint',
          'branch_not_exhaustive',
          `节点 ${node.id} 的条件分支未穷尽：pass 与 fail 只出现了 ${preset[0]} 一个`,
          { node: node.id },
        ),
      )
    }
    for (const value of whens) {
      if (WELL_KNOWN_WHEN.includes(value as (typeof WELL_KNOWN_WHEN)[number])) continue
      // 自然语言条件是刻意的写法（由执行者判断），不提示；只提示自造的判定词。
      if (!isVerdictWhen(value)) continue
      hint.push(
        mk(
          'hint',
          'freeform_when',
          `节点 ${node.id} 用了自由文本 when=${value}——编译器只能原义引用，无法推断穷尽性`,
          { node: node.id },
        ),
      )
    }
  }

  // ── 合入读入阶段的问题 ──────────────────────────────────────
  for (const problem of extra) {
    if (problem.level === 'save') save.push(problem)
    else if (problem.level === 'compile') compile.push(problem)
    else if (problem.level === 'warning') warning.push(problem)
    else hint.push(problem)
  }

  return {
    save,
    compile,
    warning,
    hint,
    canLoad: save.length === 0,
    canCompile: compile.length === 0,
  }
}

/** 输入节点的字段规则（保存级）：问题一行、各段文字不超长、选项不太多。 */
function inputProblem(data: InputData): { message: string } | null {
  if (/[\r\n]/u.test(data.question)) {
    return { message: '问题不得包含换行（要多说几句请写在说明里）' }
  }
  const texts: [string | undefined, string][] = [
    [data.question, '问题'],
    [data.placeholder, '占位'],
    [data.hint, '说明'],
    [typeof data.default === 'string' ? data.default : undefined, '默认值'],
    ...(data.options ?? []).map((option): [string, string] => [option, '选项']),
  ]
  for (const [text, what] of texts) {
    const problem = text === undefined ? null : checkText(text, what)
    if (problem !== null) return problem
  }
  if ((data.options?.length ?? 0) > MAX_OPTIONS) {
    return { message: `选项不能超过 ${MAX_OPTIONS} 个` }
  }
  return null
}

/** skill 名的写法（DSH 的 kebab-case 约定）。 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** MCP 服务名的写法（DSH 里 MCP 服务的名字规则）。 */
const MCP_NAME = /^[A-Za-z0-9_-]{1,32}$/u

/** 资源里一项的写法与长度（保存级）。属性面板的编辑框也拿它当场提示。 */
export function itemProblem(item: ResourceItem): { message: string } | null {
  if (item.kind === 'text') {
    return codepointLength(item.value) > MAX_RESOURCE_TEXT_CODEPOINTS
      ? { message: `自定义内容不能超过 ${MAX_RESOURCE_TEXT_CODEPOINTS} 个字` }
      : null
  }
  const value = item.value.trim()
  if (CONTROL_CHARS.test(value)) return { message: '不能包含换行或控制字符' }
  if (codepointLength(value) > MAX_VALUE_CODEPOINTS) {
    return { message: `不能超过 ${MAX_VALUE_CODEPOINTS} 个字` }
  }
  if (item.kind === 'skill' && value !== '' && !SKILL_NAME.test(value)) {
    return { message: `skill 名 ${value} 不合法（小写字母、数字与 -）` }
  }
  if (item.kind === 'mcp' && value !== '' && !MCP_NAME.test(value)) {
    return {
      message: `MCP 服务名 ${value} 不合法（字母、数字、_ 和 -，最多 32 个字符）`,
    }
  }
  if ((item.kind === 'file' || item.kind === 'folder') && /^~([\\/]|$)/u.test(value)) {
    return { message: '不支持 ~（不会被展开），请写完整路径' }
  }
  if (item.note !== undefined) return checkText(item.note, '说明')
  return null
}

/** 资源节点的字段规则（保存级）：名字、描述、每一项的写法与长度、项数。 */
export function resourceProblem(data: ResourceData): { message: string } | null {
  if (data.label !== undefined) {
    const problem = checkLabel(data.label)
    if (problem !== null) return { message: `名字：${problem.message}` }
  }
  if (data.description !== undefined) {
    const problem = checkText(data.description, '描述')
    if (problem !== null) return problem
  }
  if (data.items.length > MAX_RESOURCE_ITEMS) {
    return { message: `一个资源最多放 ${MAX_RESOURCE_ITEMS} 项` }
  }
  for (const [index, item] of data.items.entries()) {
    const problem = itemProblem(item)
    if (problem !== null) return { message: `第 ${index + 1} 项：${problem.message}` }
  }
  return null
}

/**
 * 步骤节点端口声明规则（保存级）：
 * - 重复端口名（输入内重复、输出内重复）
 * - 空端口名
 * - 非法 type（必须是非空字符串）
 * - 同名同名跨 inputs/outputs 冲突
 * - required+multiple 允许
 */
export function checkPorts(ports: NodePorts, nodeId?: string): ValidationProblem[] {
  const problems: ValidationProblem[] = []
  const nodePrefix = nodeId !== undefined ? `节点 ${nodeId} 的` : ''
  const extra = nodeId !== undefined ? { node: nodeId } : {}

  const inputNames = new Set<string>()
  const inputDuplicates = new Set<string>()
  const outputNames = new Set<string>()
  const outputDuplicates = new Set<string>()

  if (Array.isArray(ports.inputs)) {
    for (const port of ports.inputs) {
      const name = typeof port.name === 'string' ? port.name.trim() : ''
      if (name === '') {
        problems.push(mk('save', 'port_name_empty', `${nodePrefix}端口名不能为空`, extra))
      } else if (inputNames.has(name)) {
        inputDuplicates.add(name)
      } else {
        inputNames.add(name)
      }

      if (typeof port.type !== 'string' || port.type.trim() === '') {
        problems.push(
          mk(
            'save',
            'port_type_invalid',
            `${nodePrefix}端口「${name || '(未命名)'}」type 不合法（必须是非空字符串）`,
            extra,
          ),
        )
      }
    }
  }

  for (const name of inputDuplicates) {
    problems.push(mk('save', 'port_name_duplicate', `${nodePrefix}输入端口名重复：${name}`, extra))
  }

  if (Array.isArray(ports.outputs)) {
    for (const port of ports.outputs) {
      const name = typeof port.name === 'string' ? port.name.trim() : ''
      if (name === '') {
        problems.push(mk('save', 'port_name_empty', `${nodePrefix}端口名不能为空`, extra))
      } else if (outputNames.has(name)) {
        outputDuplicates.add(name)
      } else {
        outputNames.add(name)
      }

      if (typeof port.type !== 'string' || port.type.trim() === '') {
        problems.push(
          mk(
            'save',
            'port_type_invalid',
            `${nodePrefix}端口「${name || '(未命名)'}」type 不合法（必须是非空字符串）`,
            extra,
          ),
        )
      }
    }
  }

  for (const name of outputDuplicates) {
    problems.push(mk('save', 'port_name_duplicate', `${nodePrefix}输出端口名重复：${name}`, extra))
  }

  for (const name of inputNames) {
    if (outputNames.has(name)) {
      problems.push(
        mk(
          'save',
          'port_name_conflict',
          `${nodePrefix}输入口与输出口存在同名冲突端口：${name}`,
          extra,
        ),
      )
    }
  }

  return problems
}

/**
 * 校验具名端口绑定规则（编译级）：
 * - E_BINDING_SOURCE_MISSING：源节点不存在
 * - E_BINDING_PORT_MISSING：源节点无该输出口 / 本节点无该输入口（未知端口名不静默接受）
 * - E_BINDING_NO_EDGE：源与目标之间无画布边
 * - E_BINDING_TYPE_INCOMPATIBLE：端口类型不兼容
 * - E_BINDING_REQUIRED_MISSING：必填输入未绑定
 */
export function checkBindings(
  document: WorkflowDocument,
  subtypes?: Record<string, string[]>,
): ValidationProblem[] {
  const problems: ValidationProblem[] = []
  const nodeMap = new Map<string, WorkflowNode>()
  for (const n of document.nodes) {
    nodeMap.set(idKey(n.id), n)
  }

  for (const node of document.nodes) {
    if (!isStep(node)) continue
    const inputs = node.data.ports?.inputs ?? []
    const inputMap = new Map<string, PortSpec>()
    for (const p of inputs) {
      if (p.name && p.name.trim() !== '') {
        inputMap.set(p.name.trim(), p)
      }
    }

    const bindings = node.data.bindings ?? {}

    // 1. 检查 bindings 中的每一项绑定
    for (const [rawInputName, binding] of Object.entries(bindings)) {
      const inputName = rawInputName.trim()
      const extra = { node: node.id }

      // 本节点无该输入口（未知端口名不静默接受）
      if (!inputMap.has(inputName)) {
        problems.push(
          mk(
            'compile',
            'E_BINDING_PORT_MISSING',
            `节点 ${node.id} 不存在输入端口「${rawInputName}」`,
            extra,
          ),
        )
        continue
      }

      if (!binding || typeof binding !== 'object') continue

      const sourceId = typeof binding.node === 'string' ? binding.node.trim() : ''
      const sourcePort = typeof binding.port === 'string' ? binding.port.trim() : ''

      const sourceNode = nodeMap.get(idKey(sourceId))
      if (!sourceNode) {
        problems.push(
          mk(
            'compile',
            'E_BINDING_SOURCE_MISSING',
            `节点 ${node.id} 的输入「${inputName}」绑定的源节点「${sourceId}」不存在`,
            extra,
          ),
        )
        continue
      }

      // 源节点无该输出口
      const sourceOutputs = (isStep(sourceNode) ? sourceNode.data.ports?.outputs : undefined) ?? []
      const sourcePortSpec = sourceOutputs.find((p) => p.name.trim() === sourcePort)
      if (!sourcePortSpec) {
        problems.push(
          mk(
            'compile',
            'E_BINDING_PORT_MISSING',
            `源节点 ${sourceId} 不存在输出端口「${sourcePort}」`,
            extra,
          ),
        )
        continue
      }

      // 源与目标之间无画布边
      const hasEdge = document.edges.some(
        (e) => idKey(e.source) === idKey(sourceId) && idKey(e.target) === idKey(node.id),
      )
      if (!hasEdge) {
        problems.push(
          mk(
            'compile',
            'E_BINDING_NO_EDGE',
            `源节点 ${sourceId} 与目标节点 ${node.id} 之间无画布边`,
            extra,
          ),
        )
        continue
      }

      // 端口类型不兼容
      const targetPortSpec = inputMap.get(inputName)
      if (targetPortSpec === undefined) continue
      if (!portTypesCompatible(sourcePortSpec.type, targetPortSpec.type, subtypes)) {
        problems.push(
          mk(
            'compile',
            'E_BINDING_TYPE_INCOMPATIBLE',
            `源端口「${sourcePort}」（类型 ${sourcePortSpec.type}）与目标输入「${inputName}」（类型 ${targetPortSpec.type}）类型不兼容`,
            extra,
          ),
        )
      }
    }

    // 2. 检查必填输入未绑定
    for (const inputSpec of inputs) {
      if (inputSpec.required === true) {
        const trimmedName = inputSpec.name.trim()
        const b = bindings[trimmedName] ?? bindings[inputSpec.name]
        if (
          !b ||
          typeof b.node !== 'string' ||
          b.node.trim() === '' ||
          typeof b.port !== 'string' ||
          b.port.trim() === ''
        ) {
          problems.push(
            mk(
              'compile',
              'E_BINDING_REQUIRED_MISSING',
              `节点 ${node.id} 的必填输入「${inputSpec.name}」未绑定`,
              { node: node.id },
            ),
          )
        }
      }
    }
  }

  return problems
}

/** 两端都在、但种类不成立的线错在哪。 */
function invalidReason(source: WorkflowNode | undefined, target: WorkflowNode | undefined): string {
  if ((source !== undefined && isTrigger(source)) || (target !== undefined && isTrigger(target))) {
    return '触发卡片不连线——它触发的是整个工作流'
  }
  if (target !== undefined && isInput(target)) return '不能连进输入节点——输入只往外连到步骤'
  if (source !== undefined && isInput(source)) return '输入节点只能连到步骤'
  return '资源不能直接连到资源'
}

/** 从步骤 `from` 沿步骤间的线（含回边）能不能走到 `to`。 */
function reaches(analysis: GraphAnalysis, from: string, to: string): boolean {
  const seen = new Set([idKey(from)])
  const queue = [from]
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const next of analysis.successors.get(current) ?? []) {
      if (idKey(next) === idKey(to)) return true
      if (seen.has(idKey(next))) continue
      seen.add(idKey(next))
      queue.push(next)
    }
  }
  return false
}
