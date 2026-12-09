/**
 * `deriveGraph`：从任务事实现场生成派生图（只画有证据的步骤、预设映射、
 * 资源读写边、位置、图名清洗与冲突）。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertGraphShape,
  cleanWorkflowName,
  deriveDocument,
  markActiveStep,
  resolveSteps,
  SPECRUNE_STEP_PRESETS,
  shownSteps,
  type TaskFact,
  workflowNameFor,
} from '../../src/host/deriveGraph.ts'
import { resolveRunFile } from '../../src/host/runs/files.ts'
import type { TriggeredStep, WorkflowStep } from '../../src/host/workflowSteps.ts'
import { presetAppearance } from '../../src/shared/appearance.ts'
import { defaultView, displayOf } from '../../src/shared/display.ts'
import { isResource } from '../../src/shared/model.ts'
import {
  NODE_TYPE,
  RESOURCE_TYPE,
  type StepNode,
  type WorkflowDocument,
} from '../../src/shared/types.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wl-derive-'))
  await mkdir(root, { recursive: true })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const task = (overrides: Partial<TaskFact> = {}): TaskFact => ({
  taskRef: '.specrune/tasks/12-01-demo',
  taskDir: root,
  repoRoot: root,
  title: '演示任务：派生图',
  status: 'in_progress',
  phase: 'execute',
  stale: false,
  ...overrides,
})

const steps = [
  { id: '1.1', title: 'Requirement exploration' },
  { id: '1.2', title: 'Research' },
  { id: '2.1', title: 'Implement' },
]

const write = (...files: string[]): Promise<unknown[]> =>
  Promise.all(files.map((file) => writeFile(join(root, file), `# ${file}\n`)))

/** 已触发的步骤（主会话）。 */
const fired = (...ids: string[]): TriggeredStep[] => ids.map((id) => ({ id, via: 'main' }))

describe('shownSteps', () => {
  const workflow = [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: 'Requirement exploration' },
    { id: '1.2', title: 'Research' },
    { id: '1.4', title: 'Activate task' },
    { id: '2.1', title: 'Implement' },
    { id: '2.2', title: 'Review' },
    { id: '3.4', title: 'Wrap-up' },
  ]
  const ids = (steps: readonly WorkflowStep[]): string[] => steps.map((step) => step.id)

  it('有已触发的步骤：只画它们，按 workflow.md 顺序（不按触发顺序）', () => {
    expect(ids(shownSteps(workflow, fired('2.2', '1.1'), 'execute'))).toEqual(['1.1', '2.2'])
    // 任务完成也一样：有触发集合就只画触发集合（不补全）。
    expect(ids(shownSteps(workflow, fired('2.2', '1.1'), 'finish'))).toEqual(['1.1', '2.2'])
  })

  it('触发集合里全是步骤表外的编号：退回该阶段第一步', () => {
    expect(ids(shownSteps(workflow, fired('9.9'), 'execute'))).toEqual(['2.1'])
  })

  it('plan + 空触发：只画规划阶段第一步（1.1，跳过必然做过的 1.0）', () => {
    expect(ids(shownSteps(workflow, [], 'plan'))).toEqual(['1.1'])
  })

  it('execute + 空触发：只画 2.1（不再补 1.0–1.5）', () => {
    expect(ids(shownSteps(workflow, [], 'execute'))).toEqual(['2.1'])
  })

  it('finish + 空触发：只画 3.4（不补全 14 步）', () => {
    expect(ids(shownSteps(workflow, [], 'finish'))).toEqual(['3.4'])
  })

  it('任务 F 场景：create/start/implement/check 之后只画 1.0/1.4/2.1/2.2（req 7/2.2 回归）', () => {
    // 任务 F 的真实边界：没有 --step，只有命令信号与派发记录。
    const shown = shownSteps(
      workflow,
      [
        { id: '1.0', via: 'main', signal: true },
        { id: '1.4', via: 'main', signal: true },
        { id: '2.1', via: 'subagent', signal: true },
        { id: '2.2', via: 'subagent', signal: true },
      ],
      'execute',
    )
    expect(shown.map((step) => step.id)).toEqual(['1.0', '1.4', '2.1', '2.2'])
    expect(shown.find((step) => step.id === '2.2')?.via).toBe('subagent')
    expect(shown.map((step) => step.id)).not.toContain('1.2')
  })

  it('有证据就只画证据：不再出现「没触发调研却有调研节点」（req 7）', () => {
    const shown = shownSteps(workflow, fired('1.0', '1.4', '2.1', '2.2'), 'execute')
    expect(ids(shown)).toEqual(['1.0', '1.4', '2.1', '2.2'])
    expect(ids(shown)).not.toContain('1.2')
  })

  it('阶段第一步不在表里时按同阶段前缀回落；没有步骤时回空', () => {
    const withoutFirst = [{ id: '2.3', title: 'Fix' }]
    expect(ids(shownSteps(withoutFirst, [], 'execute'))).toEqual(['2.3'])
    expect(shownSteps([], [], 'plan')).toEqual([])
    expect(shownSteps([], [], 'finish')).toEqual([])
  })

  it('保留触发时间 at（派生实例据此给甘特条真实区间）', () => {
    const shown = shownSteps(
      workflow,
      [
        { id: '1.1', via: 'main', at: 1_000 },
        { id: '2.1', via: 'subagent', at: 2_000 },
      ],
      'execute',
    )
    expect(shown).toEqual([
      { id: '1.1', title: 'Requirement exploration', at: 1_000 },
      { id: '2.1', title: 'Implement', via: 'subagent', at: 2_000 },
    ])
  })
})

