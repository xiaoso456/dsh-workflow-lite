/**
 * dsh-workflow-lite — 从 SpecRune 任务现场生成一张派生图（**不落盘**）。
 *
 * 图里的每一项都能从任务数据算回来：步骤来自 `workflow.md`，资源来自任务目录里的产物文件，
 * 位置按顺序算。所以派生图没有文件，也不该有文件（req:plugins/dsh-plugin-conventions#derived-not-persisted
 * 是 SpecRune 侧的同一判据）。
 *
 * **图是静态的、状态是动态的**：当前步骤不进图结构（进了图内容就随进度变，实例的 planId
 * 跟着变，等于每次推进都重建实例）。当前步骤由实例状态表达，见 `host/specruneTask.ts`。
 *
 * @module @xiaoso/dsh-workflow-lite/host/deriveGraph
 */

import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { MAX_NAME_CODEPOINTS } from '../shared/limits.ts'
import { checkName } from '../shared/naming.ts'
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

/** 任务目录里会被做成资源节点的产物（按这个顺序）。 */
const ARTIFACTS = ['prd.md', 'design.md', 'implement.md', 'review.md'] as const

/** 步骤节点纵向间距（画布像素）。 */
const STEP_GAP = 132
/** 资源节点纵向间距。 */
const RESOURCE_GAP = 180
/** 资源节点在步骤左侧多远。 */
const RESOURCE_X = -380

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

/** 任务目录里存在的产物文件 → 资源节点。 */
function artifactNodes(task: TaskFact): WorkflowNode[] {
  const nodes: WorkflowNode[] = []
  ARTIFACTS.forEach((file, index) => {
    const path = join(task.taskDir, file)
    if (!existsSync(path)) return
    const items: ResourceItem[] = [
      {
        kind: 'file',
        value: path,
        note: `SpecRune 任务 ${task.taskRef} 的 ${file}，只读。`,
      },
    ]
    nodes.push({
      id: `task-${file.replace(/\.md$/u, '')}`,
      type: RESOURCE_TYPE,
      position: { x: RESOURCE_X, y: index * RESOURCE_GAP },
      data: { label: file, description: `跟随任务产物：${file}`, items },
    })
  })
  return nodes
}

/**
 * 生成派生图。步骤按 `workflow.md` 的顺序排成一列，资源节点在左侧（不连线 = 交给整个工作流）。
 *
 * @param input.task - 任务事实。
 * @param input.steps - `workflow.md` 里的步骤（空 = 只放一个「任务」节点，仍可打开看）。
 */
export function deriveDocument(input: {
  task: TaskFact
  steps: readonly WorkflowStep[]
}): WorkflowDocument {
  const { task, steps } = input
  const nodes: WorkflowNode[] = []
  const edges: WorkflowEdge[] = []

  if (steps.length === 0) {
    nodes.push({
      id: 'task',
      type: NODE_TYPE,
      position: { x: 0, y: 0 },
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
      nodes.push({
        id: step.id,
        type: NODE_TYPE,
        position: { x: 0, y: index * STEP_GAP },
        data: {
          label: step.title,
          description: `SpecRune 任务 ${task.taskRef} 的第 ${step.id} 步`,
          prompt: stepPrompt(task, step),
        },
      } satisfies StepNode)
    })
    for (let index = 1; index < steps.length; index += 1) {
      const source = steps[index - 1] as WorkflowStep
      const target = steps[index] as WorkflowStep
      edges.push({
        id: `${source.id}->${target.id}`,
        source: source.id,
        target: target.id,
        sourceHandle: null,
        targetHandle: null,
      })
    }
  }

  nodes.push(...artifactNodes(task))

  return {
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { outputRoot: task.taskRef },
  }
}
