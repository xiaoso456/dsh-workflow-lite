/**
 * dsh-workflow-lite — 从 SpecRune 任务现场生成一张派生图（**图内容不落盘**）。
 *
 * 图里的每一项都能从任务数据算回来：步骤来自 `workflow.md` 与会话里已触发的 `--step`，
 * 资源来自任务目录里的产物文件，位置按顺序算。所以派生图没有图文件，也不该有
 * （req:plugins/dsh-plugin-conventions#derived-not-persisted 是 SpecRune 侧的同一判据）。
 * 例外是**用户摆的节点位置与视口**（算不回来）：单独存在 `layouts/<图名>.json`，
 * 见 `host/store/layouts.ts`。
 *
 * **图只画已触发（或按阶段补全）的步骤，状态是动态的**：步骤集合随对话推进而增长，但当前步骤
 * 不进图结构（进了图内容就随每一步变，实例的 planId 跟着变，等于每次推进都重建实例）。当前
 * 步骤由实例状态表达，见 `host/specruneTask.ts`。
 *
 * @module @xiaoso/dsh-workflow-lite/host/deriveGraph
 */

import { existsSync } from 'node:fs'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { presetAppearance } from '../shared/appearance.ts'
import { defaultView } from '../shared/display.ts'
import { MAX_NAME_CODEPOINTS } from '../shared/limits.ts'
import { makeEdgeId } from '../shared/model.ts'
import { checkName } from '../shared/naming.ts'
import { WORKSPACE_ROOT } from '../shared/outputPaths.ts'
import {
  NODE_TYPE,
  RESOURCE_TYPE,
  type ResourceItem,
  type StepNode,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../shared/types.ts'
import type { WorkflowStep } from './workflowSteps.ts'

/** `specrune-task` 服务交过来的任务事实（字段见 `.specrune/spec/plugins/workflow-lite-bridge.md`）。 */
export interface TaskFact {
  /** 仓库内相对路径，原样（不做归一）。 */
  taskRef: string
  /** 任务目录绝对路径。 */
  taskDir: string
  /** 仓库根绝对路径。 */
  repoRoot: string
  title: string
  /** 原始状态（`planning` / `in_progress` / `completed` / 自定义）。 */
  status: string
  /** 绘制用的语义阶段。 */
  phase: 'plan' | 'execute' | 'finish'
  /** 指针指向的目录已不存在。 */
  stale: boolean
}

/** 派生图的图名。 */
export const FOLLOW_SOURCE = 'specrune' as const

/** 任务目录里会被做成资源节点的产物（按这个顺序）与它们的中文名。 */
const ARTIFACTS = [
  { file: 'prd.md', label: '任务 PRD' },
  { file: 'design.md', label: '设计文档' },
  { file: 'implement.md', label: '实施计划' },
  { file: 'review.md', label: '审查报告' },
] as const

/** 步骤那一列的起点与纵向间距（与旧图一致）。 */
const STEP_X = 80
const STEP_Y = 80
const STEP_GAP = 132
/** 资源那一列的起点与纵向间距。 */
const RESOURCE_X = 520
const RESOURCE_Y = 80
const RESOURCE_GAP = 256

/** 产物文件的节点 id（`task-prd` 这种）。 */
function artifactId(file: string): string {
  return `task-${file.replace(/\.md$/u, '')}`
}

/**
 * SpecRune 步骤 → 步骤库预设（方案 A：映射与预设都在 workflow-lite 端）。
 * 预设只提供展示数据（中文名、icon、color、文案），节点 id 仍是步骤编号。
 */
export interface SpecruneStepPreset {
  /** 步骤库预设 id（`shared/appearance.ts` 的 `KIND_LOOK` 认得它）。 */
  preset: string
  /** 卡片上的中文名（与 `i18n/library.ts` 的中文一致）。 */
  label: string
  /** 一句话说明（给人看，不进计划）。 */
  description: string
}

/** 14 个 SpecRune 步骤的预设映射；未知步骤回退 `workflow.md` 的标题、不带头像与颜色。 */
export const SPECRUNE_STEP_PRESETS: Readonly<Record<string, SpecruneStepPreset>> = {
  '1.0': { preset: 'create-task', label: '创建任务', description: '建任务目录与 prd 骨架' },
  '1.1': { preset: 'explore', label: '需求探索', description: '把需求问清楚，写下验收标准' },
  '1.2': { preset: 'research', label: '调研', description: '查资料，定取舍' },
  '1.3': { preset: 'context', label: '配置上下文', description: '挑规范与技能，定注入内容' },
  '1.4': { preset: 'activate', label: '激活任务', description: '把会话绑到这个任务上' },
  '1.5': { preset: 'criteria', label: '完成标准', description: '写清验收条件' },
  '2.1': { preset: 'implement', label: '实现', description: '按计划动手改' },
  '2.2': { preset: 'review', label: '审查', description: '独立检查，给出通过与否' },
  '2.3': { preset: 'fix', label: '修复', description: '按审查结论逐条修' },
  '2.4': { preset: 'rollback', label: '回滚', description: '撤销这一步的改动' },
  '3.1': { preset: 'retrospective', label: '调试复盘', description: '把这次的问题归因' },
  '3.2': { preset: 'spec-update', label: '更新规范', description: '把学到的写回规范' },
  '3.3': { preset: 'commit', label: '提交', description: '提交这一轮的改动' },
  '3.4': { preset: 'report', label: '汇总', description: '写给人看的结论' },
}

/** `execute` 阶段的第一个步骤：没有当前步骤时，图补到这里为止。 */
const EXECUTE_FIRST_STEP = '2.1'

/**
 * 一步都没触发时，按阶段补全**已完成**的步骤：`finish` 是全部（任务完成，流程图完整）、
 * `execute` 从 1.0 到该阶段第一个步骤（2.1）、`plan` 是规划阶段（`1.` 前缀）的全部。
 * 进行中只补到能确定的进度，**不预绘未来步骤**。
 *
 * `execute` **不读当前步骤**：读得到当前步骤就说明会话里有 `--step`，触发集合非空、这张图只画
 * 已触发的步骤——「到当前步骤」在这条分支上永远不可达（R1-2）。
 */
function completedSteps(steps: readonly WorkflowStep[], phase: TaskFact['phase']): WorkflowStep[] {
  if (phase === 'finish') return [...steps]
  if (phase === 'plan') return steps.filter((step) => step.id.startsWith('1.'))
  const exact = steps.findIndex((step) => step.id === EXECUTE_FIRST_STEP)
  // `workflow.md` 里没有 2.1 时退回该阶段的第一个步骤。
  const end = exact >= 0 ? exact : steps.findIndex((step) => step.id.startsWith('2.'))
  return end < 0 ? [] : steps.slice(0, end + 1)
}

/**
 * 派生图要显示的步骤：有已触发的步骤时按 `workflow.md` 顺序只画它们（不回归）；一步都没触发时
 * 按阶段补全已完成的步骤（见 {@link completedSteps}）。
 */
export function shownSteps(
  steps: readonly WorkflowStep[],
  triggered: readonly string[],
  phase: TaskFact['phase'],
): WorkflowStep[] {
  const fired = new Set(triggered)
  const shown = steps.filter((step) => fired.has(step.id))
  if (shown.length > 0) return shown
  return completedSteps(steps, phase)
}

/** 特殊出边：审查未通过去修复、通过去更新规范。 */
const STEP_BRANCHES: Readonly<Record<string, string>> = {
  '2.2->2.3': 'fail',
  '2.2->3.2': 'pass',
}

/** 回环：修完回到实现（两端都在才画）。 */
const STEP_LOOPS: readonly (readonly [string, string])[] = [['2.3', '2.1']]

/** 资源读写边（步骤 → 资源 = 写，资源 → 步骤 = 读）；两端都在才画。 */
const RESOURCE_EDGES: readonly { step: string; file: string; read?: true }[] = [
  { step: '1.1', file: 'prd.md' },
  { step: '1.1', file: 'design.md' },
  { step: '1.1', file: 'implement.md' },
  { step: '2.1', file: 'prd.md', read: true },
  { step: '2.1', file: 'design.md', read: true },
  { step: '2.1', file: 'implement.md', read: true },
  { step: '2.2', file: 'review.md' },
  { step: '2.3', file: 'review.md', read: true },
]

/**
 * 标题 → 图名：空格与 Windows 非法字符换成 `-`，合并连续 `-`、去掉首尾 `-`/`.`，
 * 截断到 64 码点；清洗后不合法（全符号、Windows 保留名等）回空串，由调用方回落目录名。
 */
export function cleanWorkflowName(title: string): string {
  const replaced = title
    .normalize('NFC')
    .replace(/[<>:"/\\|?*：\s]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[-.]+|[-.]+$/gu, '')
  const limited = [...replaced]
    .slice(0, MAX_NAME_CODEPOINTS)
    .join('')
    .replace(/[-.]+$/gu, '')
  return checkName(limited) === null ? limited : ''
}

/**
 * 给一个任务分配图名：标题清洗后优先；同名冲突加任务目录名后缀，再冲突加序号。
 *
 * 判断「同一张图」用 `title`（`task rename` 会改目录名但 `title` 不变），
 * 所以调用方应先把已占用的名字传进来。
 */
export function workflowNameFor(
  task: Pick<TaskFact, 'title' | 'taskDir'>,
  taken: Iterable<string> = [],
): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()))
  const dirName = basename(task.taskDir)
  const base = cleanWorkflowName(task.title) || cleanWorkflowName(dirName) || 'specrune-task'
  if (!used.has(base.toLowerCase())) return base
  const suffix = cleanWorkflowName(dirName) || 'task'
  let candidate = cleanWorkflowName(`${base}-${suffix}`) || `${base}-task`
  let index = 2
  while (used.has(candidate.toLowerCase())) {
    candidate = cleanWorkflowName(`${base}-${suffix}-${index}`) || `${base}-task-${index}`
    index += 1
  }
  return candidate
}

