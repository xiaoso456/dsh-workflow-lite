/**
 * `workflow_lite` 工具：新建会话用的预设、模型、权限，卡片外观，本机信息，版本、标签，导入导出与导出成 skill。
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import type { WorkflowLiteArgs } from '../../src/host/tool/args.ts'
import {
  createWorkflowLiteHandler,
  type ToolDeps,
  type ToolExecView,
} from '../../src/host/tool/tool.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import type { HostAgentsResponse } from '../../src/shared/wire/host.ts'

let dataDir: string
let repository: Repository

function record(value: JsonValue | undefined): Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}
}

function errorCode(value: JsonValue): string | undefined {
  const code = record(record(value).error).code
  return typeof code === 'string' ? code : undefined
}

const catalog = async (): Promise<HostAgentsResponse> => ({
  presets: [{ id: 'fast', name: '快', isDefault: false }],
  providers: [
    {
      id: 'acme',
      name: 'Acme',
      models: [
        { id: 'big', name: 'Big', efforts: [{ id: 'high', name: '高' }], defaultEffort: 'high' },
      ],
    },
  ],
  failures: [],
  modelSelectable: true,
  permissions: {
    options: [{ id: 'workspace-write', name: '工作区可写' }],
    defaultId: 'workspace-write',
  },
})

function handler(
  extra: Partial<ToolDeps> = {},
): (args: WorkflowLiteArgs, exec?: ToolExecView) => Promise<JsonValue> {
  return createWorkflowLiteHandler({
    repository,
    dataDir: () => dataDir,
    maxResultBytes: () => 262_144,
    ...extra,
  })
}

let run: (args: WorkflowLiteArgs, exec?: ToolExecView) => Promise<JsonValue>

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-manage-'))
  repository = createRepository({
    dataDir,
    validate: (document, workflow) =>
      reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
  })
  run = handler({
    sessions: { catalog },
    config: () => ({
      dataDir,
      maxNodes: 200,
      saveDebounceMs: 500,
      maxResultBytes: 262_144,
      installSkill: true,
      sidebarEntry: true,
      toolOnDemand: true,
      triggerPort: 3791,
      triggerHost: '127.0.0.1',
      triggerShell: '',
      triggerOutputLines: 500,
      downloadMirror: '',
    }),
  })
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

async function settings(name: string) {
  return (await repository.load(name)).document?.settings
}

/** 一个节点的 data（没有这个节点是空对象）。 */
async function nodeData(workflow: string, id: string): Promise<Record<string, unknown>> {
  const node = (await repository.load(workflow)).document?.nodes.find((entry) => entry.id === id)
  return { ...node?.data }
}