describe('shownSteps：触发来源', () => {
  const workflow = [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: 'Requirement exploration' },
    { id: '2.1', title: 'Implement' },
    { id: '2.2', title: 'Review' },
  ]

  it('子代理触发的步骤带 via，主会话触发的没有', () => {
    const shown = shownSteps(
      workflow,
      [
        { id: '1.1', via: 'main' },
        { id: '2.1', via: 'subagent' },
      ],
      'execute',
    )
    expect(shown).toEqual([
      { id: '1.1', title: 'Requirement exploration' },
      { id: '2.1', title: 'Implement', via: 'subagent' },
    ])
  })

  it('空触发只画阶段第一步：没有来源（不冒充子代理）', () => {
    const shown = shownSteps(workflow, [], 'execute')
    expect(shown.every((step) => step.via === undefined)).toBe(true)
  })

  it('只有命令 / 派发信号（不是 --step）：也只画信号步骤', () => {
    const shown = shownSteps(
      workflow,
      [
        { id: '1.0', via: 'main', signal: true },
        { id: '2.2', via: 'subagent', signal: true },
      ],
      'execute',
    )
    expect(shown.map((step) => step.id)).toEqual(['1.0', '2.2'])
    expect(shown.find((step) => step.id === '2.2')?.via).toBe('subagent')
  })

  it('显式 --step 不在步骤表里：只画表内的信号步骤', () => {
    const shown = shownSteps(
      workflow,
      [
        { id: '1.0', via: 'main', signal: true },
        { id: '9.9', via: 'main' },
      ],
      'execute',
    )
    expect(shown.map((step) => step.id)).toEqual(['1.0'])
  })

  it('有显式 --step：只画触发过的（命令信号不扩大图）', () => {
    const shown = shownSteps(
      workflow,
      [
        { id: '1.0', via: 'main', signal: true },
        { id: '2.2', via: 'subagent', signal: true },
        { id: '1.1', via: 'main' },
      ],
      'execute',
    )
    expect(shown.map((step) => step.id)).toEqual(['1.0', '1.1', '2.2'])
  })
})

describe('markActiveStep', () => {
  const steps = [
    { id: '1.1', title: '需求' },
    { id: '2.1', title: '实施', via: 'subagent' as const },
  ]

  it('把当前步骤标成活跃，其他步骤原样（来源 via 不受影响）', () => {
    expect(markActiveStep(steps, '1.1')).toEqual([
      { id: '1.1', title: '需求', active: true },
      { id: '2.1', title: '实施', via: 'subagent' },
    ])
  })

  it('没有当前步骤 / 当前步骤不在图里：原样返回', () => {
    expect(markActiveStep(steps, null)).toEqual(steps)
    expect(markActiveStep(steps, '9.9')).toEqual(steps)
  })
})

