/**
 * 工作流实例（运行状态）、产生物浏览与安全边界、仓储清理。
 */

import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { statRunPath } from '../../src/host/runs/files.ts'
import { RunService } from '../../src/host/runs/service.ts'
import { storageAction } from '../../src/host/runs/storage.ts'
import { instancesFile } from '../../src/host/runs/store.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../src/host/store/repository.ts'
import type { WorkflowLiteArgs } from '../../src/host/tool/args.ts'
import { createWorkflowLiteHandler, type ToolExecView } from '../../src/host/tool/tool.ts'
import type { InstanceView, StateEdit } from '../../src/shared/runState.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import { need } from '../support/need.ts'

let dataDir: string
let workspace: string
let repository: Repository
let runs: RunService
let notified: { session: string; text: string; summary: string }[]
let deliver: boolean
let run: (args: WorkflowLiteArgs, exec?: ToolExecView) => Promise<JsonValue>

function exec(session: string): ToolExecView {
  return { agent: { session: { header: { id: session, cwd: workspace } } } }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'workflow-lite-runs-'))
  workspace = join(dataDir, 'ws')
  await mkdir(workspace)
  repository = createRepository({
    dataDir,
    validate: (document, workflow) =>
      reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
  })
  await repository.ensureLayout()
  notified = []
  deliver = true
  runs = new RunService({
    dataDir: () => dataDir,
    validate: (document, workflow) =>
      reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
    notify: async (session, text, summary) => {
      if (!deliver) return false
      notified.push({ session, text, summary })
      return true
    },
  })
  run = createWorkflowLiteHandler({
    repository,
    dataDir: () => dataDir,
    maxResultBytes: () => 262_144,
    runs,
  })
  await run({ action: 'create', workflow: 'cr' })
  await run({ action: 'configure', workflow: 'cr', run_state: false })
  for (const id of ['scan', 'review', 'fix', 'report']) {
    await run({
      action: 'write_node',
      workflow: 'cr',
      node: id,
      content: `做 ${id}`,
      no_output: true,
    })
  }
  await run({ action: 'connect', workflow: 'cr', source: 'scan', target: 'review' })
  await run({ action: 'connect', workflow: 'cr', source: 'review', target: 'report', when: 'pass' })
  await run({ action: 'connect', workflow: 'cr', source: 'review', target: 'fix', when: 'fail' })
  await run({ action: 'connect', workflow: 'cr', source: 'fix', target: 'review' })
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

async function statePathOf(id: string): Promise<string | undefined> {
  return (await runs.list(undefined, true)).find((item) => item.id === id)?.statePath
}

async function compileWithRuns(session = 's1'): Promise<Record<string, unknown>> {
  await run({ action: 'configure', workflow: 'cr', run_state: true })
  const result = record(
    await run({ action: 'compile', workflow: 'cr', goal: '审一遍' }, exec(session)),
  )
  return { ...result, statePath: await statePathOf(String(result.instance)) }
}

async function view(id: string, session = 's1'): Promise<InstanceView> {
  const outcome = await runs.view(id, session)
  if (!outcome.ok || 'unchanged' in outcome.result) throw new Error('view failed')
  return outcome.result
}

async function withNotes(): Promise<void> {
  await run({
    action: 'write_resource',
    workflow: 'cr',
    node: 'notes',
    resource: { items: [{ kind: 'file', value: 'notes.md' }] },
  })
  await run({ action: 'connect', workflow: 'cr', source: 'scan', target: 'notes' })
}