describe('新建会话的设置、外观、本机信息', () => {
  it('configure 写预设、模型、权限，用不上的给警告；改别的设置不丢权限；空串、null 清掉', async () => {
    await run({ action: 'create', workflow: 'w' })
    const set = record(
      await run({
        action: 'configure',
        workflow: 'w',
        preset: 'fast',
        model: { provider: 'acme', model: 'big', effort: 'high' },
        permission: 'workspace-write',
      }),
    )
    expect(set.warnings).toEqual([])
    expect(await settings('w')).toMatchObject({
      preset: 'fast',
      model: { provider: 'acme', model: 'big', effort: 'high' },
      permission: 'workspace-write',
    })

    await run({ action: 'configure', workflow: 'w', mode: 'serial' })
    expect(await settings('w')).toMatchObject({ mode: 'serial', permission: 'workspace-write' })

    const unknown = record(
      await run({
        action: 'configure',
        workflow: 'w',
        preset: 'nope',
        model: { provider: 'acme', model: 'big', effort: 'max' },
        permission: 'root',
      }),
    )
    expect((unknown.warnings as { code: string }[]).map((warning) => warning.code)).toEqual([
      'choice_unavailable',
      'choice_unavailable',
      'choice_unavailable',
    ])

    await run({ action: 'configure', workflow: 'w', preset: '', model: null, permission: '' })
    const cleared = await settings('w')
    expect(cleared).toMatchObject({ mode: 'serial' })
    for (const key of ['preset', 'model', 'permission']) expect(cleared).not.toHaveProperty(key)
    expect(
      errorCode(await run({ action: 'configure', workflow: 'w', model: { provider: 'acme' } })),
    ).toBe('invalid_args')
  })

  it('write_trigger 的 launch 认预设、模型、权限，模型整组替换，launch: null 回到缺省', async () => {
    await run({ action: 'create', workflow: 't' })
    const created = record(
      await run({
        action: 'write_trigger',
        workflow: 't',
        trigger: {
          source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } },
          launch: {
            preset: 'fast',
            model: { provider: 'acme', model: 'big', effort: 'high' },
            permission: 'workspace-write',
          },
        },
      }),
    )
    const id = String(record(created.trigger).id)
    const launchOf = async () =>
      (await nodeData('t', id)).launch as Record<string, unknown> | undefined
    expect(await launchOf()).toMatchObject({
      preset: 'fast',
      model: { provider: 'acme', model: 'big', effort: 'high' },
      permission: 'workspace-write',
    })

    const swapped = record(
      await run({
        action: 'write_trigger',
        workflow: 't',
        node: id,
        trigger: { launch: { model: { provider: 'acme', model: 'small' } } },
      }),
    )
    expect((await launchOf())?.model).toEqual({ provider: 'acme', model: 'small' })
    expect((await launchOf())?.preset).toBe('fast')
    expect(swapped.warnings).toMatchObject([{ code: 'choice_unavailable' }])

    await run({ action: 'write_trigger', workflow: 't', node: id, trigger: { launch: null } })
    expect((await launchOf())?.preset).toBeUndefined()
  })

  it('write_node 的 icon / color、资源的 color；不认识的报 invalid_args', async () => {
    await run({ action: 'create', workflow: 'look' })
    await run({ action: 'write_node', workflow: 'look', node: 'a', content: 'x', icon: 'rocket' })
    await run({ action: 'write_node', workflow: 'look', node: 'a', color: 'teal' })
    const node = (await repository.load('look')).document?.nodes.find((entry) => entry.id === 'a')
    expect(node?.data).toMatchObject({ icon: 'rocket', color: 'teal' })
    expect(
      errorCode(await run({ action: 'write_node', workflow: 'look', node: 'a', icon: 'nope' })),
    ).toBe('invalid_args')

    const created = record(
      await run({
        action: 'write_resource',
        workflow: 'look',
        resource: { label: '资料', items: [{ kind: 'url', value: 'https://a.b' }], color: 'pink' },
      }),
    )
    const resId = String(record((created.changed as JsonValue[])[0]).id)
    const colorOf = async () => (await nodeData('look', resId)).color
    expect(await colorOf()).toBe('pink')
    await run({ action: 'write_resource', workflow: 'look', node: resId, resource: { color: '' } })
    expect(await colorOf()).toBeUndefined()
  })

  it('host_info 列出预设、模型、权限和插件设置', async () => {
    expect(record(await run({ action: 'host_info' }))).toMatchObject({
      presets: [{ id: 'fast', name: '快' }],
      models: {
        providers: [
          { id: 'acme', models: [{ id: 'big', efforts: ['high'], defaultEffort: 'high' }] },
        ],
      },
      permissions: { default: 'workspace-write' },
      plugin: { triggerPort: 3791 },
    })
  })

  it('host_info 列出 MCP 服务；write_resource 写了这台 DSH 没配、停用的服务照样存，回警告', async () => {
    const mcp = () => ({
      available: true,
      complete: true,
      servers: [
        { name: 'pubmed', enabled: true, source: 'manager' as const },
        { name: 'tmdb', enabled: false, source: 'manager' as const },
      ],
    })
    const withMcp = handler({ mcp })
    expect(record(await withMcp({ action: 'host_info' })).mcp).toEqual({
      servers: [{ name: 'pubmed' }, { name: 'tmdb', disabled: true }],
    })
    await withMcp({ action: 'create', workflow: 'm' })
    const written = record(
      await withMcp({
        action: 'write_resource',
        workflow: 'm',
        resource: {
          items: [
            { kind: 'mcp', value: 'pubmed' },
            { kind: 'mcp', value: 'tmdb' },
            { kind: 'mcp', value: 'nope' },
          ],
        },
      }),
    )
    const warnings = (written.warnings as { code: string; message: string }[]).filter(
      (warning) => warning.code === 'mcp_unavailable',
    )
    expect(warnings.map((warning) => warning.message)).toEqual([
      expect.stringContaining('tmdb'),
      expect.stringContaining('nope'),
    ])
  })

  it('check 回全部问题：图本身的（和 read 的一样）加上这台机器上用不上的设置、MCP 服务，按级别排', async () => {
    const checker = handler({
      sessions: { catalog },
      executors: () => ({ available: true, preset: true, model: true }),
      mcp: () => ({ available: true, complete: true, servers: [] }),
    })
    await checker({ action: 'create', workflow: 'c' })
    await checker({ action: 'configure', workflow: 'c', mode: 'subagent', preset: 'gone' })
    await checker({ action: 'write_node', workflow: 'c', node: 'a', content: '一', preset: 'lost' })
    await checker({ action: 'write_node', workflow: 'c', node: 'b', content: '' })
    await checker({
      action: 'write_resource',
      workflow: 'c',
      node: 'tools',
      resource: { items: [{ kind: 'mcp', value: 'pubmed' }] },
    })
    const issues = record(await checker({ action: 'check', workflow: 'c' })).issues as {
      level: string
      code: string
      message: string
      node?: string
    }[]
    const levels = { save: 0, compile: 1, warning: 2, hint: 3 } as Record<string, number>
    const order = issues.map((issue) => levels[issue.level] ?? 9)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(issues.some((issue) => issue.level === 'compile' && issue.node === 'b')).toBe(true)

    const index = record(await checker({ action: 'read', workflow: 'c' }))
    for (const warning of index.warnings as { message: string }[]) {
      expect(issues.map((issue) => issue.message)).toContain(warning.message)
    }
    const machine = issues.filter(
      (issue) => issue.code === 'choice_unavailable' || issue.code === 'mcp_unavailable',
    )
    expect(machine).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/^工作流设置：.*gone/u) }),
      expect.objectContaining({ node: 'a', message: expect.stringMatching(/^步骤「a」.*lost/u) }),
      expect.objectContaining({ node: 'tools', message: expect.stringContaining('pubmed') }),
    ])

    expect(errorCode(await checker({ action: 'check', workflow: 'nope' }))).toBe('not_found')
  })
})