describe('任务完成（finish + 空触发）：补全完整流程', () => {
  /** 真实的 14 个 SpecRune 步骤（`.specrune/workflow.md` 的顺序）。 */
  const fullWorkflow: WorkflowStep[] = [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: 'Requirement exploration' },
    { id: '1.2', title: 'Research' },
    { id: '1.3', title: 'Configure context' },
    { id: '1.4', title: 'Activate task' },
    { id: '1.5', title: 'Completion criteria' },
    { id: '2.1', title: 'Implement' },
    { id: '2.2', title: 'Review — fresh check' },
    { id: '2.3', title: 'Fix findings and re-review' },
    { id: '2.4', title: 'Rollback' },
    { id: '3.1', title: 'Debug retrospective' },
    { id: '3.2', title: 'Spec update' },
    { id: '3.3', title: 'Commit changes' },
    { id: '3.4', title: 'Wrap-up reminder' },
  ]

  it('全部步骤有证据（14 步）+ 4 个资源 + 完整边（链 / 分支 / 回环 / 读写）', async () => {
    await write('prd.md', 'design.md', 'implement.md', 'review.md')
    const finished = task({ phase: 'finish', status: 'completed' })
    const all = fullWorkflow.map((step) => ({ id: step.id, via: 'main' as const }))
    const document = deriveDocument({
      task: finished,
      steps: shownSteps(fullWorkflow, all, finished.phase),
    })

    expect(document.nodes.filter((node) => node.type === NODE_TYPE).map((node) => node.id)).toEqual(
      fullWorkflow.map((step) => step.id),
    )
    expect(
      document.nodes.filter((node) => node.type === RESOURCE_TYPE).map((node) => node.id),
    ).toEqual(['task-prd', 'task-design', 'task-implement', 'task-review'])
    expect(document.edges.map((edge) => edge.id)).toEqual([
      // 相邻步骤连成链；分支步骤（2.2 审查 / 2.3 修复）不参与——出边全由条件决定。
      '1.0->1.1',
      '1.1->1.2',
      '1.2->1.3',
      '1.3->1.4',
      '1.4->1.5',
      '1.5->2.1',
      '2.1->2.2',
      '2.4->3.1',
      '3.1->3.2',
      '3.2->3.3',
      '3.3->3.4',
      // 条件分支（两端都在才画）：审查未过 → 修复、通过 → 更新规范；修好了重做、修不好回滚。
      '2.2->2.3#fail',
      '2.2->3.2#pass',
      '2.3->2.1#pass',
      '2.3->2.4#fail',
      // 资源读写：1.1 写三份、2.1 读它们、2.2 写 review、2.3 读。
      '1.1->task-prd',
      '1.1->task-design',
      '1.1->task-implement',
      'task-prd->2.1',
      'task-design->2.1',
      'task-implement->2.1',
      '2.2->task-review',
      'task-review->2.3',
    ])
    for (const id of ['2.2->2.3#fail', '2.2->3.2#pass', '2.3->2.1#pass', '2.3->2.4#fail']) {
      expect(document.edges.find((edge) => edge.id === id)?.data?.when).toBe(
        id.slice(id.indexOf('#') + 1),
      )
    }
  })

  it('execute + 空触发：只画 2.1（没有证据的步骤不画）', () => {
    const running = task({ phase: 'execute' })
    const document = deriveDocument({
      task: running,
      steps: shownSteps(fullWorkflow, [], running.phase),
    })
    const shown = document.nodes.filter((node) => node.type === NODE_TYPE).map((node) => node.id)
    expect(shown).toEqual(['2.1'])
    expect(shown).not.toContain('2.2')
    expect(document.edges.map((edge) => edge.id)).toEqual([])
  })

  it('plan + 空触发：只画 1.1', () => {
    const planning = task({ phase: 'plan', status: 'planning' })
    const document = deriveDocument({
      task: planning,
      steps: shownSteps(fullWorkflow, [], planning.phase),
    })
    expect(document.nodes.filter((node) => node.type === NODE_TYPE).map((node) => node.id)).toEqual(
      ['1.1'],
    )
    expect(document.edges.map((edge) => edge.id)).toEqual([])
  })
})

