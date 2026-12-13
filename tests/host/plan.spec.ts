import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compileWorkflow } from '../../src/host/plan.ts'
import { writeFileAtomic } from '../../src/host/store/atomic.ts'
import { workflowFile } from '../../src/host/store/paths.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import { need } from '../support/need.ts'

let dataDir: string
let repository: Repository

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-plan-'))
  repository = createRepository({
    dataDir,
    validate: (document, workflow) =>
      reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
  })
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

async function seedGolden(): Promise<void> {
  expect((await repository.create('code-review')).ok).toBe(true)
  const nodes = [
    { id: 'scan', content: '扫描仓库，把疑点写成 scan.json。', label: '扫描', output: 'scan.json' },
    {
      id: 'auth-review',
      content: '你是审查者，只审认证相关代码。',
      label: '认证审查',
      output: 'auth-findings.md',
    },
    { id: 'fix-auth', content: '按 auth-findings.md 修认证问题。', label: '修复', output: false },
    {
      id: 'report',
      content: '写一份给 owner 看的报告。',
      label: '报告',
      output: 'review-report.md',
    },
  ] as const
  for (const node of nodes) {
    const outcome = await repository.writeNode('code-review', {
      id: node.id,
      content: node.content,
      label: node.label,
      output: node.output,
    })
    expect(outcome.ok).toBe(true)
  }
  await repository.connect('code-review', 'scan', 'auth-review')
  await repository.connect('code-review', 'auth-review', 'fix-auth', 'fail')
  await repository.connect('code-review', 'auth-review', 'report', 'pass')
  await repository.connect('code-review', 'fix-auth', 'auth-review')
}

describe('compileWorkflow', () => {
  it('对着实例编译生成任务描述与 .gitignore；预览不落盘、整卷版内联正文', async () => {
    await seedGolden()
    await repository.configure('code-review', { runState: true })

    // 预览不落盘
    const preview = await compileWorkflow(
      repository,
      dataDir,
      'code-review',
      {},
      join(dataDir, 'ws'),
    )
    if (!preview.ok) throw new Error(preview.error.message)
    expect(preview.result.plan).toContain('- **工作流实例**：`{instance}`')
    expect(preview.result.plan).toContain('## 运行状态')
    await expect(access(join(dataDir, 'ws'))).rejects.toThrow()

    // 实例物化
    const dir = join(dataDir, 'ws', '.workflow-lite', 'runs', '20261002-143012-a3f9')
    const outcome = await compileWorkflow(
      repository,
      dataDir,
      'code-review',
      {
        goal: '清理安全问题',
        instance: { id: '20261002-143012-a3f9', dir, tracked: false },
      },
      join(dataDir, 'ws'),
    )
    if (!outcome.ok) throw new Error(outcome.error.message)
    const { plan, planId, problems, warnings, payloadPaths } = outcome.result
    expect(problems).toEqual([])
    expect(planId).toMatch(/^[0-9a-f]{8}$/)
    expect(plan).not.toContain('你是审查者')
    expect(plan).not.toContain('{instance}')
    expect(payloadPaths['auth-review']).toBe(join(dir, 'tasks', 'auth-review.md'))
    expect(warnings.some((w) => w.nodes?.includes('auth-review'))).toBe(false)

    const written = await readFile(join(dir, 'tasks', 'auth-review.md'), 'utf8')
    expect(written).toContain('你是审查者，只审认证相关代码。')
    expect(written).toContain('\n## 这一步的资源\n')
    expect(written).toContain('\n## 回复\n回复的最后一行写')
    expect(await readFile(join(dataDir, 'ws', '.workflow-lite', '.gitignore'), 'utf8')).toBe('*\n')

    const full = await compileWorkflow(repository, dataDir, 'code-review', { full: true })
    if (!full.ok) throw new Error(full.error.message)
    expect(full.result.plan).toContain('你是审查者，只审认证相关代码。')
    expect(full.result.plan).not.toContain(full.result.payloadPaths.scan ?? '')
  })

  it('planId 幂等、空正文返回空 plan 不写 tasks/、缺图与保存级错误按约定返回', async () => {
    expect(await compileWorkflow(repository, dataDir, 'nope', {})).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })

    await seedGolden()
    const a = await compileWorkflow(repository, dataDir, 'code-review', {})
    const b = await compileWorkflow(repository, dataDir, 'code-review', {})
    if (!a.ok || !b.ok) throw new Error('compile failed')
    expect(a.result.planId).toBe(b.result.planId)
    expect(a.result.plan).not.toContain('**目标**')
    expect(a.result.plan).toContain('- **工作区**：未指定')

    await repository.writeNode('code-review', { id: 'scan', content: '' })
    const dir = join(dataDir, 'inst')
    const empty = await compileWorkflow(repository, dataDir, 'code-review', {
      instance: { id: '20261002-143012-a3f9', dir, tracked: false },
    })
    if (!empty.ok) throw new Error(empty.error.message)
    expect(empty.result.plan).toBe('')
    expect(empty.result.problems.map((p) => p.code)).toContain('prompt_empty')
    await expect(access(join(dir, 'tasks'))).rejects.toThrow()

    const load = await repository.load('code-review')
    await writeFileAtomic(
      workflowFile(dataDir, 'code-review'),
      `${JSON.stringify(
        {
          ...load.document,
          edges: [
            ...(load.document?.edges ?? []),
            {
              id: 'scan->ghost',
              source: 'scan',
              target: 'ghost',
              sourceHandle: null,
              targetHandle: null,
            },
          ],
        },
        null,
        2,
      )}\n`,
    )
    expect(await compileWorkflow(repository, dataDir, 'code-review', {})).toMatchObject({
      ok: false,
      error: { code: 'blocked' },
    })
  })

  it('图警告透传至注意事项，回边不计入执行批次', async () => {
    await seedGolden()
    await repository.writeResource('code-review', {
      id: 'shared',
      items: [{ kind: 'file', value: 'shared.md' }],
    })
    await repository.connect('code-review', 'scan', 'shared', undefined, undefined, false)
    await repository.connect('code-review', 'report', 'shared', undefined, undefined, false)

    const outcome = await compileWorkflow(repository, dataDir, 'code-review', {})
    if (!outcome.ok) throw new Error(outcome.error.message)
    expect(outcome.result.warnings.some((w) => w.code === 'resource_overwritten')).toBe(true)
    expect(outcome.result.plan).toContain('## 注意事项')

    const analysis = analyzeGraph(need((await repository.load('code-review')).document))
    expect(analysis.batches[0]?.nodes).toEqual(['scan'])
    expect(analysis.batches[1]?.nodes).toEqual(['auth-review'])
    expect(analysis.backEdges.has('fix-auth->auth-review')).toBe(true)
  })
})