describe('编译建实例与画布执行', () => {
  it('未开 runState 也建快照但不建 state.yaml；开启后生成 state.yaml、未跑前复用、开始后新建', async () => {
    const untracked = record(await run({ action: 'compile', workflow: 'cr' }, exec('s1')))
    const untrackedId = String(untracked.instance)
    expect(String(untracked.plan)).not.toContain('## 运行状态')
    expect(await readFile(String(record(untracked.payloadPaths).scan), 'utf8')).toMatch(
      /\n\n做 scan\n$/u,
    )
    expect(await statePathOf(untrackedId)).toBeUndefined()

    const first = await compileWithRuns()
    const firstId = String(first.instance)
    expect(String(first.plan)).toContain('## 运行状态')
    expect(String(first.plan)).not.toContain(String(first.statePath))
    expect(await readFile(join(workspace, '.workflow-lite', '.gitignore'), 'utf8')).toBe('*\n')

    const reused = record(await run({ action: 'compile', workflow: 'cr' }, exec('s1')))
    expect(reused.instance).toBe(firstId)

    const text = await readFile(String(first.statePath), 'utf8')
    await writeFile(String(first.statePath), text.replace('status: pending\n', 'status: running\n'))
    const fresh = record(await run({ action: 'compile', workflow: 'cr' }, exec('s1')))
    expect(fresh.instance).not.toBe(firstId)
  })

  it('runs.start：每调一次新建实例并记录 agent 来源，有编译问题拒绝建实例', async () => {
    const agent = {
      preset: 'ptc',
      model: { provider: 'acme', model: 'big', effort: 'high' },
      fallbacks: [{ kind: 'effort' as const, model: 'big', effort: 'high' }],
    }
    const load = await repository.load('cr')
    if (load.document === null) throw new Error('load failed')
    const s1 = await runs.start({
      workflow: 'cr',
      document: load.document,
      problems: load.problems,
      session: { id: 's1', cwd: workspace },
      agent,
    })
    if (!s1.ok) throw new Error(s1.error.message)
    expect((await view(s1.result.instance.id)).origin).toEqual({ channel: 'manual', agent })

    await run({ action: 'write_node', workflow: 'cr', node: 'scan', content: '' })
    const badLoad = await repository.load('cr')
    const blocked = await runs.start({
      workflow: 'cr',
      document: badLoad.document as WorkflowDocument,
      problems: badLoad.problems,
      session: { id: 's1', cwd: workspace },
    })
    expect(blocked.ok).toBe(false)
  })

  it('since 相等返回 unchanged，状态损坏或缺失返回对应状态问题', async () => {
    const result = await compileWithRuns()
    const id = String(result.instance)
    const statePath = String(result.statePath)
    const first = await view(id)
    const unchanged = await runs.view(id, 's1', first.mtime)
    expect(unchanged.ok && 'unchanged' in unchanged.result).toBe(true)

    await writeFile(
      statePath,
      (await readFile(statePath, 'utf8')).replace('status: pending\n', 'status: bad\n'),
    )
    expect((await view(id)).issues.map((i) => i.path)).toEqual(['status'])
    expect((await runs.list('s1', false))[0]?.stateProblem).toBe('invalid')
    await rm(statePath)
    expect((await runs.list('s1', false))[0]?.stateProblem).toBe('missing')
  })
})

