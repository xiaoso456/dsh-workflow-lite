/**
 * 派生图的**结构不变量**（不是具体快照）：对用户机器上真实的投影跑一遍，
 * 任何「步骤乱序 / 孤立节点」都会红。数据不在（CI）时跳过。
 *
 * 对应 2026-12-07 两次真实事故：补步骤追加末尾 → 1.1 排到最后；重算覆盖投影 → 实例只剩一步。
 * @module tests/host/derivedInvariants
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertGraphShape,
  deriveDocument,
  resolveSteps,
  type ShownStep,
  type TaskFact,
} from '../../src/host/deriveGraph.ts'
import type { WorkflowStep } from '../../src/host/workflowSteps.ts'
import { isStep } from '../../src/shared/model.ts'
import { validateDocument } from '../../src/shared/validate.ts'

const PROJECTIONS = join(homedir(), '.dsh', 'workflow-lite', 'projections')

/** 从 workflow.md 取步骤定义（`#### 1.1 Title`）。 */
function defsFromWorkflow(path: string): WorkflowStep[] {
  if (!existsSync(path)) return []
  const text = readFileSync(path, 'utf8')
  const out: WorkflowStep[] = []
  for (const match of text.matchAll(/^#### (\d+\.\d+)\s+(.+)$/gmu)) {
    out.push({ id: match[1] as string, title: (match[2] as string).trim() })
  }
  return out
}

describe('派生图结构不变量（真实投影）', () => {
  const files = existsSync(PROJECTIONS)
    ? readdirSync(PROJECTIONS).filter((name) => name.endsWith('.json'))
    : []

  it.skipIf(files.length === 0)(
    '所有投影经 resolveSteps 后：步骤顺序单调、非单步图无孤立节点',
    () => {
      const failures: string[] = []
      const defsCache = new Map<string, WorkflowStep[]>()
      for (const file of files) {
        let parsed: { task?: TaskFact; steps?: ShownStep[]; document?: unknown }
        try {
          parsed = JSON.parse(readFileSync(join(PROJECTIONS, file), 'utf8'))
        } catch {
          continue
        }
        const task = parsed.task
        if (task === undefined) continue
        // 每个投影用它自己仓库的 workflow.md（定义可能不同）。
        let defs = defsCache.get(task.repoRoot)
        if (defs === undefined) {
          defs = defsFromWorkflow(join(task.repoRoot, '.specrune', 'workflow.md'))
          defsCache.set(task.repoRoot, defs)
        }
        if (defs.length === 0) continue
        const steps = resolveSteps({
          defs,
          phase: task.phase,
          projection: { steps: parsed.steps ?? [], document: parsed.document as never },
          fresh: [],
          taskDir: task.taskDir,
        })
        const document = deriveDocument({ task, steps })
        const problems = assertGraphShape(document, defs)
        if (problems.length > 0) failures.push(`${file}: ${problems.join('; ')}`)
        // 步骤集合单一来源：`resolveSteps` 返回的就是图里画的（不能一个返回、一个静默剔除）。
        const inDoc = document.nodes.filter(isStep).map((node) => node.id)
        const onlyInSteps = steps.map((step) => step.id).filter((id) => !inDoc.includes(id))
        if (onlyInSteps.length > 0) {
          failures.push(`${file}: resolveSteps 有但图里没有：${onlyInSteps.join(', ')}`)
        }
        // 反向也要一致：图里有、`resolveSteps` 没返回 → 说明图是自己另算的。
        const onlyInDoc = inDoc.filter((id) => !steps.some((step) => step.id === id))
        if (onlyInDoc.length > 0) {
          failures.push(`${file}: 图里有但 resolveSteps 没有：${onlyInDoc.join(', ')}`)
        }
        // 同一条边不能既无条件又带条件（会让 2.2 报 mixed、前驱重复）。
        const perTarget = new Map<string, string[]>()
        for (const edge of document.edges) {
          if (edge.source.startsWith('task-') || edge.target.startsWith('task-')) continue
          const list = perTarget.get(edge.target) ?? []
          list.push(edge.source)
          perTarget.set(edge.target, list)
        }
        for (const [target, sources] of perTarget) {
          if (new Set(sources).size !== sources.length) {
            failures.push(`${file}: 步骤 ${target} 有重复前驱 ${sources.join(',')}`)
          }
        }
        if (
          validateDocument(document, { workflowName: file, maxNodes: 500 }).warning.some(
            (problem) => problem.code === 'mixed_conditional_edges',
          )
        ) {
          failures.push(`${file}: 报 mixed_conditional_edges`)
        }
        // 步骤集合不能退化成单步（真实任务都走过多步）。
        if ((parsed.steps ?? []).length > 1 && document.nodes.filter(isStep).length <= 1) {
          failures.push(`${file}: 步骤退化成 ${document.nodes.filter(isStep).length} 步`)
        }
      }
      expect(failures).toEqual([])
    },
  )
})