describe('deriveDocument', () => {
  it('步骤节点按顺序排一列（x=80、间隔 132），边连成链', () => {
    const document = deriveDocument({ task: task(), steps })
    const stepNodes = document.nodes.filter((node) => node.type === NODE_TYPE)
    expect(stepNodes.map((node) => node.id)).toEqual(['1.1', '1.2', '2.1'])
    expect(stepNodes.map((node) => node.position)).toEqual([
      { x: 80, y: 80 },
      { x: 80, y: 212 },
      { x: 80, y: 344 },
    ])
    expect(document.edges.map((edge) => edge.id)).toEqual(['1.1->1.2', '1.2->2.1'])
    expect(document.edges.every((edge) => edge.sourceHandle === null)).toBe(true)
  })

  it('步骤节点用「编号 + 预设中文名」/ icon / color；未知步骤回退「编号 + 标题」且不带头像颜色', () => {
    const document = deriveDocument({
      task: task(),
      steps: [...steps, { id: '9.9', title: '自定义步骤' }],
    })
    const node = (id: string): StepNode | undefined =>
      document.nodes.find((entry) => entry.id === id) as StepNode | undefined
    expect(node('1.1')?.data).toMatchObject({
      label: '1.1 需求探索',
      icon: presetAppearance('explore').icon,
      color: presetAppearance('explore').color,
    })
    expect(node('1.2')?.data).toMatchObject({
      label: '1.2 调研',
      icon: 'book',
      color: 'violet',
    })
    expect(node('2.1')?.data).toMatchObject({
      label: '2.1 实现',
      icon: presetAppearance('implement').icon,
      color: presetAppearance('implement').color,
    })
    expect(node('9.9')?.data.label).toBe('9.9 自定义步骤')
    expect(node('9.9')?.data.icon).toBeUndefined()
    expect(node('9.9')?.data.color).toBeUndefined()
  })

  it('14 步逐条锁定 design.md 的预设、中文名与 icon/color', () => {
    const expected: Record<string, { preset: string; label: string; icon: string; color: string }> =
      {
        '1.0': { preset: 'create-task', label: '创建任务', icon: 'clipboard', color: 'blue' },
        '1.1': { preset: 'explore', label: '需求探索', icon: 'checklist', color: 'blue' },
        '1.2': { preset: 'research', label: '调研', icon: 'book', color: 'violet' },
        '1.3': { preset: 'context', label: '配置上下文', icon: 'layers', color: 'green' },
        '1.4': { preset: 'activate', label: '激活任务', icon: 'rocket', color: 'amber' },
        '1.5': { preset: 'criteria', label: '完成标准', icon: 'checklist', color: 'teal' },
        '2.1': { preset: 'implement', label: '实现', icon: 'implement', color: 'green' },
        '2.2': { preset: 'review', label: '审查', icon: 'review', color: 'amber' },
        '2.3': { preset: 'fix', label: '修复', icon: 'fix', color: 'coral' },
        '2.4': { preset: 'rollback', label: '回滚', icon: 'branch', color: 'pink' },
        '3.1': { preset: 'retrospective', label: '调试复盘', icon: 'bug', color: 'slate' },
        '3.2': { preset: 'spec-update', label: '更新规范', icon: 'book', color: 'violet' },
        '3.3': { preset: 'commit', label: '提交', icon: 'package', color: 'olive' },
        '3.4': { preset: 'report', label: '汇总', icon: 'report', color: 'teal' },
      }
    expect(Object.keys(SPECRUNE_STEP_PRESETS).sort()).toEqual(Object.keys(expected).sort())
    for (const [id, want] of Object.entries(expected)) {
      const preset = SPECRUNE_STEP_PRESETS[id]
      if (preset === undefined) throw new Error(`缺少步骤 ${id} 的映射`)
      expect(preset.preset).toBe(want.preset)
      expect(preset.label).toBe(want.label)
      expect(preset.description).not.toBe('')
      expect(presetAppearance(preset.preset)).toEqual({ icon: want.icon, color: want.color })
    }
  })

  it('步骤提示词带任务坐标与步骤标题', () => {
    const document = deriveDocument({ task: task(), steps })
    const node = document.nodes.find((entry) => entry.id === '2.1') as StepNode | undefined
    expect(node?.data.prompt).toContain('.specrune/tasks/12-01-demo')
    expect(node?.data.prompt).toContain('2.1')
    expect(node?.data.prompt).toContain('Implement')
    expect(node?.data.label).toBe('2.1 实现')
  })

  it('来源（via）常驻「[子代理] 」前缀；活跃（active）再追加「（执行中）」（req 2/3）', () => {
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '1.1', title: 'Requirement exploration', via: 'subagent' },
        { id: '2.1', title: 'Implement', active: true },
        { id: '2.2', title: 'Review', via: 'subagent', active: true },
        { id: '1.2', title: 'Research' },
      ],
    })
    const node = (id: string): StepNode | undefined =>
      document.nodes.find((entry) => entry.id === id) as StepNode | undefined
    // 历史来源：常驻前缀，让用户看见子代理做过什么。
    expect(node('1.1')?.data.description).toBe('[子代理] 把需求问清楚，写下验收标准')
    expect(node('1.1')?.data.via).toBe('subagent')
    // 活跃（非来源）：前缀 + 「（执行中）」。
    expect(node('2.1')?.data.description).toBe('[子代理] 按计划动手改（执行中）')
    expect(node('2.1')?.data.via).toBe('subagent')
    // 来源 + 活跃：前缀 + 「（执行中）」。
    expect(node('2.2')?.data.description).toBe('[子代理] 独立检查，给出通过与否（执行中）')
    expect(node('2.2')?.data.via).toBe('subagent')
    expect(node('1.2')?.data.description).toBe('查资料，定取舍')
    expect(node('1.2')?.data.via).toBeUndefined()
  })

  it('资源节点用中文名，排一列（x=520、间隔 256）', async () => {
    await write('prd.md', 'implement.md')
    const document = deriveDocument({ task: task(), steps })
    const resources = document.nodes.filter((node) => node.type === RESOURCE_TYPE)
    expect(resources.map((node) => node.id)).toEqual(['task-prd', 'task-implement'])
    expect(resources.map((node) => node.data.label)).toEqual(['任务 PRD', '实施计划'])
    // 只排存在的产物：相邻资源间隔 256（不留缺失产物的空槽位）。
    expect(resources.map((node) => node.position)).toEqual([
      { x: 520, y: 80 },
      { x: 520, y: 336 },
    ])
    expect(resources[0]?.data.items).toEqual([
      {
        kind: 'file',
        // 资源写**仓库根相对**路径：`run/file` 按实例 cwd（= repoRoot）拼，预览才找得到。
        value: 'prd.md',
        note: 'SpecRune 任务 .specrune/tasks/12-01-demo 的 prd.md，只读。',
      },
    ])
    const value = resources[0]?.data.items[0]?.value ?? ''
    expect(value.startsWith('/')).toBe(false)
    expect(join(root, value)).toBe(join(root, 'prd.md'))
  })

  it('资源节点默认开着展示：view + displayOf 非 null（模板视图能显示/点开 md）', async () => {
    await write('prd.md')
    const document = deriveDocument({ task: task(), steps })
    const resource = document.nodes.filter(isResource).find((node) => node.id === 'task-prd')
    if (resource === undefined) throw new Error('缺少任务 PRD 资源节点')
    expect(resource.data.view).toEqual({ ...defaultView('markdown', 0), height: 200 })
    expect(displayOf(resource.data)).toMatchObject({ item: 0, kind: 'markdown' })
  })

  it('资源路径相对 repoRoot：任务在 `.specrune/tasks/<task>` 下时写成 `.specrune/tasks/<task>/<file>`', async () => {
    const taskDir = join(root, '.specrune', 'tasks', '12-01-demo')
    await mkdir(taskDir, { recursive: true })
    await writeFile(join(taskDir, 'prd.md'), '# prd\n')
    const document = deriveDocument({ task: task({ taskDir }), steps })
    const resource = document.nodes.filter(isResource).find((node) => node.id === 'task-prd')
    expect(resource?.data.items[0]?.value).toBe('.specrune/tasks/12-01-demo/prd.md')
  })

  it('资源路径经 run/file 解析回任务目录里的文件（被写的资源也正确）', async () => {
    const taskDir = join(root, '.specrune', 'tasks', '12-01-demo')
    await mkdir(taskDir, { recursive: true })
    await writeFile(join(taskDir, 'prd.md'), '# prd\n')
    const document = deriveDocument({
      task: task({ taskDir }),
      steps: [
        { id: '1.1', title: 'Requirement exploration' },
        { id: '2.1', title: 'Implement' },
      ],
    })
    // 1.1 写 task-prd：`run/file` 会先拼产出根目录（`.` = 仓库根），再按实例 cwd 解析。
    const resolved = resolveRunFile({ cwd: root }, document, { node: 'task-prd', item: 0 })
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.result.full).toBe(join(taskDir, 'prd.md'))
  })

  it('任务目录不在 repoRoot 下：回退绝对路径（预览失败，但图结构不变）', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'wl-derive-outside-'))
    try {
      await writeFile(join(outside, 'prd.md'), '# prd\n')
      const document = deriveDocument({ task: task({ taskDir: outside }), steps })
      const resource = document.nodes.filter(isResource).find((node) => node.id === 'task-prd')
      expect(resource?.data.items[0]?.value).toBe(join(outside, 'prd.md'))
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('资源读写边：1.1 写三份文档、2.1 读它们；两端都在才画', async () => {
    await write('prd.md', 'design.md', 'implement.md')
    const both = deriveDocument({
      task: task(),
      steps: [
        { id: '1.1', title: 'a' },
        { id: '2.1', title: 'b' },
      ],
    })
    expect(both.edges.map((edge) => edge.id)).toEqual([
      '1.1->2.1',
      '1.1->task-prd',
      '1.1->task-design',
      '1.1->task-implement',
      'task-prd->2.1',
      'task-design->2.1',
      'task-implement->2.1',
    ])
    // 2.1 没触发：不画读边；1.1 没触发：不画写边。
    const readOnly = deriveDocument({ task: task(), steps: [{ id: '2.1', title: 'b' }] })
    expect(readOnly.edges.map((edge) => edge.id)).toEqual([
      'task-prd->2.1',
      'task-design->2.1',
      'task-implement->2.1',
    ])
    const writeOnly = deriveDocument({ task: task(), steps: [{ id: '1.1', title: 'a' }] })
    expect(writeOnly.edges.map((edge) => edge.id)).toEqual([
      '1.1->task-prd',
      '1.1->task-design',
      '1.1->task-implement',
    ])
    // 产物不存在：不画。
    await rm(join(root, 'prd.md'))
    const missing = deriveDocument({ task: task(), steps: [{ id: '2.1', title: 'b' }] })
    expect(missing.edges.map((edge) => edge.id)).toEqual([
      'task-design->2.1',
      'task-implement->2.1',
    ])
  })

  it('审查报告：2.2 写、2.3 读', async () => {
    await write('review.md')
    const written = deriveDocument({ task: task(), steps: [{ id: '2.2', title: 'r' }] })
    expect(written.edges.map((edge) => edge.id)).toEqual(['2.2->task-review'])
    const read = deriveDocument({ task: task(), steps: [{ id: '2.3', title: 'f' }] })
    expect(read.edges.map((edge) => edge.id)).toEqual(['task-review->2.3'])
  })

  it('步骤链带分支：2.2→2.3 未通过、2.2→3.2 通过、2.3→2.1 修好了重做、2.3→2.4 修不好回滚', () => {
    const branch = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '2.3', title: 'f' },
        { id: '3.2', title: 's' },
      ],
    })
    // 分支步骤不参与相邻链：2.3→3.2 这种「顺着往下」的边不再画。
    expect(branch.edges.map((edge) => edge.id)).toEqual([
      '2.1->2.2',
      '2.2->2.3#fail',
      '2.2->3.2#pass',
      '2.3->2.1#pass',
    ])
    expect(branch.edges.find((edge) => edge.id === '2.2->2.3#fail')?.data).toEqual({ when: 'fail' })
    expect(branch.edges.find((edge) => edge.id === '2.2->3.2#pass')?.data).toEqual({ when: 'pass' })
    expect(branch.edges.find((edge) => edge.id === '2.3->2.1#pass')?.data).toEqual({ when: 'pass' })
    // 只有 2.2 与 3.2（中间步骤没触发）：直接画通过分支。
    const direct = deriveDocument({
      task: task(),
      steps: [
        { id: '2.2', title: 'r' },
        { id: '3.2', title: 's' },
      ],
    })
    expect(direct.edges.map((edge) => edge.id)).toEqual(['2.2->3.2#pass'])
    // 只有 2.3、2.1：回环照样画，且带 pass 条件。
    const loop = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.3', title: 'f' },
      ],
    })
    expect(loop.edges.map((edge) => edge.id)).toEqual(['2.1->2.3', '2.3->2.1#pass'])
    expect(loop.edges.find((edge) => edge.id === '2.3->2.1#pass')?.data).toEqual({ when: 'pass' })
  })

  it('分支步骤的出边全带条件：缺 2.3 时 2.4 挂到 2.2 的 fail 分支（不混用、不孤立）', () => {
    // 任务 A 的形状：缺 2.3（审查一次通过），2.4 有回滚证据，另有 2.2 → 3.2（pass）。
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '2.4', title: 'b' },
        { id: '3.2', title: 's' },
      ],
    })
    const outgoing = document.edges.filter((edge) => edge.source === '2.2')
    // pass → 3.2、fail → 2.4：**两条都是条件边**（不再混用无条件边），条件分支也穷尽了。
    expect(outgoing.map((edge) => edge.id).sort()).toEqual(['2.2->2.4#fail', '2.2->3.2#pass'])
    expect(outgoing.every((edge) => edge.data?.when !== undefined)).toBe(true)
    // 2.4 有入边（不孤立）。
    expect(document.edges.some((edge) => edge.target === '2.4')).toBe(true)
  })

  it('资源终态：phase finish 时资源节点带 final，未完成不带', async () => {
    await write('review.md')
    const finalOf = (document: WorkflowDocument): boolean | undefined => {
      const node = document.nodes.find((entry) => entry.id === 'task-review')
      return node !== undefined && isResource(node) ? node.data.final : undefined
    }
    const finished = deriveDocument({
      task: task({ phase: 'finish', status: 'completed' }),
      steps: [{ id: '2.2', title: 'r' }],
    })
    expect(finalOf(finished)).toBe(true)

    const running = deriveDocument({
      task: task(),
      steps: [{ id: '2.2', title: 'r' }],
    })
    expect(finalOf(running)).toBeUndefined()
  })

  it('1.0 触发时排第一（不再用 workflow.md 的全局 index 定位）', () => {
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '1.0', title: 'Create task' },
        { id: '1.1', title: 'Requirement exploration' },
      ],
    })
    const first = document.nodes.find((node) => node.id === '1.0') as StepNode | undefined
    expect(first?.position).toEqual({ x: 80, y: 80 })
    expect(first?.data.label).toBe('1.0 创建任务')
    expect(document.nodes.find((node) => node.id === '1.1')?.position).toEqual({ x: 80, y: 212 })
  })

  it('产出根目录 = 仓库根（资源路径都相对它写）；没有步骤时放一个「任务」节点', () => {
    const withSteps = deriveDocument({ task: task(), steps })
    expect(withSteps.settings?.outputRoot).toBe('.')
    expect(withSteps.viewport).toEqual({ x: 0, y: 0, zoom: 1 })

    const empty = deriveDocument({ task: task(), steps: [] })
    expect(empty.nodes.map((node) => node.id)).toEqual(['task'])
    expect(empty.nodes[0]?.position).toEqual({ x: 80, y: 80 })
    expect(empty.edges).toEqual([])
  })

  it('图是静态的：同一份任务与步骤生成的结果逐字节相同（当前步骤不进图）', () => {
    const first = deriveDocument({ task: task(), steps })
    const second = deriveDocument({ task: task(), steps })
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })
})