describe('保存用户修改（状态、图与通知）', () => {
  async function started(): Promise<{ id: string; statePath: string }> {
    const result = await compileWithRuns()
    const statePath = String(result.statePath)
    const text = await readFile(statePath, 'utf8')
    await writeFile(
      statePath,
      text
        .replace('status: pending\n', 'status: running # 模型注释\n')
        .replace(
          '  scan:\n    status: pending\n',
          '  scan:\n    status: done\n    round: 1\n    finishedAt: 2026-10-02T14:30:00+08:00\n',
        ),
    )
    return { id: String(result.instance), statePath }
  }

  it('保留 YAML 注释与局部修改并通知模型；静默保存与模型不在运行时的通知暂存均按约定行为', async () => {
    const { id, statePath } = await started()
    const edits: StateEdit[] = [
      { path: ['nodes', 'scan', 'status'], from: 'done', to: 'pending' },
      { path: ['status'], from: 'running', to: 'waiting' },
      { path: ['note'], from: null, to: '先别修' },
    ]
    const saved = await runs.save(id, 's1', edits, '确认')
    expect(saved.ok && saved.result.notified).toBe(true)
    const text = await readFile(statePath, 'utf8')
    expect(text).toContain('# 模型注释')
    expect(parse(text)).toMatchObject({ status: 'waiting', note: '先别修' })
    expect(notified[0]?.text).toContain('用户的说明：确认')

    // quiet 不通知、不入暂存
    const q = await runs.save(
      id,
      's1',
      [{ path: ['note'], from: '先别修', to: '静默' }],
      undefined,
      undefined,
      { notify: false },
    )
    expect(q.ok && q.result.quiet).toBe(true)
    expect(await runs.takeNotices('s1')).toEqual([])

    // 送达失败 -> pendingNotice 在下次工具调用一次性返回
    deliver = false
    const pending = await runs.save(
      id,
      's1',
      [{ path: ['status'], from: 'waiting', to: 'cancelled' }],
      undefined,
    )
    expect(pending.ok && pending.result.notified).toBe(false)
    expect(
      JSON.parse(await readFile(instancesFile(dataDir), 'utf8')).instances[0].pendingNotice,
    ).toContain('cancelled')
    expect(record(await run({ action: 'list' }, exec('s1'))).userNotices as string[]).toHaveLength(
      1,
    )
    expect(record(await run({ action: 'list' }, exec('s1'))).userNotices).toBeUndefined()
  })

  it('状态字段冲突、违规状态与只读字段均拒绝写入', async () => {
    const { id, statePath } = await started()
    const before = await readFile(statePath, 'utf8')
    const conflict = await runs.save(
      id,
      's1',
      [{ path: ['nodes', 'review', 'status'], from: 'running', to: 'skipped' }],
      undefined,
    )
    expect(!conflict.ok && conflict.error.code).toBe('conflict')
    expect(await readFile(statePath, 'utf8')).toBe(before)

    expect(
      !(
        await runs.save(
          id,
          's1',
          [{ path: ['nodes', 'review', 'status'], from: 'pending', to: 'done' }],
          undefined,
        )
      ).ok,
    ).toBe(true)
    expect(
      !(await runs.save(id, 's1', [{ path: ['plan'], from: 'x', to: 'y' }], undefined)).ok,
    ).toBe(true)
  })

  it('修改画布图重算 planId 并重写任务描述，锁住已运行步骤，只挪位置静默不打扰', async () => {
    const result = await compileWithRuns()
    const id = String(result.instance)
    const statePath = String(result.statePath)
    await runs.state(id, { id: 's1', cwd: workspace }, { nodes: { scan: { status: 'done' } } })
    const loaded = await view(id)

    const withStep: WorkflowDocument = {
      ...loaded.document,
      nodes: [
        ...loaded.document.nodes.map((node) =>
          node.id === 'review' && node.type === 'wfNode'
            ? { ...node, data: { ...node.data, prompt: '换个审法' } }
            : node,
        ),
        { id: 'lint', type: 'wfNode', position: { x: 600, y: 300 }, data: { prompt: '跑 lint' } },
      ],
      edges: [
        ...loaded.document.edges,
        {
          id: 'scan->lint',
          source: 'scan',
          target: 'lint',
          sourceHandle: null,
          targetHandle: null,
        },
      ],
    }

    // 删掉已执行步骤被锁拦截
    const lockedSave = await runs.save(id, 's1', [], undefined, {
      base: loaded.summary.planId,
      document: {
        ...loaded.document,
        nodes: loaded.document.nodes.filter((n) => n.id !== 'scan'),
        edges: [],
      },
    })
    expect(!lockedSave.ok && lockedSave.error.code).toBe('invalid_args')

    const saved = await runs.save(id, 's1', [], '顺手查风格', {
      base: loaded.summary.planId,
      document: withStep,
    })
    if (!saved.ok) throw new Error(saved.error.message)
    expect(saved.result.planId).not.toBe(loaded.summary.planId)
    expect(parse(await readFile(statePath, 'utf8')).nodes.lint).toEqual({ status: 'pending' })
    expect(
      await readFile(join(workspace, '.workflow-lite', 'runs', id, 'tasks', 'lint.md'), 'utf8'),
    ).toContain('跑 lint')

    // 只改位置静默保存
    const after = await view(id)
    const moved = await runs.save(id, 's1', [], undefined, {
      base: after.summary.planId,
      document: {
        ...after.document,
        nodes: after.document.nodes.map((n) =>
          n.id === 'scan' ? { ...n, position: { x: 99, y: 99 } } : n,
        ),
      },
    })
    expect(moved.ok && moved.result.quiet).toBe(true)
  })
})

