/**
 * `deriveGraph`：从任务事实现场生成派生图（步骤、资源、边、位置、图名清洗与冲突）。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cleanWorkflowName,
  deriveDocument,
  type TaskFact,
  workflowNameFor,
} from '../../src/host/deriveGraph.ts'
import { NODE_TYPE, RESOURCE_TYPE, type StepNode } from '../../src/shared/types.ts'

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
  { id: '1.1', title: '需求探索' },
  { id: '1.2', title: '研究' },
  { id: '2.1', title: '实施' },
]

describe('deriveDocument', () => {
  it('步骤节点按顺序排一列，边连成链', () => {
    const document = deriveDocument({ task: task(), steps })
    const stepNodes = document.nodes.filter((node) => node.type === NODE_TYPE)
    expect(stepNodes.map((node) => node.id)).toEqual(['1.1', '1.2', '2.1'])
    expect(stepNodes.map((node) => node.position)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 132 },
      { x: 0, y: 264 },
    ])
    expect(document.edges.map((edge) => edge.id)).toEqual(['1.1->1.2', '1.2->2.1'])
    expect(document.edges.every((edge) => edge.sourceHandle === null)).toBe(true)
  })

  it('步骤提示词带任务坐标与步骤标题', () => {
    const document = deriveDocument({ task: task(), steps })
    const node = document.nodes.find((entry) => entry.id === '2.1') as StepNode | undefined
    expect(node?.data.prompt).toContain('.specrune/tasks/12-01-demo')
    expect(node?.data.prompt).toContain('2.1')
    expect(node?.data.prompt).toContain('实施')
    expect(node?.data.label).toBe('实施')
  })

  it('任务目录里存在的产物才做成资源节点（不连线 = 交给整个工作流）', async () => {
    await writeFile(join(root, 'prd.md'), '# prd\n')
    await writeFile(join(root, 'implement.md'), '# implement\n')
    const document = deriveDocument({ task: task(), steps })
    const resources = document.nodes.filter((node) => node.type === RESOURCE_TYPE)
    expect(resources.map((node) => node.id)).toEqual(['task-prd', 'task-implement'])
    expect(resources[0]?.data.items).toEqual([
      {
        kind: 'file',
        value: join(root, 'prd.md'),
        note: 'SpecRune 任务 .specrune/tasks/12-01-demo 的 prd.md，只读。',
      },
    ])
    // 资源不连线：没有边指向它。
    expect(document.edges.some((edge) => edge.target.startsWith('task-'))).toBe(false)
  })

  it('产出根目录 = taskRef；没有步骤时放一个「任务」节点', () => {
    const withSteps = deriveDocument({ task: task(), steps })
    expect(withSteps.settings?.outputRoot).toBe('.specrune/tasks/12-01-demo')
    expect(withSteps.viewport).toEqual({ x: 0, y: 0, zoom: 1 })

    const empty = deriveDocument({ task: task(), steps: [] })
    expect(empty.nodes.map((node) => node.id)).toEqual(['task'])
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