describe('版本与标签', () => {
  it('version：list / save / restore（先自动存现在的）/ note', async () => {
    await run({ action: 'create', workflow: 'v' })
    await run({ action: 'write_node', workflow: 'v', node: 'a', content: '一' })
    expect(record(await run({ action: 'version', workflow: 'v' })).unsaved).toBe(true)
    expect(
      record(await run({ action: 'version', workflow: 'v', op: 'save', note: '第一版' })).saved,
    ).toMatchObject({ version: 1, note: '第一版', current: true })
    expect(errorCode(await run({ action: 'version', workflow: 'v', op: 'save' }))).toBeDefined()

    await run({ action: 'write_node', workflow: 'v', node: 'b', content: '二' })
    expect(
      record(await run({ action: 'version', workflow: 'v', op: 'restore', version: 1 })),
    ).toMatchObject({ restored: 1, saved: { version: 2 } })
    expect((await repository.load('v')).document?.nodes.map((node) => node.id)).toEqual(['a'])

    await run({ action: 'version', workflow: 'v', op: 'note', version: 2, note: '加了 b' })
    expect(
      record(await run({ action: 'version', workflow: 'v', op: 'list' })).versions,
    ).toMatchObject([
      { version: 2, note: '加了 b' },
      { version: 1, current: true },
    ])
    expect(errorCode(await run({ action: 'version', workflow: 'v', op: 'restore' }))).toBe(
      'invalid_args',
    )
  })

  it('tag：set / list / rename / color / delete', async () => {
    await run({ action: 'create', workflow: 'a' })
    await run({ action: 'create', workflow: 'b' })
    await run({ action: 'tag', op: 'set', workflow: 'a', tags: ['日报', '运维'] })
    await run({ action: 'tag', op: 'set', workflow: 'b', tags: ['运维'] })
    expect(record(await run({ action: 'tag' })).tags).toMatchObject([
      { tag: '日报', workflows: ['a'] },
      { tag: '运维', workflows: ['a', 'b'] },
    ])
    await run({ action: 'tag', op: 'rename', tag: '运维', to: '巡检' })
    await run({ action: 'tag', op: 'color', tag: '巡检', tag_color: 'teal' })
    expect(record(await run({ action: 'tag', op: 'list' })).tags).toContainEqual({
      tag: '巡检',
      workflows: ['a', 'b'],
      color: 'teal',
    })
    await run({ action: 'tag', op: 'delete', tag: '日报' })
    expect(await repository.tagsOf('a')).toEqual(['巡检'])
    expect(errorCode(await run({ action: 'tag', op: 'color', tag: '巡检', tag_color: 'x' }))).toBe(
      'invalid_args',
    )
  })
})