describe('产生物文件、文件夹浏览、编码、大图与路径安全', () => {
  it('识别 Markdown/HTML/二进制/BOM/UTF-16/GBK、tail 尾部切片与工作区越界拦截', async () => {
    await withNotes()
    const result = await compileWithRuns()
    const id = String(result.instance)
    const fileNode = need((await view(id)).document.nodes.find((n) => n.type === 'wfResource'))
    expect((await runs.file(id, { node: fileNode.id, item: 0 })).ok).toBe(true)

    const out = join(workspace, '.workflow-lite', 'runs', id, 'out')
    await mkdir(out, { recursive: true })
    await writeFile(join(out, 'notes.md'), '# 标题')
    expect(await runs.file(id, { node: fileNode.id, item: 0 })).toMatchObject({
      ok: true,
      result: { kind: 'markdown', display: `.workflow-lite/runs/${id}/out/notes.md` },
    })

    await writeFile(join(workspace, 'board.html'), '<h1>看板</h1>')
    expect((await runs.file(id, { path: 'board.html' })).ok).toBe(true)
    await writeFile(join(workspace, 'big.html'), `<h1>x</h1>${'y'.repeat(1_500_000)}`)
    expect(await runs.file(id, { path: 'big.html' })).toMatchObject({
      ok: true,
      result: { kind: 'html' },
    })

    const lines = Array.from({ length: 120_000 }, (_, n) => `第 ${n} 行`).join('\n')
    await writeFile(join(workspace, 'run.log'), `${lines}\n`)
    const tail = await runs.file(id, { path: 'run.log' }, { tail: true })
    if (!tail.ok) throw new Error(tail.error.message)
    expect(tail.result.cut).toBeGreaterThan(0)
    expect((tail.result.cut ?? 0) + Buffer.byteLength(tail.result.text ?? '')).toBe(
      Buffer.byteLength(`${lines}\n`),
    )
    expect(await runs.file(id, { path: 'run.log' })).toMatchObject({
      ok: true,
      result: { kind: 'tooLarge' },
    })

    await writeFile(join(workspace, 'bin.dat'), Buffer.from([1, 0, 2]))
    expect(await runs.file(id, { path: 'bin.dat' })).toMatchObject({
      ok: true,
      result: { kind: 'binary' },
    })
    await writeFile(join(workspace, 'u16.txt'), Buffer.from([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]))
    expect(await runs.file(id, { path: 'u16.txt' })).toMatchObject({
      ok: true,
      result: { text: '你好' },
    })
    await writeFile(join(workspace, 'gbk.txt'), Buffer.from([0xc4, 0xe3, 0xba, 0xc3]))
    expect(await runs.file(id, { path: 'gbk.txt' })).toMatchObject({
      ok: true,
      result: { text: '你好' },
    })

    expect((await runs.file(id, { path: '../outside.txt' })).ok).toBe(false)
    expect((await runs.file(id, { path: join(dataDir, 'instances.json') })).ok).toBe(false)
  })

  it('run/dir 与 Markdown 图片禁止 ../、盘符、协议与软链接/junction 逃逸', async () => {
    await run({
      action: 'write_resource',
      workflow: 'cr',
      node: 'ref',
      resource: {
        items: [{ kind: 'folder', value: join(workspace, 'shots').replace(/\\/gu, '/') }],
      },
    })
    await run({ action: 'connect', workflow: 'cr', source: 'ref', target: 'scan' })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])
    await mkdir(join(workspace, 'shots', 'deep'), { recursive: true })
    await mkdir(join(workspace, 'secret'), { recursive: true })
    await mkdir(join(workspace, 'reports', 'media'), { recursive: true })
    await writeFile(join(workspace, 'shots', 'a b.png'), png)
    await writeFile(join(workspace, 'shots', 'deep', 'note.md'), '# 注')
    await writeFile(join(workspace, 'secret', 'key.txt'), '外面的')
    await writeFile(join(workspace, 'reports', 'fix.md'), '![a](media/a.png)')
    await writeFile(join(workspace, 'reports', 'media', 'a.png'), png)
    await symlink(join(workspace, 'secret'), join(workspace, 'shots', 'link'), 'junction')
    const id = String((await compileWithRuns()).instance)

    const top = await runs.dir(id, { node: 'ref', item: 0 })
    if (!top.ok) throw new Error(top.error.message)
    expect(top.result.entries.find((e) => e.name === 'deep')).toMatchObject({ items: 1, images: 0 })
    expect(top.result.entries.find((e) => e.name === 'link')?.items).toBeUndefined()
    expect(await runs.image(id, { node: 'ref', item: 0, sub: 'a b.png' })).toMatchObject({
      ok: true,
      result: { mime: 'image/png' },
    })

    for (const sub of [
      '..',
      'deep/../..',
      '../outside.txt',
      'C:/x',
      'deep\\..\\..',
      'link',
      'link/key.txt',
    ]) {
      expect((await runs.dir(id, { node: 'ref', item: 0, sub })).ok, sub).toBe(false)
      expect((await runs.file(id, { node: 'ref', item: 0, sub })).ok, sub).toBe(false)
    }

    const doc = { path: 'reports/fix.md' }
    expect(await runs.image(id, doc, 'media/a.png')).toMatchObject({
      ok: true,
      result: { mime: 'image/png' },
    })
    for (const bad of [
      '../../outside.png',
      join(workspace, 'reports', 'media', 'a.png'),
      'file:///etc/x.png',
      'fix.md',
    ]) {
      expect((await runs.image(id, doc, bad)).ok, bad).toBe(false)
    }
  })

  it('run/stat、run/latest 与 statRunPath 100 文件大文件夹变更追踪', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-stat-'))
    try {
      const base = Date.now() / 1000 - 3600
      for (let i = 0; i < 100; i += 1) {
        const file = join(dir, `f${String(i).padStart(3, '0')}.txt`)
        await writeFile(file, String(i))
        await utimes(file, base + i, base + i)
      }
      const first = await statRunPath(dir, 'folder')
      expect(first?.size).toBe(100)
      await writeFile(join(dir, 'f099.txt'), 'again')
      const touched = await statRunPath(dir, 'folder')
      expect(touched?.mtime).toBeGreaterThan(first?.mtime ?? 0)
      await writeFile(join(dir, 'new.txt'), 'new')
      expect((await statRunPath(dir, 'folder'))?.size).toBe(101)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }

    await run({
      action: 'write_resource',
      workflow: 'cr',
      node: 'board',
      resource: { items: [{ kind: 'file', value: 'board.html' }] },
    })
    await run({ action: 'connect', workflow: 'cr', source: 'scan', target: 'board' })
    const first = String((await compileWithRuns()).instance)
    const second = String((await compileWithRuns()).instance)
    const out = (id: string): string => join(workspace, '.workflow-lite', 'runs', id, 'out')
    await mkdir(out(second), { recursive: true })
    await writeFile(join(out(second), 'board.html'), '<h1>二</h1>')
    await utimes(join(out(second), 'board.html'), new Date(1000_000), new Date(1000_000))
    expect(
      (await runs.latest('cr', [{ node: 'BOARD', value: ' board.html ' }])).latest[0]?.instance,
    ).toBe(second)
    await mkdir(out(first), { recursive: true })
    await writeFile(join(out(first), 'board.html'), '<h1>一</h1>')
    await utimes(join(out(first), 'board.html'), new Date(2000_000), new Date(2000_000))
    expect(
      (await runs.latest('cr', [{ node: 'BOARD', value: 'board.html' }])).latest[0]?.instance,
    ).toBe(first)
  })

  it('产出根目录支持 {instance}、工作区根 `.` 及无配置兼容，整卷版保留占位符', async () => {
    await withNotes()
    await run({ action: 'configure', workflow: 'cr', output_root: 'out/{instance}' })
    const custom = await compileWithRuns()
    expect(String(custom.plan)).toContain(`\`out/${String(custom.instance)}/notes.md\``)

    const full = record(await run({ action: 'compile', workflow: 'cr', full: true }, exec('s1')))
    expect(String(full.plan)).toContain('out/{instance}/notes.md')

    await run({ action: 'configure', workflow: 'cr', output_root: '.' })
    const rootOut = await compileWithRuns('s2')
    expect(String(rootOut.plan)).toContain('`notes.md`')
    expect((await view(String(rootOut.instance), 's2')).document.settings?.outputRoot).toBe('.')
  })
})