describe('cleanWorkflowName', () => {
  it('空格与非法字符换成 `-`，保留中文', () => {
    expect(cleanWorkflowName('SpecRune 与 workflow-lite 对接：工作流实时跟踪可视化')).toBe(
      'SpecRune-与-workflow-lite-对接-工作流实时跟踪可视化',
    )
    expect(cleanWorkflowName('a<>:"/\\|?*b')).toBe('a-b')
  })

  it('合并连续 `-`、去掉首尾 `-` 与 `.`', () => {
    expect(cleanWorkflowName('  --标题--  ')).toBe('标题')
    expect(cleanWorkflowName('..标题..')).toBe('标题')
  })

  it('超过 64 码点截断', () => {
    const long = '字'.repeat(80)
    expect([...cleanWorkflowName(long)].length).toBe(64)
  })

  it('清洗后不合法时回空串（调用方回落目录名）', () => {
    expect(cleanWorkflowName('***')).toBe('')
    expect(cleanWorkflowName('')).toBe('')
    expect(cleanWorkflowName('CON')).toBe('')
  })
})

describe('workflowNameFor', () => {
  it('标题清洗后优先', () => {
    expect(workflowNameFor(task({ title: '演示任务：派生图' }))).toBe('演示任务-派生图')
  })

  it('同名冲突加任务目录名后缀，再冲突加序号', () => {
    const first = workflowNameFor(task({ title: '同名任务', taskDir: join(root, '12-01-a') }))
    expect(first).toBe('同名任务')
    const second = workflowNameFor(task({ title: '同名任务', taskDir: join(root, '12-01-b') }), [
      first,
    ])
    expect(second).toBe('同名任务-12-01-b')
    const third = workflowNameFor(task({ title: '同名任务', taskDir: join(root, '12-01-b') }), [
      first,
      second,
    ])
    expect(third).toBe('同名任务-12-01-b-2')
  })

  it('标题清洗不出来时回落目录名', () => {
    expect(workflowNameFor(task({ title: '***', taskDir: join(root, '12-01-demo') }))).toBe(
      '12-01-demo',
    )
  })
})