describe('导入导出与导出成 skill', () => {
  it('export_workflow 写到工作区 → import_workflow 先看再导入；export_skill 打成 zip', async () => {
    const workspace = join(dataDir, 'ws')
    const exec: ToolExecView = { agent: { session: { header: { id: 's1', cwd: workspace } } } }
    const packRun = handler({
      pack: () => ({
        dataDir,
        repository,
        skillsRoot: join(dataDir, 'skills'),
        plugin: '0.0.0-test',
      }),
    })
    await packRun({ action: 'create', workflow: 'flow' })
    await packRun({ action: 'write_node', workflow: 'flow', node: 'a', content: '做事' })
    expect(errorCode(await packRun({ action: 'export_workflow', workflow: 'flow' }, exec))).toBe(
      'blocked',
    )
    await packRun({ action: 'version', workflow: 'flow', op: 'save' })

    const exported = record(await packRun({ action: 'export_workflow', workflow: 'flow' }, exec))
    expect(exported.versions).toEqual([1])
    const path = String(exported.path)
    expect(path).toBe(join(workspace, 'flow.wflite.zip'))
    expect(errorCode(await packRun({ action: 'export_workflow', workflow: 'flow' }, exec))).toBe(
      'conflict',
    )

    const preview = record(
      await packRun({ action: 'import_workflow', path: 'flow.wflite.zip' }, exec),
    )
    expect(preview.preview).toMatchObject({ name: 'flow', exists: true })
    expect(
      errorCode(await packRun({ action: 'import_workflow', path, import: { apply: true } }, exec)),
    ).toBe('conflict')
    const imported = record(
      await packRun(
        { action: 'import_workflow', path, import: { apply: true, as: 'new', name: 'flow-2' } },
        exec,
      ),
    )
    expect(imported.imported).toMatchObject({ name: 'flow-2', versions: [1] })
    expect((await repository.load('flow-2')).document?.nodes.map((node) => node.id)).toEqual(['a'])

    const skill = record(
      await packRun(
        {
          action: 'export_skill',
          workflow: 'flow',
          skill: { name: 'flow-skill', description: '照流程做事' },
        },
        exec,
      ),
    )
    expect(skill.path).toBe(join(workspace, 'flow-skill.zip'))
    expect(
      errorCode(
        await packRun(
          {
            action: 'export_skill',
            workflow: 'flow',
            skill: { name: 'Bad Name', description: 'x' },
          },
          exec,
        ),
      ),
    ).toBe('invalid_args')
  })
})