describe('state 工具、并发锁、归属恢复与接续查询', () => {
  function errorOf(value: unknown): Record<string, unknown> | undefined {
    const error = record(value).error
    return error === undefined ? undefined : record(error)
  }

  it('state 支持读写推进、拒绝缺 verdict 结束，以及未开启状态时首次写入自动创建', async () => {
    const untracked = record(await run({ action: 'compile', workflow: 'cr' }, exec('s1')))
    const uid = String(untracked.instance)
    expect(errorOf(await run({ action: 'state', instance: uid }, exec('s1')))?.code).toBe(
      'not_found',
    )
    expect(
      record(await run({ action: 'state', instance: uid, status: 'running' }, exec('s1'))).created,
    ).toBe(true)

    const compiled = await compileWithRuns()
    const id = String(compiled.instance)
    await run(
      { action: 'state', instance: id, nodes: [{ id: 'review', status: 'running' }] },
      exec('s1'),
    )
    const rejected = errorOf(
      await run(
        { action: 'state', instance: id, nodes: [{ id: 'review', status: 'done' }] },
        exec('s1'),
      ),
    )
    expect(rejected?.code).toBe('invalid_args')
    expect(JSON.stringify(rejected?.detail)).toContain('nodes.review.verdict')

    await run(
      {
        action: 'state',
        instance: id,
        nodes: [
          { id: 'scan', status: 'done' },
          { id: 'review', status: 'done', verdict: 'fail' },
          { id: 'fix', status: 'done' },
        ],
      },
      exec('s1'),
    )
    const resumed = record(await run({ action: 'resume', instance: id }, exec('s1')))
    expect(record(resumed.progress).next).toEqual([
      { node: 'review', round: 2, reason: 'flow', from: 'fix', loop: true },
    ])
  })

  it('并发 state 更新排队写入无丢失', async () => {
    const compiled = await compileWithRuns()
    const id = String(compiled.instance)
    await Promise.all(
      ['scan', 'review', 'fix', 'report'].map((step) =>
        run(
          { action: 'state', instance: id, nodes: [{ id: step, status: 'running' }] },
          exec('s1'),
        ),
      ),
    )
    const state = parse(await readFile(String(compiled.statePath), 'utf8'))
    for (const step of ['scan', 'review', 'fix', 'report']) {
      expect(state.nodes[step].status).toBe('running')
    }
    expect(state.log).toHaveLength(4)
  })

  it('归属转移与指定 next', async () => {
    const compiled = await compileWithRuns('s1')
    const id = String(compiled.instance)
    await runs.save(id, 's1', [{ path: ['next'], from: null, to: ['report'] }], undefined)
    expect(record(await run({ action: 'state', instance: id }, exec('s1'))).next).toEqual([
      { node: 'report', round: 1, reason: 'pinned' },
    ])

    await runs.bind(id, 's2')
    expect(await runs.list('s1', false)).toEqual([])
    expect((await runs.list('s2', false))[0]).toMatchObject({ id, current: true, session: 's2' })

    await runs.remove(id, true)
    expect(await runs.stateOf(id)).toBeNull()
  })

  it('用户输入必填校验与带 answers 编译', async () => {
    await run({
      action: 'write_node',
      workflow: 'cr',
      node: 'focus',
      input: { question: '重点看哪里？', required: true },
    })
    await run({ action: 'connect', workflow: 'cr', source: 'focus', target: 'review' })
    await run({ action: 'configure', workflow: 'cr', run_state: true })

    expect(
      (
        record(await run({ action: 'compile', workflow: 'cr' }, exec('s1'))).problems as JsonValue[]
      ).map((p) => record(p).code),
    ).toEqual(['input_missing'])

    const c1 = record(
      await run(
        { action: 'compile', workflow: 'cr', answers: [{ id: 'focus', value: 'A' }] },
        exec('s1'),
      ),
    )
    const c2 = record(
      await run(
        { action: 'compile', workflow: 'cr', answers: [{ id: 'focus', value: 'B' }] },
        exec('s1'),
      ),
    )
    expect(c1.instance).toBeDefined()
    expect(c2.instance).not.toBe(c1.instance)
  })

  it('结束实例按 workflowId 查询（改名保留）', async () => {
    const compiled = await compileWithRuns('s1')
    const id = String(compiled.instance)
    const workflowId = repository.workflowByName('cr')?.id
    if (workflowId === undefined) throw new Error('missing workflowId')

    expect((await repository.rename('cr', 'review')).ok).toBe(true)
    await run({ action: 'state', instance: id, status: 'done' }, exec('s1'))
    expect(await runs.newest(workflowId)).toMatchObject({ id, status: 'done' })
    const fin = await runs.finished(workflowId, 0, new Set())
    expect(fin.runs).toMatchObject([{ id }])
    expect((await runs.finished(workflowId, 0, new Set([id]))).runs).toEqual([])
    expect((await runs.stateOf(id))?.status).toBe('done')
  })

  it('storageAction：空目录归零、统计各区字节数并清理 .dispatch 遗留', async () => {
    const emptyStats = await storageAction(runs, dataDir, 'stats')
    expect(emptyStats.dispatchFiles).toBe(0)

    await mkdir(join(dataDir, '.dispatch', 'wf', 'plan'), { recursive: true })
    await writeFile(join(dataDir, '.dispatch', 'wf', 'plan', 'n1.md'), 'abc')
    await writeFile(join(dataDir, '.dispatch', 'wf', 'plan', 'n2.md'), 'de')
    expect(await storageAction(runs, dataDir, 'stats')).toMatchObject({
      workflows: 1,
      dispatchFiles: 2,
      dispatchBytes: 5,
    })
    expect(await storageAction(runs, dataDir, 'clearDispatch')).toMatchObject({
      cleared: 2,
      dispatchFiles: 0,
      dispatchBytes: 0,
    })
  })
})