describe('推断步骤标记（1.5 / 2.4）', () => {
  const workflow: WorkflowStep[] = [
    { id: '1.5', title: 'Completion criteria' },
    // `2.4 回滚` 的正常入边是 `2.3 修复` 的 fail 分支；这里放上 2.3 才走那条边（见 `STEP_BRANCHES`）。
    { id: '2.3', title: 'Fix findings' },
    { id: '2.4', title: 'Rollback' },
    { id: '3.1', title: 'Debug retrospective' },
  ]

  const node = (id: string) =>
    deriveDocument({
      task: task(),
      steps: shownSteps(
        workflow,
        [
          { id: '1.5', via: 'main', inferred: true },
          { id: '2.3', via: 'main' },
          { id: '2.4', via: 'main', inferred: true },
        ],
        'execute',
      ),
    }).nodes.find((entry) => entry.id === id) as StepNode | undefined

  it('1.5 推断：description 加「（推断）」；2.4 推断：加「（可能回滚）」', () => {
    expect(node('1.5')?.data.description).toBe('写清验收条件（推断）')
    expect(node('2.4')?.data.description).toBe('撤销这一步的改动（可能回滚）')
  })

  it('2.4 / 3.1 没有信号就不出现', () => {
    const shown = shownSteps(workflow, [{ id: '1.5', via: 'main', inferred: true }], 'execute')
    expect(shown.map((step) => step.id)).toEqual(['1.5'])
    expect(shown.map((step) => step.id)).not.toContain('2.4')
    expect(shown.map((step) => step.id)).not.toContain('3.1')
  })
})