/** 一个步骤的提示词：任务坐标 + 步骤标题 + 该看什么。 */
function stepPrompt(task: TaskFact, step: WorkflowStep): string {
  return [
    `你在跟随 SpecRune 任务 \`${task.taskRef}\`，现在是第 ${step.id} 步：${step.title}。`,
    '',
    '先读任务目录下的 prd.md / design.md / implement.md（存在哪个读哪个），按 implement.md 的清单推进这一步；',
    '完成后把对应的 checkbox 勾上，并继续下一步。任务目录见资源卡（只读）。',
  ].join('\n')
}

/**
 * 步骤节点：编号 + 预设中文名 / icon / color，未知步骤退回编号 + `workflow.md` 的标题。
 * 编号是 SpecRune 的步骤坐标（`1.1`、`2.1`），卡片上一眼能对上 `--step`。
 */
function stepNode(task: TaskFact, step: WorkflowStep, index: number): StepNode {
  const preset = SPECRUNE_STEP_PRESETS[step.id]
  const look = preset === undefined ? undefined : presetAppearance(preset.preset)
  return {
    id: step.id,
    type: NODE_TYPE,
    position: { x: STEP_X, y: STEP_Y + index * STEP_GAP },
    data: {
      label: preset === undefined ? `${step.id} ${step.title}` : `${step.id} ${preset.label}`,
      description: preset?.description ?? `SpecRune 任务 ${task.taskRef} 的第 ${step.id} 步`,
      ...(look === undefined ? {} : { icon: look.icon, color: look.color }),
      prompt: stepPrompt(task, step),
    },
  }
}

