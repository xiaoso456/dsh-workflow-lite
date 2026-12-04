import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parameterSchemaSpecToJsonSchema, validateArgs } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteMemory, readMemoryMeta } from '../../src/host/store/memories.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import type { WorkflowLiteArgs } from '../../src/host/tool/args.ts'
import { PARAMETERS } from '../../src/host/tool/schema.ts'
import { createWorkflowLiteHandler, type ToolExecView } from '../../src/host/tool/tool.ts'
import { ACTIONS, TOOL_NAME } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

let dataDir: string
let repository: Repository
let run: (args: WorkflowLiteArgs, exec?: ToolExecView) => Promise<JsonValue>

const EXEC: ToolExecView = { agent: { session: { header: { cwd: 'D:\\repo' } } } }

function record(value: JsonValue): Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}
}

function errorCode(value: JsonValue): string | undefined {
  const error = record(value).error
  if (error === undefined || error === null) return undefined
  const code = record(error).code
  return typeof code === 'string' ? code : undefined
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-tool-'))
  repository = createRepository({
    dataDir,
    validate: (document, workflow) =>
      reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
  })
  run = createWorkflowLiteHandler({
    repository,
    dataDir: () => dataDir,
    maxResultBytes: () => 262_144,
  })
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('workflow_lite —— Schema 与参数校验', () => {
  it('编译合法 JSON Schema、包含 input/answers、工具名不与内置冲突且支持对象 null 清空', () => {
    expect(TOOL_NAME).toBe('workflow_lite')
    const schema = parameterSchemaSpecToJsonSchema(PARAMETERS)
    expect(schema.properties?.action?.enum).toEqual([...ACTIONS])
    expect(schema.required).toEqual(['action'])
    expect(schema.properties?.input).toBeDefined()
    expect(schema.properties?.answers).toBeDefined()

    for (const args of [
      { action: 'write_trigger', trigger: { launch: null, filter: null } },
      { action: 'write_trigger', trigger: { source: { schedule: { time: '09:30' } } } },
      { action: 'write_resource', resource: { display: { lines: null, zoom: 120 } } },
      { action: 'write_node', outputs: [{ path: 'a.md', display: null }] },
    ]) {
      expect(validateArgs(PARAMETERS, args), JSON.stringify(args)).toEqual([])
    }
    expect(
      validateArgs(PARAMETERS, { action: 'write_trigger', trigger: { label: null } }),
    ).toHaveLength(1)
  })

  it('缺少必填参数、指向不存在的图（不隐式新建）与超 maxResultBytes 均报错不截断', async () => {
    for (const action of ['read', 'compile', 'create', 'write_node', 'delete_workflow'] as const) {
      expect(errorCode(await run({ action })), action).toBe('invalid_args')
    }
    expect(errorCode(await run({ action: 'read', workflow: 'nope' }))).toBe('not_found')
    expect(
      errorCode(await run({ action: 'write_node', workflow: 'nope', node: 'a', content: 'x' })),
    ).toBe('not_found')
    expect(record(await run({ action: 'list' })).workflows).toEqual([])

    await run({ action: 'create', workflow: 'g' })
    for (const bad of [
      { action: 'write_node', workflow: 'g' },
      { action: 'set_label', workflow: 'g', node: 'a' },
      { action: 'connect', workflow: 'g', source: 'a' },
      { action: 'disconnect', workflow: 'g', target: 'a' },
      { action: 'rename_workflow', workflow: 'g' },
    ] as WorkflowLiteArgs[]) {
      expect(errorCode(await run(bad)), bad.action).toBe('invalid_args')
    }

    const small = createWorkflowLiteHandler({
      repository,
      dataDir: () => dataDir,
      maxResultBytes: () => 64,
    })
    await run({ action: 'create', workflow: 'big' })
    await run({ action: 'write_node', workflow: 'big', node: 'n0', content: '长'.repeat(300) })
    expect(errorCode(await small({ action: 'read', workflow: 'big' }))).toBeDefined()
  })
})

describe('workflow_lite —— 工作流、步骤、模板与设置', () => {
  it('create → write_node → connect → read（索引不含正文/节点含正文）→ compile 闭环', async () => {
    expect(record(await run({ action: 'create', workflow: 'code-review' })).changed).toBeDefined()
    await run({
      action: 'write_node',
      workflow: 'code-review',
      node: 'scan',
      content: '扫描仓库',
      label: '扫描',
      output: 'scan.json',
    })
    await run({ action: 'write_node', workflow: 'code-review', node: 'report', content: '写报告' })
    await run({ action: 'connect', workflow: 'code-review', source: 'scan', target: 'report' })

    const index = record(await run({ action: 'read', workflow: 'code-review' }))
    expect(JSON.stringify(index)).not.toContain('扫描仓库')
    expect(
      JSON.stringify(await run({ action: 'read', workflow: 'code-review', node: 'scan' })),
    ).toContain('扫描仓库')

    const compiled = record(
      await run({ action: 'compile', workflow: 'code-review', goal: '跑完' }, EXEC),
    )
    expect(compiled.problems).toEqual([])
    expect(String(compiled.plan)).toContain('- **目标**：跑完')
    expect(String(compiled.plan)).toContain('- **工作区**：`D:\\repo`')
    expect(String(compiled.planId)).toMatch(/^[0-9a-f]{8}$/)
  })

  it('空正文在 read 带出 problems 并在 compile 返回空 plan；set_label 改显示名不改 id', async () => {
    await run({ action: 'create', workflow: 'wf' })
    await run({ action: 'write_node', workflow: 'wf', node: 'auth-review', content: '' })
    const broken = record(await run({ action: 'read', workflow: 'wf' }))
    expect((broken.problems as Record<string, JsonValue>[]).map((i) => i.code)).toContain(
      'prompt_empty',
    )
    expect(record(await run({ action: 'compile', workflow: 'wf' })).plan).toBe('')

    await run({ action: 'write_node', workflow: 'wf', node: 'auth-review', content: '审查' })
    await run({ action: 'set_label', workflow: 'wf', node: 'auth-review', label: '认证审查' })
    expect(record(await run({ action: 'read', workflow: 'wf' })).problems).toBeUndefined()
    expect(String(record(await run({ action: 'compile', workflow: 'wf' })).plan)).toContain(
      '认证审查（auth-review）',
    )
  })

  it('删节点连带删边、disconnect 删边、rename_workflow 与 delete_workflow 闭环', async () => {
    await run({ action: 'create', workflow: 'a' })
    await run({ action: 'write_node', workflow: 'a', node: 'n1', content: 'A' })
    await run({ action: 'write_node', workflow: 'a', node: 'n2', content: 'B' })
    await run({ action: 'connect', workflow: 'a', source: 'n1', target: 'n2' })
    await run({ action: 'disconnect', workflow: 'a', source: 'n1', target: 'n2' })
    expect(record(await run({ action: 'read', workflow: 'a', node: 'n1' })).edges).toEqual([])

    await run({ action: 'connect', workflow: 'a', source: 'n1', target: 'n2' })
    await run({ action: 'delete_node', workflow: 'a', node: 'n1' })
    expect(errorCode(await run({ action: 'compile', workflow: 'a' }))).toBeUndefined()

    await run({ action: 'rename_workflow', workflow: 'a', to: 'b' })
    expect(JSON.stringify(record(await run({ action: 'list' })).workflows)).toContain('"b"')
    await run({ action: 'delete_workflow', workflow: 'b' })
    expect(JSON.stringify(record(await run({ action: 'list' })).workflows)).not.toContain('"b"')
  })

  it('save_as_template 与 from_template 互转，output/no_output 维护资源连接，configure 设与清', async () => {
    await run({ action: 'create', workflow: 'tpl-src' })
    await run({ action: 'write_node', workflow: 'tpl-src', node: 'orig', content: '模板正文' })
    await run({ action: 'save_as_template', workflow: 'tpl-src', node: 'orig', to: 'tpl' })
    expect(
      errorCode(await run({ action: 'save_as_template', workflow: 'tpl-src', to: 'whole' })),
    ).toBe('invalid_args')

    await run({ action: 'create', workflow: 'dst' })
    await run({ action: 'write_node', workflow: 'dst', node: 'mine', from_template: 'tpl' })
    expect(JSON.stringify(await run({ action: 'read', workflow: 'dst', node: 'mine' }))).toContain(
      '模板正文',
    )

    await run({ action: 'write_node', workflow: 'dst', node: 'a', content: 'A', output: 'a.md' })
    await run({ action: 'connect', workflow: 'dst', source: 'res-a', target: 'mine' })
    await run({ action: 'write_node', workflow: 'dst', node: 'a', no_output: true })
    expect(record(await run({ action: 'read', workflow: 'dst' })).resources).toEqual([
      { id: 'res-a', items: [{ kind: 'file', value: 'a.md' }], writers: [], readers: ['mine'] },
    ])

    await run({
      action: 'configure',
      workflow: 'dst',
      output_root: 'out//run/',
      mode: 'subagent',
      reuse: 'reuse',
      set_goal: false,
    })
    expect(record(await run({ action: 'read', workflow: 'dst' })).settings).toEqual({
      outputRoot: 'out/run',
      mode: 'subagent',
      reuse: 'reuse',
      setGoal: false,
      runState: true,
    })
    await run({
      action: 'configure',
      workflow: 'dst',
      output_root: '',
      mode: 'auto',
      reuse: 'auto',
      set_goal: true,
      run_state: false,
    })
    expect(record(await run({ action: 'read', workflow: 'dst' })).settings).toBeUndefined()
    expect(errorCode(await run({ action: 'configure', workflow: 'dst' }))).toBe('invalid_args')
    expect(errorCode(await run({ action: 'configure', workflow: 'dst', output_root: '~/x' }))).toBe(
      'invalid_args',
    )
  })
})

describe('workflow_lite —— 文件、交接、输入节点、记忆与画布展示', () => {
  it('pause_after：true 开微停（计划里出现检查点），false 取消', async () => {
    await run({ action: 'create', workflow: 'p' })
    await run({
      action: 'write_node',
      workflow: 'p',
      node: 'a',
      content: '做事',
      pause_after: true,
    })
    const on = record(await run({ action: 'compile', workflow: 'p' }))
    expect(String(on.plan)).toContain('**微停检查点**')
    await run({ action: 'write_node', workflow: 'p', node: 'a', pause_after: false })
    const off = record(await run({ action: 'compile', workflow: 'p' }))
    expect(String(off.plan)).not.toContain('**微停检查点**')
  })

  it('write_resource、update、交接说明/handoff=none 与非法连线/项校验', async () => {
    await run({ action: 'create', workflow: 'h' })
    await run({ action: 'write_node', workflow: 'h', node: 'review', content: '审' })
    await run({ action: 'write_node', workflow: 'h', node: 'fix', content: '修' })
    await run({ action: 'write_node', workflow: 'h', node: 'report', content: '汇' })
    await run({
      action: 'write_resource',
      workflow: 'h',
      node: 'res-issues',
      resource: { items: [{ kind: 'file', value: 'issues.md', note: '修好打钩' }] },
    })
    await run({
      action: 'connect',
      workflow: 'h',
      source: 'fix',
      target: 'res-issues',
      update: true,
    })
    await run({ action: 'connect', workflow: 'h', source: 'res-issues', target: 'report' })
    await run({
      action: 'connect',
      workflow: 'h',
      source: 'review',
      target: 'fix',
      handoff_note: '逐条修',
    })
    await run({
      action: 'connect',
      workflow: 'h',
      source: 'fix',
      target: 'report',
      handoff: 'none',
    })

    const plan = String(record(await run({ action: 'compile', workflow: 'h' }, EXEC)).plan)
    expect(plan).toContain('| fix | review | — | res-issues（更新） |')
    expect(plan).toContain('逐条修')
    expect(plan).toContain('只管先后')
    expect(plan).not.toContain('修好打钩')

    await run({
      action: 'connect',
      workflow: 'h',
      source: 'review',
      target: 'fix',
      handoff: 'result',
    })
    const edges = record(await run({ action: 'read', workflow: 'h', node: 'review' }))
      .edges as JsonValue[]
    expect(record(edges[0] as JsonValue).data).toBeUndefined()

    expect(
      errorCode(
        await run({
          action: 'connect',
          workflow: 'h',
          source: 'res-issues',
          target: 'fix',
          when: 'fail',
        }),
      ),
    ).toBe('invalid_args')
    expect(
      errorCode(
        await run({
          action: 'write_resource',
          workflow: 'h',
          resource: { items: [{ kind: 'skill', value: 'Bad Name' }] },
        }),
      ),
    ).toBe('blocked')
  })

  it('输入节点创建、索引、限制规则及带 answers 编译', async () => {
    await run({ action: 'create', workflow: 'g' })
    await run({ action: 'write_node', workflow: 'g', node: 'scan', content: '扫一遍' })
    await run({
      action: 'write_node',
      workflow: 'g',
      node: 'dir',
      input: { question: '扫哪个目录？', required: true, hint: '只写一个' },
    })
    await run({
      action: 'write_node',
      workflow: 'g',
      node: 'lang',
      input: {
        question: '用什么语言？',
        kind: 'choice',
        options: ['中文', 'English'],
        default: '中文',
      },
    })
    await run({ action: 'connect', workflow: 'g', source: 'dir', target: 'scan' })

    const index = record(await run({ action: 'read', workflow: 'g' }))
    expect(index.inputs).toEqual([
      { id: 'dir', question: '扫哪个目录？', kind: 'text', required: true, readers: ['scan'] },
      {
        id: 'lang',
        question: '用什么语言？',
        kind: 'choice',
        options: ['中文', 'English'],
        default: '中文',
        readers: [],
      },
    ])
    expect(
      errorCode(await run({ action: 'set_label', workflow: 'g', node: 'dir', label: 'x' })),
    ).toBe('invalid_args')
    expect(
      errorCode(await run({ action: 'connect', workflow: 'g', source: 'scan', target: 'dir' })),
    ).toBe('invalid_args')

    const missing = record(await run({ action: 'compile', workflow: 'g', answers: [] }, EXEC))
    expect((missing.problems as JsonValue[]).map((p) => record(p).code)).toEqual(['input_missing'])
    const ok = record(
      await run(
        { action: 'compile', workflow: 'g', answers: [{ id: 'dir', value: 'src/' }] },
        EXEC,
      ),
    )
    expect(String(ok.plan)).toContain('答：src/')
    expect(String(ok.plan)).toContain('答：中文')
  })

  it('记忆卡片与库：新建、撞名、跨工作流复用、参数校验、禁改内容、删步/删库联动', async () => {
    await run({ action: 'create', workflow: 'a' })
    await run({ action: 'write_node', workflow: 'a', node: 'scan', content: '扫', no_output: true })
    await run({
      action: 'write_node',
      workflow: 'a',
      node: 'review',
      content: '审',
      no_output: true,
    })

    const stepMem = record(
      await run({
        action: 'write_resource',
        workflow: 'a',
        memory: { type: 'step', step: 'review', name: '审查做法' },
      }),
    )
    expect(stepMem.memory).toEqual({ id: 'a-review', type: 'step', created: true })
    expect(
      errorCode(await run({ action: 'write_resource', workflow: 'a', memory: { step: 'review' } })),
    ).toBe('conflict')
    expect(
      errorCode(
        await run({
          action: 'write_resource',
          workflow: 'a',
          node: 'mem-review',
          resource: { items: [{ kind: 'folder', value: 'elsewhere' }] },
        }),
      ),
    ).toBe('blocked')

    await run({ action: 'write_resource', workflow: 'a', memory: {} })
    await run({ action: 'create', workflow: 'b' })
    const reused = record(
      await run({ action: 'write_resource', workflow: 'b', memory: { id: 'a', name: '忽略' } }),
    )
    expect(record(reused.memory)).toMatchObject({ id: 'a', type: 'workflow', created: false })
    expect(await readMemoryMeta(dataDir, 'a')).toMatchObject({ name: 'a' })

    const del = record(await run({ action: 'delete_node', workflow: 'a', node: 'review' }))
    expect((del.changed as JsonValue[]).map((c) => record(c).id)).toEqual(['review', 'mem-review'])
    expect(await readMemoryMeta(dataDir, 'a-review')).not.toBeNull()

    await deleteMemory({ dataDir, repository }, 'a')
    const resList = (
      record(await run({ action: 'read', workflow: 'b' })).resources as JsonValue[]
    ).map(record)
    expect(resList[0]?.memory).toEqual({ id: 'a', type: 'workflow', missing: true })
  })

  it('display 画布展示：增量修改/null 清除/outputs 带展示与形状/类型校验', async () => {
    const viewOf = async (id: string): Promise<unknown> => {
      const node = (await repository.load('d')).document?.nodes.find((item) => item.id === id)
      return node !== undefined && 'items' in node.data ? node.data.view : undefined
    }
    await run({ action: 'create', workflow: 'd' })
    await run({
      action: 'write_resource',
      workflow: 'd',
      node: 'res-board',
      resource: { items: [{ kind: 'file', value: 'dashboard.html' }], display: { size: 'l' } },
    })
    expect(await viewOf('res-board')).toEqual({ width: 448, height: 256 })

    await run({
      action: 'write_resource',
      workflow: 'd',
      node: 'res-board',
      resource: { display: { zoom: 75, adapt: false } },
    })
    expect(await viewOf('res-board')).toEqual({ width: 448, height: 256, zoom: 75, adapt: false })
    await run({
      action: 'write_resource',
      workflow: 'd',
      node: 'res-board',
      resource: { display: null },
    })
    expect(await viewOf('res-board')).toBeUndefined()

    await run({
      action: 'write_node',
      workflow: 'd',
      node: 'board',
      content: '出看板',
      outputs: [{ path: 'docs/dashboard.html', display: { width: 640, height: 400 } }],
    })
    expect(
      String(record(await run({ action: 'compile', workflow: 'd', full: true }, EXEC)).plan),
    ).toContain('视口约 640×400 px')

    expect(
      errorCode(
        await run({
          action: 'write_resource',
          workflow: 'd',
          resource: {
            items: [{ kind: 'file', value: 'a.html' }],
            display: { size: 'xl' } as never,
          },
        }),
      ),
    ).toBe('invalid_args')
    expect(
      errorCode(
        await run({
          action: 'write_resource',
          workflow: 'd',
          resource: { items: [{ kind: 'file', value: 'out.zip' }], display: {} },
        }),
      ),
    ).toBe('blocked')
    expect(
      errorCode(
        await run({
          action: 'write_resource',
          workflow: 'd',
          node: 'res-board',
          resource: { display: { lines: 'end' } as never },
        }),
      ),
    ).toBe('invalid_args')
  })
})