describe('resolveSteps：唯一的步骤集合入口', () => {
  const defs: WorkflowStep[] = [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: 'Requirement exploration' },
    { id: '2.1', title: 'Implement' },
    { id: '2.2', title: 'Review' },
    { id: '3.4', title: 'Wrap-up' },
  ]

  it('重算只认出 1 步时与投影取并集（不能丢投影已有的步骤）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-resolve-union-'))
    try {
      const steps = resolveSteps({
        defs,
        phase: 'execute',
        projection: { steps: [{ id: '1.0' }, { id: '2.1' }] as never, document: undefined },
        fresh: [{ id: '3.4', via: 'main' }],
        taskDir: dir,
      })
      expect(steps.map((step) => step.id)).toEqual(['1.0', '2.1', '3.4'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('产物证据补齐后按定义顺序（1.1 在 1.0 与 2.1 之间）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-resolve-order-'))
    try {
      await writeFile(join(dir, 'prd.md'), `# prd\n${'内容'.repeat(400)}`)
      const steps = resolveSteps({
        defs,
        phase: 'execute',
        projection: { steps: [{ id: '1.0' }, { id: '2.1' }] as never, document: undefined },
        fresh: [],
        taskDir: dir,
      })
      expect(steps.map((step) => step.id)).toEqual(['1.0', '1.1', '2.1'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('没有投影也没有重算：退回 phase 的首步，不抛错', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-resolve-empty-'))
    try {
      const steps = resolveSteps({
        defs,
        phase: 'execute',
        projection: null,
        fresh: [],
        taskDir: dir,
      })
      expect(steps.length).toBeGreaterThan(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('assertGraphShape：结构不变量', () => {
  const defs: WorkflowStep[] = [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: 'Requirement exploration' },
    { id: '2.1', title: 'Implement' },
  ]

  it('正常图没有违例', () => {
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '1.0', title: 'Create task' },
        { id: '1.1', title: 'Requirement exploration' },
        { id: '2.1', title: 'Implement' },
      ],
    })
    expect(assertGraphShape(document, defs)).toEqual([])
  })

  it('步骤乱序（1.1 排在 2.1 之后）→ 报违例', () => {
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '1.0', title: 'Create task' },
        { id: '2.1', title: 'Implement' },
        { id: '1.1', title: 'Requirement exploration' },
      ],
    })
    expect(assertGraphShape(document, defs).join(' ')).toContain('顺序不单调')
  })

  it('孤立步骤 → 报违例', () => {
    const document = {
      nodes: [
        { id: '1.0', type: NODE_TYPE, position: { x: 0, y: 0 }, data: {} },
        { id: '2.1', type: NODE_TYPE, position: { x: 0, y: 100 }, data: {} },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    } as unknown as WorkflowDocument
    expect(assertGraphShape(document, defs).join(' ')).toContain('孤立步骤')
  })
})