/**
 * 资源里写的路径：**仓库根相对**（`run/file` 按实例 cwd = `repoRoot` 解析，
 * `join(cwd, value)` 正好落回任务目录）。任务目录不在仓库根下（异常场景）时回退绝对路径：
 * 预览会失败，但不影响图结构。
 */
function artifactValue(task: TaskFact, file: string): string {
  const full = join(task.taskDir, file)
  const rel = relative(task.repoRoot, full)
  const outside = rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
  return outside ? full : rel
}

/** 任务目录里存在的产物文件 → 资源节点（中文名，按存在顺序排一列，相邻间隔 256）。 */
function artifactNodes(task: TaskFact): { nodes: WorkflowNode[]; ids: Map<string, string> } {
  const nodes: WorkflowNode[] = []
  const ids = new Map<string, string>()
  let index = 0
  for (const artifact of ARTIFACTS) {
    const path = join(task.taskDir, artifact.file)
    if (!existsSync(path)) continue
    const id = artifactId(artifact.file)
    const items: ResourceItem[] = [
      {
        kind: 'file',
        value: artifactValue(task, artifact.file),
        note: `SpecRune 任务 ${task.taskRef} 的 ${artifact.file}，只读。`,
      },
    ]
    nodes.push({
      id,
      type: RESOURCE_TYPE,
      position: { x: RESOURCE_X, y: RESOURCE_Y + index * RESOURCE_GAP },
      data: {
        label: artifact.label,
        description: `跟随任务产物：${artifact.file}`,
        items,
        // 默认开着画布展示（模板视图也认）：卡片上直接看到 md，点开走 `run/file` 的派生分支。
        // 任务产物都是 Markdown，展示项固定是第 0 项。展示区高 200：整张卡 38 + 200 = 238，
        // 资源列间距 256 放得下（默认 m 的 232 会让相邻两张叠 14px）。
        view: { ...defaultView('markdown', 0), height: 200 },
      },
    })
    ids.set(artifact.file, id)
    index += 1
  }
  return { nodes, ids }
}

/**
 * 生成派生图：要画的步骤排一列（`x=80`、间隔 132），任务产物排一列（`x=520`、间隔 256），
 * 步骤链与资源读写边只在两端都存在时生成。
 *
 * @param input.task - 任务事实。
 * @param input.steps - 已触发（或按阶段补全）的步骤；空 = 只放一个「任务」节点，仍可打开看。
 */
export function deriveDocument(input: {
  task: TaskFact
  steps: readonly WorkflowStep[]
}): WorkflowDocument {
  const { task, steps } = input
  const nodes: WorkflowNode[] = []
  const edges: WorkflowEdge[] = []
  const stepIds = new Set(steps.map((step) => step.id))

  const addEdge = (source: string, target: string, when?: string): void => {
    const id = makeEdgeId(source, target, when)
    if (edges.some((edge) => edge.id === id)) return
    edges.push({
      id,
      source,
      target,
      sourceHandle: null,
      targetHandle: null,
      ...(when === undefined ? {} : { data: { when } }),
    })
  }

  if (steps.length === 0) {
    nodes.push({
      id: 'task',
      type: NODE_TYPE,
      position: { x: STEP_X, y: STEP_Y },
      data: {
        label: task.title,
        description: `SpecRune 任务 ${task.taskRef}`,
        prompt: [
          `你在跟随 SpecRune 任务 \`${task.taskRef}\`。`,
          '先读任务目录下的 prd.md / design.md / implement.md，按 implement.md 的清单推进。',
        ].join('\n'),
      },
    } satisfies StepNode)
  } else {
    steps.forEach((step, index) => {
      nodes.push(stepNode(task, step, index))
    })
    // 相邻步骤连成链；2.2 的两条出边带条件（未通过 / 通过）。
    for (let index = 1; index < steps.length; index += 1) {
      const source = steps[index - 1] as WorkflowStep
      const target = steps[index] as WorkflowStep
      addEdge(source.id, target.id, STEP_BRANCHES[`${source.id}->${target.id}`])
    }
    for (const [source, target] of STEP_LOOPS) {
      if (stepIds.has(source) && stepIds.has(target)) addEdge(source, target)
    }
    // 通过分支：2.2 与 3.2 都在时画（相邻时上面已经画过，`addEdge` 去重）。
    if (stepIds.has('2.2') && stepIds.has('3.2')) {
      addEdge('2.2', '3.2', STEP_BRANCHES['2.2->3.2'])
    }
  }

  const artifacts = artifactNodes(task)
  nodes.push(...artifacts.nodes)
  // 资源读写边只连已触发的步骤与存在的产物。
  for (const rule of RESOURCE_EDGES) {
    const resource = artifacts.ids.get(rule.file)
    if (resource === undefined || !stepIds.has(rule.step)) continue
    if (rule.read === true) addEdge(resource, rule.step)
    else addEdge(rule.step, resource)
  }

  return {
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    // 产出根目录 = 仓库根（`.`）：资源路径是**仓库根相对**的（`.specrune/tasks/<task>/…`）。
    // `run/file` 对「被步骤写的资源」会先拼产出根目录（`itemLocation` → `resolveItemPath`），
    // 这里若写 taskRef，相对路径会被拼成 `.specrune/tasks/<task>/.specrune/tasks/<task>/…`。
    // 派生图不可执行，这个字段只影响资源路径解析。
    settings: { outputRoot: WORKSPACE_ROOT },
  }
}