describe('分支步骤断链与 2.4 替代入边', () => {
  it('分支步骤的条件目标都不在图里时回落到相邻链（后续步骤不断链）', () => {
    // 2.2 的 pass 目标 3.2、fail 目标 2.3 都不在；2.2 后面还有 3.4。
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '3.4', title: 'w' },
      ],
    })
    expect(document.edges.map((edge) => `${edge.source}->${edge.target}`)).toContain('2.2->3.4')
    const linked = new Set(document.edges.flatMap((edge) => [edge.source, edge.target]))
    expect(linked.has('3.4')).toBe(true)
  })

  it('2.3 有 pass 回环时，补链给 3.3 的边带条件（不与条件边混用）', () => {
    // 真实形状：2.2 审查、2.3 修复（pass 回环到 2.1）、3.3 提交；缺 3.2。
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '2.3', title: 'f' },
        { id: '3.3', title: 'c' },
      ],
    })
    const outgoing = document.edges.filter((edge) => edge.source === '2.3')
    // 混用的定义是「有条件 + 无条件并存」：这里必须**每条都带条件**（pass 回环 + fail 继续）。
    expect(outgoing.every((edge) => edge.data?.when !== undefined)).toBe(true)
    expect(outgoing.some((edge) => edge.target === '3.3')).toBe(true)
  })

  it('2.3 和 3.2 都不在时，2.4 只有一条入边（替代边不重复加，不产生 mixed）', () => {
    // F2 的回归形状：相邻链先连了 2.2→2.4（无条件），替代边不能再加 2.2→2.4#fail。
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '2.4', title: 'b' },
        { id: '3.3', title: 'c' },
      ],
    })
    const into24 = document.edges.filter((edge) => edge.target === '2.4')
    expect(into24.length).toBe(1)
    expect(into24[0]?.id).toBe('2.2->2.4')
    // 同一条边不能两种条件：2.2 的出边要么全带条件、要么全不带。
    const outgoing = document.edges.filter((edge) => edge.source === '2.2')
    const withWhen = outgoing.filter((edge) => edge.data?.when !== undefined).length
    expect(withWhen === 0 || withWhen === outgoing.length).toBe(true)
  })

  it('2.3 在时 2.4 从 2.3 的 fail 分支来（不用替代边）', () => {
    const document = deriveDocument({
      task: task(),
      steps: [
        { id: '2.1', title: 'i' },
        { id: '2.2', title: 'r' },
        { id: '2.3', title: 'f' },
        { id: '2.4', title: 'b' },
      ],
    })
    const ids = document.edges.map((edge) => edge.id)
    expect(ids).toContain('2.3->2.4#fail')
    expect(ids).not.toContain('2.2->2.4#fail')
  })
})
