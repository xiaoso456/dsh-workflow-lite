import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { SkillViewer } from '../../src/host/hostFs.ts'
import { exportPack, type PackDeps, scanPack } from '../../src/host/pack/exporter.ts'
import { applyPack } from '../../src/host/pack/importer.ts'
import { inspectPack } from '../../src/host/pack/inspect.ts'
import { renameSkillDoc } from '../../src/host/pack/landing.ts'
import { openPack } from '../../src/host/pack/open.ts'
import { appendChunk, readChunk } from '../../src/host/pack/staging.ts'
import { compileWorkflow } from '../../src/host/plan.ts'
import { createMemory, readMemoryMeta, updateMemory } from '../../src/host/store/memories.ts'
import {
  assetsDir,
  memoriesDir,
  memoryFolder,
  pathKind,
  versionFile,
  workflowFile,
} from '../../src/host/store/paths.ts'
import type { Outcome } from '../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../src/host/store/repository.ts'
import { isTrigger, readDocument } from '../../src/shared/model.ts'
import { PACK_CHUNK_BYTES, PACK_FORMAT, PACK_KIND } from '../../src/shared/pack.ts'
import { addGlobalMemory, addStepMemory, memoryRefs } from '../../src/shared/presets.ts'
import {
  NODE_TYPE,
  RESOURCE_TYPE,
  type ResourceItem,
  TRIGGER_TYPE,
  type TriggerData,
  type WorkflowDocument,
} from '../../src/shared/types.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-pack-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
}

function expectError<T>(outcome: Outcome<T>): { code: string; message: string } {
  if (outcome.ok) throw new Error('expected failure')
  return outcome.error
}

const slash = (path: string): string => path.replace(/\\/gu, '/')

function viewer(entries: { name: string; path?: string }[]): SkillViewer {
  return async () => ({
    skills: {
      list: async () =>
        entries.map((entry) => ({
          name: entry.name,
          description: '',
          source: entry.path === undefined ? 'builtin' : 'user',
          ...(entry.path === undefined ? {} : { path: entry.path }),
          invocation: { modelInvocable: true },
        })),
      get: async () => undefined,
    },
  })
}

interface Side {
  dataDir: string
  skillsRoot: string
  repository: Repository
  deps: PackDeps
}

async function side(label: string, skills: { name: string; path?: string }[] = []): Promise<Side> {
  const dataDir = join(root, label, 'data')
  const skillsRoot = join(root, label, 'home', '.agents', 'skills')
  await mkdir(dataDir, { recursive: true })
  const repository = createRepository({ dataDir })
  return {
    dataDir,
    skillsRoot,
    repository,
    deps: {
      dataDir,
      repository,
      skills: viewer(skills),
      skillsRoot,
      plugin: '9.9.9',
      now: () => Date.UTC(2026, 9, 15),
    },
  }
}

function graph(items: ResourceItem[], prompt = '读资料，写报告'): WorkflowDocument {
  return {
    nodes: [
      { id: 'write', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt } },
      { id: 'spec', type: RESOURCE_TYPE, position: { x: 0, y: 100 }, data: { items } },
      {
        id: 'out',
        type: RESOURCE_TYPE,
        position: { x: 0, y: 200 },
        data: { items: [{ kind: 'file', value: 'report.md' }] },
      },
    ],
    edges: [
      {
        id: 'spec->write',
        source: 'spec',
        target: 'write',
        sourceHandle: null,
        targetHandle: null,
      },
      { id: 'write->out', source: 'write', target: 'out', sourceHandle: null, targetHandle: null },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

async function makeWorkflow(
  repository: Repository,
  name: string,
  documents: WorkflowDocument[],
): Promise<void> {
  expectOk(await repository.create(name))
  for (const [index, document] of documents.entries()) {
    expectOk(await repository.save(name, document, { baseHash: null }))
    expectOk(await repository.saveVersion(name, `第 ${index + 1} 版`))
  }
}

async function download(dataDir: string, token: string): Promise<Uint8Array> {
  const parts: Buffer[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const chunk: { data: string; next: number | null } = expectOk(
      await readChunk(dataDir, token, offset),
    )
    parts.push(Buffer.from(chunk.data, 'base64'))
    offset = chunk.next
  }
  return new Uint8Array(Buffer.concat(parts))
}

async function upload(dataDir: string, zip: Uint8Array): Promise<string> {
  let token: string | undefined
  for (let offset = 0; offset < zip.length; offset += PACK_CHUNK_BYTES) {
    const part = Buffer.from(zip.subarray(offset, offset + PACK_CHUNK_BYTES)).toString('base64')
    token = expectOk(await appendChunk(dataDir, token, offset, part)).token
  }
  return token as string
}

async function sourceSide(): Promise<{ from: Side; ext: string; items: ResourceItem[] }> {
  const ext = join(root, 'ext')
  await mkdir(join(ext, 'docs', '.git'), { recursive: true })
  await writeFile(join(ext, 'spec.md'), '# 需求')
  await writeFile(join(ext, 'docs', 'a.md'), 'A')
  await writeFile(join(ext, 'docs', '.git', 'HEAD'), 'ref')
  const skillDir = join(root, 'src-skills', 'my-skill')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: my-skill\ndescription: x\n---\n正文')
  await writeFile(join(skillDir, 'run.sh'), 'echo hi')
  const from = await side('from', [
    { name: 'my-skill', path: join(skillDir, 'SKILL.md') },
    { name: 'web' },
  ])
  const items: ResourceItem[] = [
    { kind: 'file', value: slash(join(ext, 'spec.md')) },
    { kind: 'folder', value: slash(join(ext, 'docs')) },
    { kind: 'file', value: 'README.md' },
    { kind: 'skill', value: 'my-skill' },
    { kind: 'skill', value: 'web' },
    { kind: 'file', value: '{workflow}/notes.md' },
    { kind: 'url', value: 'https://example.com' },
  ]
  await makeWorkflow(from.repository, 'review', [graph(items, '第一版'), graph(items, '第二版')])
  await mkdir(assetsDir(from.dataDir, 'review'), { recursive: true })
  await writeFile(join(assetsDir(from.dataDir, 'review'), 'notes.md'), '笔记')
  return { from, ext, items }
}

function card(id: string, data: TriggerData): WorkflowDocument['nodes'][number] {
  return { id, type: TRIGGER_TYPE, position: { x: 0, y: 0 }, data }
}

describe('导出盘点与参数校验', () => {
  it('按种类分流外部资源、过滤 .git、重名换名，并检出缺失文件与无效版本', async () => {
    const { from } = await sourceSide()
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1, 2] }))
    const by = (value: string) => scan.items.find((item) => item.value.endsWith(value))
    expect(by('spec.md')).toMatchObject({
      state: 'pack',
      as: '{workflow}/spec.md',
      versions: [1, 2],
    })
    expect(by('docs')).toMatchObject({ state: 'pack', as: '{workflow}/docs', files: 1, skipped: 1 })
    expect(by('README.md')?.state).toBe('relative')
    expect(by('report.md')?.state).toBe('output')
    expect(by('my-skill')).toMatchObject({ state: 'pack', files: 2, source: 'user' })
    expect(by('web')?.state).toBe('builtin')
    expect(by('{workflow}/notes.md')?.state).toBe('assets')
    expect(scan.items.some((item) => item.kind === 'url')).toBe(false)

    await writeFile(join(assetsDir(from.dataDir, 'review'), 'spec.md'), '已有')
    const renamedScan = expectOk(await scanPack(from.deps, { name: 'review', versions: [2] }))
    expect(renamedScan.items.find((item) => item.value.endsWith('ext/spec.md'))?.as).toBe(
      '{workflow}/spec-2.md',
    )

    const empty = await side('missing-check')
    await makeWorkflow(empty.repository, 'w', [
      graph([{ kind: 'file', value: slash(join(root, 'nope.md')) }]),
    ])
    expect(expectOk(await scanPack(empty.deps, { name: 'w', versions: [1] })).items[0]?.state).toBe(
      'missing',
    )
    expect(expectError(await scanPack(empty.deps, { name: 'w', versions: [7] })).code).toBe(
      'not_found',
    )
    expect(expectError(await scanPack(empty.deps, { name: 'w', versions: [] })).code).toBe(
      'invalid_args',
    )
  })
})

describe('导出 → 导入（新工作流与合并）', () => {
  it('MCP 服务不随包带走：盘点时列为本机服务，清单里记下，导入时看这台 DSH 有没有', async () => {
    const from = await side('mcp-from')
    await makeWorkflow(from.repository, 'lit', [
      graph([
        { kind: 'mcp', value: 'pubmed' },
        { kind: 'mcp', value: 'tmdb' },
      ]),
    ])
    const scan = expectOk(await scanPack(from.deps, { name: 'lit', versions: [1] }))
    expect(scan.items.filter((item) => item.kind === 'mcp')).toMatchObject([
      { value: 'pubmed', state: 'host' },
      { value: 'tmdb', state: 'host' },
    ])
    const exported = expectOk(await exportPack(from.deps, { name: 'lit', versions: [1], pack: [] }))
    const zip = await download(from.dataDir, exported.token)
    expect(expectOk(openPack(zip)).manifest.external).toEqual([
      { kind: 'mcp', value: 'pubmed', why: 'host' },
      { kind: 'mcp', value: 'tmdb', why: 'host' },
    ])

    const to = await side('mcp-to')
    to.deps.mcp = () => ({
      available: true,
      complete: true,
      servers: [{ name: 'pubmed', enabled: false, source: 'manager' }],
    })
    const preview = expectOk(await inspectPack(to.deps, { token: await upload(to.dataDir, zip) }))
    expect(preview.external.map(({ value, found }) => [value, found])).toEqual([
      ['pubmed', true],
      ['tmdb', false],
    ])

    // 清单没列全（只看得到在跑的）：没列出来的说不准
    to.deps.mcp = () => ({
      available: true,
      complete: false,
      servers: [{ name: 'pubmed', enabled: true, source: 'tools' }],
    })
    const partial = expectOk(await inspectPack(to.deps, { token: await upload(to.dataDir, zip) }))
    expect(partial.external.map(({ value, found }) => [value, found])).toEqual([
      ['pubmed', true],
      ['tmdb', null],
    ])

    const blind = await side('mcp-blind')
    const unknown = expectOk(
      await inspectPack(blind.deps, { token: await upload(blind.dataDir, zip) }),
    )
    expect(unknown.external.every((entry) => entry.found === null)).toBe(true)
  })

  it('完整往返：版本、资料、skill、标签与颜色落盘且计划编译成绝对路径，同名冲突需另存', async () => {
    const { from } = await sourceSide()
    expectOk(await from.repository.setTags('review', ['周报', '写作']))
    expectOk(await from.repository.setTagColor('写作', 'teal'))
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1, 2] }))
    const pack = scan.items.filter((item) => item.state === 'pack').map((item) => item.key)
    const exported = expectOk(
      await exportPack(from.deps, { name: 'review', versions: [1, 2], pack }),
    )
    expect(exported.fileName).toBe('review.wflite.zip')
    const zip = await download(from.dataDir, exported.token)

    // 源工作流不被改写；清单不泄露导出端绝对路径
    const original = readDocument(
      (await readFile(workflowFile(from.dataDir, 'review'), 'utf8')) ?? '',
    )
    expect(JSON.stringify(original.document)).not.toContain('{workflow}/spec.md')
    const opened = expectOk(openPack(zip))
    expect(opened.manifest).toMatchObject({
      format: PACK_FORMAT,
      current: 2,
      workflow: { name: 'review' },
      tags: ['周报', '写作'],
      tagColors: { 写作: 'teal' },
    })
    expect(new TextDecoder().decode(opened.entries.get('manifest.json'))).not.toContain(
      slash(join(root, 'ext')),
    )

    const to = await side('to', [{ name: 'web' }])
    const token = await upload(to.dataDir, zip)
    const preview = expectOk(await inspectPack(to.deps, { token }))
    expect(preview.skills[0]).toMatchObject({
      name: 'my-skill',
      state: 'new',
      target: slash(join(to.skillsRoot, 'my-skill')),
    })
    expect(preview.external.find((entry) => entry.value === 'web')?.found).toBe(true)

    const applied = expectOk(await applyPack(to.deps, { token, mode: 'new', name: 'review' }))
    expect(applied).toMatchObject({ name: 'review', versions: [1, 2], duplicates: [], assets: 3 })
    expect(await readFile(join(to.skillsRoot, 'my-skill', 'run.sh'), 'utf8')).toBe('echo hi')
    expect(await pathKind(join(assetsDir(to.dataDir, 'review'), 'docs', '.git'))).toBe('missing')

    const plan = expectOk(await compileWorkflow(to.repository, to.dataDir, 'review'))
    expect(plan.plan).toContain(slash(join(assetsDir(to.dataDir, 'review'), 'spec.md')))
    expect(plan.plan).not.toContain('{workflow}')
    expect(expectError(await inspectPack(to.deps, { token })).code).toBe('not_found')

    // 重名新建报冲突并建议新名
    const dupToken = await upload(to.dataDir, zip)
    expect(expectOk(await inspectPack(to.deps, { token: dupToken }))).toMatchObject({
      exists: true,
      suggested: 'review-2',
    })
    expect(
      expectError(await applyPack(to.deps, { token: dupToken, mode: 'new', name: 'review' })).code,
    ).toBe('conflict')
    expectOk(await applyPack(to.deps, { token: dupToken, mode: 'new', name: 'review-2' }))
    expect(expectOk(await to.repository.listVersions('review-2'))).toHaveLength(2)
  })

  it('并入已有工作流：相同版本去重、保留未存本地、按策略覆盖或保留冲突文件', async () => {
    const { from } = await sourceSide()
    expectOk(await from.repository.setTags('review', ['周报', '本机']))
    expectOk(await from.repository.setTagColor('周报', 'pink'))
    expectOk(await from.repository.setTagColor('本机', 'olive'))
    const exported = expectOk(
      await exportPack(from.deps, { name: 'review', versions: [1, 2], pack: [] }),
    )
    const zip = await download(from.dataDir, exported.token)

    const to = await side('to')
    await makeWorkflow(to.repository, 'review', [graph([], '本机的一版')])
    expectOk(await to.repository.setTags('review', ['本机']))
    expectOk(await to.repository.setTagColor('本机', 'slate'))
    expectOk(await to.repository.save('review', graph([], '没存的改动'), { baseHash: null }))
    await mkdir(assetsDir(to.dataDir, 'review'), { recursive: true })
    await writeFile(join(assetsDir(to.dataDir, 'review'), 'notes.md'), '本机的笔记')

    const token = await upload(to.dataDir, zip)
    expect(expectOk(await inspectPack(to.deps, { token }))).toMatchObject({
      exists: true,
      unsaved: true,
      clashes: ['notes.md'],
    })
    const applied = expectOk(
      await applyPack(to.deps, { token, mode: 'merge', name: 'review', assets: 'local' }),
    )
    expect(applied.versions).toEqual([2, 3])
    expect(await to.repository.tagsOf('review')).toEqual(['本机', '周报'])
    expect(await to.repository.tagColors()).toEqual({ 本机: 'slate', 周报: 'pink' })
    expect(await readFile(join(assetsDir(to.dataDir, 'review'), 'notes.md'), 'utf8')).toBe(
      '本机的笔记',
    )

    const again = await upload(to.dataDir, zip)
    const second = expectOk(
      await applyPack(to.deps, { token: again, mode: 'merge', name: 'review', assets: 'package' }),
    )
    expect(second).toMatchObject({ versions: [], duplicates: [1, 2] })
    expect(await readFile(join(assetsDir(to.dataDir, 'review'), 'notes.md'), 'utf8')).toBe('笔记')

    expect(
      expectError(
        await applyPack(to.deps, {
          token: await upload(to.dataDir, zip),
          mode: 'merge',
          name: 'nope',
        }),
      ).code,
    ).toBe('invalid_args')
  })

  it('只要最新：预览给出两种选法各自怎么并入，导入时只收当前那一版（另存时编号照包里的）', async () => {
    const { from } = await sourceSide()
    const exported = expectOk(
      await exportPack(from.deps, { name: 'review', versions: [1, 2], pack: [] }),
    )
    const zip = await download(from.dataDir, exported.token)
    const to = await side('to')
    await makeWorkflow(to.repository, 'review', [graph([], '本机的一版')])

    const token = await upload(to.dataDir, zip)
    expect(expectOk(await inspectPack(to.deps, { token })).merge).toEqual({
      existing: [{ n: 1, note: '第 1 版' }],
      plans: {
        all: {
          placed: [
            { from: 1, to: 2 },
            { from: 2, to: 3 },
          ],
          duplicates: [],
        },
        latest: { placed: [{ from: 2, to: 2 }], duplicates: [] },
      },
    })
    const merged = expectOk(
      await applyPack(to.deps, { token, mode: 'merge', name: 'review', versions: 'latest' }),
    )
    expect(merged).toMatchObject({ versions: [2], duplicates: [] })
    expect(expectOk(await to.repository.listVersions('review'))).toHaveLength(2)

    // 再读一次同一个包：包里的 v2 和本机的 v2 一样了，两种选法都跳过它。
    const again = await upload(to.dataDir, zip)
    const preview = expectOk(await inspectPack(to.deps, { token: again }))
    expect(preview.merge?.plans).toEqual({
      all: {
        placed: [
          { from: 1, to: 3 },
          { from: 2, to: 2 },
        ],
        duplicates: [2],
      },
      latest: { placed: [{ from: 2, to: 2 }], duplicates: [2] },
    })
    const copied = expectOk(
      await applyPack(to.deps, { token: again, mode: 'new', name: 'review-2', versions: 'latest' }),
    )
    expect(copied.versions).toEqual([2])
    expect(
      expectOk(await to.repository.listVersions('review-2')).map((version) => version.n),
    ).toEqual([2])
  })

  it('会话启动设置：缺省只保留权限，按工作流与每张触发卡片开关分别裁剪', async () => {
    const from = await side('choices')
    const base = graph([])
    const model = { provider: 'deepseek', model: 'deepseek-v4', effort: 'high' }
    const trigger = (id: string, launch: TriggerData['launch']) =>
      card(id, { source: { kind: 'http' }, launch, enabled: true })

    const first: WorkflowDocument = {
      ...base,
      settings: { runState: true, model, preset: 'ptc', permission: 'read-only' },
      nodes: [
        ...base.nodes,
        trigger('logs', { model, preset: 'ptc', permission: 'workspace-write', session: 'last' }),
        trigger('backup', { model, preset: 'ptc', permission: 'read-only' }),
      ],
    }
    const second: WorkflowDocument = {
      ...first,
      settings: { runState: true, preset: 'ptc', permission: 'read-only' },
      nodes: [
        ...base.nodes,
        trigger('logs', {
          model: { ...model, effort: 'low' },
          permission: 'workspace-write',
          session: 'last',
        }),
        trigger('backup', { model, preset: 'ptc', permission: 'read-only' }),
      ],
    }
    await makeWorkflow(from.repository, 'review', [first, second])

    const packAndApply = async (name: string, opts: Partial<Parameters<typeof exportPack>[1]>) => {
      const exp = expectOk(
        await exportPack(from.deps, { name: 'review', versions: [1, 2], pack: [], ...opts }),
      )
      const tok = await upload(from.dataDir, await download(from.dataDir, exp.token))
      expectOk(await applyPack(from.deps, { token: tok, mode: 'new', name }))
      return Promise.all(
        [1, 2].map(async (n) => expectOk(await from.repository.readVersion(name, n)).document),
      )
    }

    const [def1] = await packAndApply('plain', {})
    expect(def1?.settings).toEqual({ runState: true, permission: 'read-only' })

    const [p1, p2] = await packAndApply('picked', {
      choice: { model: true, preset: false, permission: false },
      triggerChoices: [
        { node: 'logs', choice: { model: true, preset: false, permission: false } },
        { node: 'backup', choice: { model: false, preset: true, permission: true } },
      ],
    })
    expect(p1?.settings).toEqual({ runState: true, model })
    expect(p2?.settings).toEqual({ runState: true })
    expect([p1, p2].map((doc) => doc?.nodes.filter(isTrigger).map((n) => n.data.launch))).toEqual([
      [
        { model, session: 'last' },
        { preset: 'ptc', permission: 'read-only' },
      ],
      [
        { model: { ...model, effort: 'low' }, session: 'last' },
        { preset: 'ptc', permission: 'read-only' },
      ],
    ])
  })

  it('步骤的执行设置：逐步勾选，和工作流设置的勾选无关；没列出的步骤不带', async () => {
    const from = await side('step-choices')
    const model = { provider: 'deepseek', model: 'deepseek-v4', effort: 'high' }
    const base = graph([])
    const document: WorkflowDocument = {
      ...base,
      settings: { preset: 'ptc', model },
      nodes: [
        {
          id: 'write',
          type: NODE_TYPE,
          position: { x: 0, y: 0 },
          data: { prompt: '写', preset: 'writer', model },
        },
        {
          id: 'check',
          type: NODE_TYPE,
          position: { x: 0, y: 300 },
          data: { prompt: '查', preset: 'reviewer' },
        },
        ...base.nodes.slice(1),
      ],
    }
    await makeWorkflow(from.repository, 'review', [document])
    const exp = expectOk(
      await exportPack(from.deps, {
        name: 'review',
        versions: [1],
        pack: [],
        choice: { model: false, preset: false, permission: true },
        stepChoices: [{ step: 'write', choice: { model: true, preset: false, permission: false } }],
      }),
    )
    const tok = await upload(from.dataDir, await download(from.dataDir, exp.token))
    expectOk(await applyPack(from.deps, { token: tok, mode: 'new', name: 'steps' }))
    const back = expectOk(await from.repository.readVersion('steps', 1)).document
    const step = (id: string) => back.nodes.find((node) => node.id === id)?.data
    expect(back.settings).toBeUndefined()
    expect(step('write')).toEqual({ prompt: '写', model })
    expect(step('check')).toEqual({ prompt: '查' })
  })
})

describe('触发卡片导出与导入校验', () => {
  async function triggerSide(): Promise<Side> {
    const from = await side('triggers')
    const base = graph([])
    const document: WorkflowDocument = {
      ...base,
      nodes: [
        ...base.nodes,
        card('tick', {
          source: {
            kind: 'schedule',
            schedule: { kind: 'every', seconds: 300 },
            check: { command: 'node check.mjs', when: 'success' },
          },
          enabled: true,
          workspace: slash(join(root, 'nowhere')),
          launch: { session: 'fixed', sessionId: 'abc' },
        }),
        card('hook', {
          label: '收信',
          source: { kind: 'http', hook: 'review', token: 'secret-token' },
          enabled: true,
        }),
      ],
    }
    await makeWorkflow(from.repository, 'review', [document])
    const dir = join(assetsDir(from.dataDir, 'review'), 'triggers')
    const put = async (rel: string, text: string): Promise<void> => {
      await mkdir(join(dir, rel, '..'), { recursive: true })
      await writeFile(join(dir, rel), text)
    }
    await put('watch.mjs', 'export {}')
    await put('tick/check.mjs', 'process.exit(0)')
    await put('tick/samples/a.json', '{}')
    await put('tick/secrets/key.txt', 'k1')
    await put('tick/data/state.json', '{"n":1}')
    await put('hook/secrets/h.txt', 'h1')
    await writeFile(join(assetsDir(from.dataDir, 'review'), 'notes.md'), 'n')
    return from
  }

  async function packed(from: Side, request: Parameters<typeof exportPack>[1]) {
    const exported = expectOk(await exportPack(from.deps, request))
    return expectOk(openPack(await download(from.dataDir, exported.token)))
  }

  it('盘点、默认与筛选导出（触发脚本/密钥/数据），以及导入覆盖卡片与缺项预览', async () => {
    const from = await triggerSide()
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1] }))
    expect(scan.assets?.files).toBe(1)
    expect(scan.triggerScripts?.files).toBe(3)
    expect(scan.triggers).toEqual([
      expect.objectContaining({
        node: 'tick',
        command: true,
        secrets: { names: ['key.txt'], bytes: 2 },
        data: { files: 1, bytes: 7 },
      }),
      expect.objectContaining({
        node: 'hook',
        label: '收信',
        command: false,
        secrets: { names: ['h.txt'], bytes: 2 },
      }),
    ])

    const defaultOpened = await packed(from, { name: 'review', versions: [1], pack: [] })
    expect(defaultOpened.manifest.assets.map((f) => f.path).sort()).toEqual([
      'notes.md',
      'triggers/tick/check.mjs',
      'triggers/tick/samples/a.json',
      'triggers/watch.mjs',
    ])

    const filteredOpened = await packed(from, {
      name: 'review',
      versions: [1],
      pack: [],
      triggers: ['hook'],
      secrets: ['hook'],
    })
    expect(filteredOpened.manifest.assets.map((f) => f.path).sort()).toEqual([
      'notes.md',
      'triggers/hook/secrets/h.txt',
    ])
    expect(filteredOpened.versions[0]?.document.nodes.filter(isTrigger).map((n) => n.id)).toEqual([
      'hook',
    ])

    // 预览报缺失原因并落地密钥；旧包 nodeCount 以实际入包图为准
    const to = await side('triggers-to')
    const withSecret = await packed(from, {
      name: 'review',
      versions: [1],
      pack: [],
      secrets: ['tick'],
    })
    const zipBytes = zipSync(Object.fromEntries(withSecret.entries))
    const preview = expectOk(
      await inspectPack(to.deps, { token: await upload(to.dataDir, zipBytes) }),
    )
    expect(preview.triggers).toEqual({
      cards: [
        { node: 'tick', label: '', kind: 'schedule', enabled: true, gaps: [{ kind: 'session' }] },
        { node: 'hook', label: '收信', kind: 'http', enabled: true, gaps: [{ kind: 'workspace' }] },
      ],
      secrets: 1,
    })
  })

  it('HTTP 钩子防撞、并发抢占重检、shell 目录拦截、catalog 缺项与导入开关覆写', async () => {
    const from = await side('hooks-check')
    const workspace = slash(join(from.dataDir, 'ws'))
    await mkdir(workspace, { recursive: true })
    const shellDir = slash(join(workspace, 'bash'))
    await mkdir(shellDir)
    const base = graph([])

    await makeWorkflow(from.repository, 'review', [
      {
        ...base,
        settings: { model: { provider: 'ds', model: 'gone' } },
        nodes: [
          ...base.nodes,
          card('hook', {
            source: { kind: 'http', hook: 'review', token: 't' },
            workspace,
            enabled: true,
            launch: { model: { provider: 'ds', model: 'chat' } },
          }),
          card('bad', {
            source: { kind: 'http', hook: 'bad', token: 't' },
            workspace,
            shell: shellDir,
            enabled: true,
            launch: {
              model: { provider: 'nowhere', model: 'x' },
              preset: 'ghost',
              permission: 'never',
            },
          }),
          card('inherit', {
            source: { kind: 'http', hook: 'inh', token: 't' },
            workspace,
            enabled: true,
          }),
        ],
      },
    ])
    const exp = expectOk(
      await exportPack(from.deps, {
        name: 'review',
        versions: [1],
        pack: [],
        choice: { model: true, preset: true, permission: true },
      }),
    )
    const zip = await download(from.dataDir, exp.token)

    const to = await side('hooks-to')
    const hostDeps: PackDeps = {
      ...to.deps,
      catalog: async () => ({
        presets: [{ id: 'standard', name: '', isDefault: true }],
        providers: [
          { id: 'ds', name: 'DeepSeek', models: [{ id: 'chat', name: 'chat', efforts: [] }] },
        ],
        failures: [],
        modelSelectable: true,
        permissions: { options: [{ id: 'read-only', name: 'read-only' }], defaultId: 'read-only' },
      }),
    }
    const token = await upload(to.dataDir, zip)
    const preview = expectOk(await inspectPack(hostDeps, { token }))
    expect(preview.triggers?.cards.map((c) => c.gaps.map((g) => g.kind))).toEqual([
      [],
      ['shell', 'provider', 'preset', 'permission'],
      ['model'],
    ])

    // 预览之后本机占用 'review' 钩子，确认导入时重新拦截
    await makeWorkflow(to.repository, 'local', [
      {
        ...base,
        nodes: [
          ...base.nodes,
          card('h', {
            source: { kind: 'http', hook: 'review', token: 'x' },
            workspace,
            enabled: true,
          }),
        ],
      },
    ])
    expectOk(
      await applyPack(hostDeps, { token, mode: 'new', name: 'copy', enable: ['hook', 'bad'] }),
    )
    const loaded = await to.repository.load('copy')
    expect(loaded.document?.nodes.filter(isTrigger).map((n) => n.data.enabled)).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('接续卡片检查上游缺失与 runState，导入后重映射为目标机新工作流 ID', async () => {
    const from = await side('chain-export')
    const to = await side('chain-import')
    const base = graph([])
    await makeWorkflow(from.repository, 'upstream', [{ ...base, settings: { runState: true } }])
    const originalId = (await from.repository.load('upstream')).document?.workflowId
    if (originalId === undefined) throw new Error('missing upstream id')

    await makeWorkflow(from.repository, 'downstream', [
      {
        ...base,
        nodes: [
          ...base.nodes,
          card('chain', {
            source: { kind: 'after', workflow: originalId },
            workspace: slash(to.dataDir),
            enabled: true,
          }),
        ],
      },
    ])
    const exp = expectOk(
      await exportPack(from.deps, { name: 'downstream', versions: [1], pack: [] }),
    )
    const zip = await download(from.dataDir, exp.token)

    const tok1 = await upload(to.dataDir, zip)
    expect(expectOk(await inspectPack(to.deps, { token: tok1 })).triggers?.cards[0]?.gaps).toEqual([
      { kind: 'after', workflow: 'upstream', reason: 'missing' },
    ])
    await makeWorkflow(to.repository, 'upstream', [base])
    expect(expectOk(await inspectPack(to.deps, { token: tok1 })).triggers?.cards[0]?.gaps).toEqual([
      { kind: 'after', workflow: 'upstream', reason: 'runState' },
    ])

    const up = await to.repository.load('upstream')
    expectOk(
      await to.repository.save(
        'upstream',
        { ...base, settings: { runState: true } },
        { baseHash: up.hash },
      ),
    )
    expectOk(await applyPack(to.deps, { token: tok1, mode: 'new', name: 'ready' }))
    const ready = await to.repository.load('ready')
    const newUpId = (await to.repository.load('upstream')).document?.workflowId
    expect(newUpId).not.toBe(originalId)
    expect(ready.document?.nodes.find(isTrigger)?.data).toMatchObject({
      enabled: true,
      source: { kind: 'after', workflow: newUpId },
    })
  })
})

describe('记忆跟着导出导入走', () => {
  async function memorySource(): Promise<Side> {
    const from = await side('mem-from')
    const memory = { dataDir: from.dataDir, repository: from.repository }
    expectOk(await createMemory(memory, { type: 'step', id: 'review-write', name: '写报告的做法' }))
    expectOk(
      await createMemory(memory, { type: 'workflow', id: 'review', description: '项目约定' }),
    )
    await mkdir(join(memoryFolder(from.dataDir, 'review-write'), 'scripts'), { recursive: true })
    await writeFile(join(memoryFolder(from.dataDir, 'review-write'), 'SKILL.md'), '# 写报告')
    await writeFile(join(memoryFolder(from.dataDir, 'review-write'), 'scripts', 'fmt.sh'), 'echo')
    await writeFile(join(memoryFolder(from.dataDir, 'review'), 'SKILL.md'), '# 约定')

    let document: WorkflowDocument = {
      nodes: [
        { id: 'write', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: '写报告' } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const added = addStepMemory(
      document,
      'write',
      { memory: 'review-write', type: 'step' },
      { x: 0, y: 100 },
    )
    if (added === null) throw new Error('failed addStepMemory')
    document = addGlobalMemory(
      added.document,
      { memory: 'review', type: 'workflow' },
      { x: 0, y: 0 },
    ).document
    await makeWorkflow(from.repository, 'review', [document])
    return from
  }

  async function exportMem(from: Side, pick?: (id: string) => boolean): Promise<Uint8Array> {
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1] }))
    const pack = scan.items
      .filter((item) => item.state === 'memory' && (pick?.(item.memory?.id ?? '') ?? true))
      .map((item) => item.key)
    const out = expectOk(await exportPack(from.deps, { name: 'review', versions: [1], pack }))
    return download(from.dataDir, out.token)
  }

  it('盘点识别库中记忆与缺失记忆，导出未勾选内容时仅建空记忆元信息', async () => {
    const from = await memorySource()
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1] }))
    expect(scan.items.filter((i) => i.memory).map((i) => [i.state, i.memory?.id, i.files])).toEqual(
      expect.arrayContaining([
        ['memory', 'review-write', 2],
        ['memory', 'review', 1],
      ]),
    )
    await rm(join(memoriesDir(from.dataDir), 'review.json'))
    const rescan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1] }))
    expect(rescan.items.find((i) => i.value === '{memory}/review')?.state).toBe('missing')

    const partialZip = await exportMem(from, (id) => id !== 'review-write')
    const to = await side('mem-partial')
    const token = await upload(to.dataDir, partialZip)
    expect(
      expectOk(await inspectPack(to.deps, { token })).memories.find((m) => m.id === 'review-write')
        ?.files,
    ).toBe(0)
    expectOk(await applyPack(to.deps, { token, mode: 'new', name: 'review' }))
    expect(await readMemoryMeta(to.dataDir, 'review-write')).toMatchObject({ name: '写报告的做法' })
  })

  it('新机建记忆并编入绝对路径；同 id 冲突默认另存并改图引用，或选用本机保留原库', async () => {
    const from = await memorySource()
    const zip = await exportMem(from)

    const fresh = await side('mem-fresh')
    const tok1 = await upload(fresh.dataDir, zip)
    expectOk(await applyPack(fresh.deps, { token: tok1, mode: 'new', name: 'review' }))
    expect(
      await readFile(
        join(memoryFolder(fresh.dataDir, 'review-write'), 'scripts', 'fmt.sh'),
        'utf8',
      ),
    ).toBe('echo')
    const plan = expectOk(await compileWorkflow(fresh.repository, fresh.dataDir, 'review'))
    expect(plan.plan).toContain(slash(memoryFolder(fresh.dataDir, 'review-write')))
    expect(plan.plan).not.toContain('{memory}')

    // 冲突场景：copy vs use
    const to = await side('mem-conflict')
    const local = { dataDir: to.dataDir, repository: to.repository }
    expectOk(await createMemory(local, { type: 'step', id: 'review-write' }))
    expectOk(await updateMemory(local, { id: 'review-write', name: '本机的' }))
    await writeFile(join(memoryFolder(to.dataDir, 'review-write'), 'SKILL.md'), '# 本机')

    const tokCopy = await upload(to.dataDir, zip)
    expect(
      expectOk(await inspectPack(to.deps, { token: tokCopy })).memories.find(
        (m) => m.id === 'review-write',
      ),
    ).toMatchObject({ exists: true, existingName: '本机的', rename: 'review-write-2' })

    const copied = expectOk(
      await applyPack(to.deps, { token: tokCopy, mode: 'new', name: 'review' }),
    )
    expect(copied.memories).toEqual(
      expect.arrayContaining([{ id: 'review-write', as: 'review-write-2', action: 'copy' }]),
    )
    expect(memoryRefs((await to.repository.load('review')).document as WorkflowDocument)).toContain(
      'review-write-2',
    )

    const tokUse = await upload(to.dataDir, zip)
    expectOk(
      await applyPack(to.deps, {
        token: tokUse,
        mode: 'new',
        name: 'review-2',
        memories: { 'review-write': 'use' },
      }),
    )
    expect(
      memoryRefs((await to.repository.load('review-2')).document as WorkflowDocument),
    ).toContain('review-write')
    expect(await readFile(join(memoryFolder(to.dataDir, 'review-write'), 'SKILL.md'), 'utf8')).toBe(
      '# 本机',
    )
  })
})

describe('skill 冲突、坏包安全检查、旧格式迁移与资料目录', () => {
  async function packWithSkill(): Promise<Uint8Array> {
    const { from } = await sourceSide()
    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [2] }))
    const key = scan.items.find((item) => item.value === 'my-skill')?.key as string
    const exported = expectOk(
      await exportPack(from.deps, { name: 'review', versions: [2], pack: [key] }),
    )
    return download(from.dataDir, exported.token)
  }

  it('skill 冲突：相同跳过、不同支持冲突/换名/覆盖，外部目录不可覆盖', async () => {
    const zip = await packWithSkill()
    const to = await side('skill-conflict')
    const local = join(to.skillsRoot, 'my-skill')
    await mkdir(local, { recursive: true })
    await writeFile(join(local, 'SKILL.md'), '---\nname: my-skill\n---\n本机的')

    const t1 = await upload(to.dataDir, zip)
    expect(expectOk(await inspectPack(to.deps, { token: t1 })).skills[0]).toMatchObject({
      state: 'different',
      overwritable: true,
      rename: 'my-skill-2',
    })
    expect(
      expectError(
        await applyPack(to.deps, {
          token: t1,
          mode: 'new',
          name: 'r1',
          skills: { 'my-skill': 'install' },
        }),
      ).code,
    ).toBe('conflict')

    expectOk(
      await applyPack(to.deps, {
        token: t1,
        mode: 'new',
        name: 'r2',
        skills: { 'my-skill': 'rename' },
      }),
    )
    expect(await readFile(join(to.skillsRoot, 'my-skill-2', 'SKILL.md'), 'utf8')).toContain(
      'name: my-skill-2',
    )
    expect(JSON.stringify((await to.repository.load('r2')).document)).toContain('"my-skill-2"')

    const t2 = await upload(to.dataDir, zip)
    expectOk(
      await applyPack(to.deps, {
        token: t2,
        mode: 'new',
        name: 'r3',
        skills: { 'my-skill': 'overwrite' },
      }),
    )
    expect(await readFile(join(local, 'SKILL.md'), 'utf8')).toContain('正文')

    // 相同内容 -> skip；外部目录 -> 不可覆盖
    const tSame = await upload(to.dataDir, zip)
    await writeFile(join(local, 'run.sh'), 'echo hi')
    await writeFile(join(local, 'SKILL.md'), '---\nname: my-skill\ndescription: x\n---\n正文')
    expect(
      expectOk(await applyPack(to.deps, { token: tSame, mode: 'new', name: 'r-same' })).skills,
    ).toEqual([{ name: 'my-skill', as: 'my-skill', action: 'skip' }])

    const extDir = join(root, 'ext-skill', 'my-skill')
    await mkdir(extDir, { recursive: true })
    await writeFile(join(extDir, 'SKILL.md'), '别处的')
    const extSide = await side('ext-side', [{ name: 'my-skill', path: join(extDir, 'SKILL.md') }])
    const tExt = await upload(extSide.dataDir, zip)
    expect(expectOk(await inspectPack(extSide.deps, { token: tExt })).skills[0]).toMatchObject({
      overwritable: false,
    })
    expect(
      expectError(
        await applyPack(extSide.deps, {
          token: tExt,
          mode: 'new',
          name: 'r-ext',
          skills: { 'my-skill': 'overwrite' },
        }),
      ).code,
    ).toBe('invalid_args')
  })

  it('坏包与分片校验：zip-slip 穿越、新格式号、SHA 校验失败、非包文件与暂存越界', async () => {
    const manifest = {
      format: PACK_FORMAT,
      kind: PACK_KIND,
      plugin: '1',
      exportedAt: '',
      workflow: { name: 'w' },
      current: 1,
      versions: [{ n: 1, createdAt: 0, note: '', nodeCount: 0 }],
      assets: [],
      skills: [],
      external: [],
    }
    const version = JSON.stringify({
      format: 1,
      n: 1,
      createdAt: 0,
      note: '',
      document: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
    })

    expect(
      expectOk(
        openPack(
          zipSync({
            'manifest.json': strToU8(JSON.stringify(manifest)),
            'versions/1.json': strToU8(version),
          }),
        ),
      ).manifest.workflow.name,
    ).toBe('w')

    expect(
      expectError(
        openPack(
          zipSync({
            'w/manifest.json': strToU8(JSON.stringify(manifest)),
            'w/versions/1.json': strToU8(version),
            'w/../evil.txt': strToU8('x'),
          }),
        ),
      ).code,
    ).toBe('invalid_args')

    expect(
      expectError(
        openPack(
          zipSync({
            'w/manifest.json': strToU8(JSON.stringify({ ...manifest, format: PACK_FORMAT + 1 })),
          }),
        ),
      ).code,
    ).toBe('invalid_args')

    expect(
      expectError(
        openPack(
          zipSync({
            'w/manifest.json': strToU8(
              JSON.stringify({ ...manifest, assets: [{ path: 'a.md', bytes: 1, sha256: '00' }] }),
            ),
            'w/versions/1.json': strToU8(version),
            'w/assets/a.md': strToU8('x'),
          }),
        ),
      ).code,
    ).toBe('invalid_args')

    expect(expectError(openPack(strToU8('hello'))).code).toBe('invalid_args')
    expect(expectError(openPack(zipSync({ 'a.txt': strToU8('x') }))).code).toBe('invalid_args')

    const up = join(root, 'up')
    const first = expectOk(
      await appendChunk(up, undefined, 0, Buffer.from('ab').toString('base64')),
    )
    expect(
      expectError(await appendChunk(up, first.token, 5, Buffer.from('c').toString('base64'))).code,
    ).toBe('invalid_args')
    expect(expectError(await appendChunk(up, '../../x', 2, '')).code).toBe('invalid_args')
    expect(renameSkillDoc('---\nname: a\ndescription: d\n---\nbody', 'b')).toBe(
      '---\nname: b\ndescription: d\n---\nbody',
    )
    expect(renameSkillDoc('just text', 'b')).toBe('just text')
  })

  it('旧写法 {assets}/ 与旧包加载、编译、导入均升级为 {workflow}/，资料目录随工作流改名删除', async () => {
    const { from } = await sourceSide()
    for (const file of [
      workflowFile(from.dataDir, 'review'),
      versionFile(from.dataDir, 'review', 1),
      versionFile(from.dataDir, 'review', 2),
    ]) {
      const text = await readFile(file, 'utf8')
      await writeFile(file, text.replaceAll('{workflow}/', '{assets}/'))
    }
    const loaded = await from.repository.load('review')
    expect(JSON.stringify(loaded.document)).toContain('{workflow}/notes.md')
    expect(JSON.stringify(loaded.document)).not.toContain('{assets}')

    const scan = expectOk(await scanPack(from.deps, { name: 'review', versions: [1, 2] }))
    const pack = scan.items.filter((item) => item.state === 'pack').map((item) => item.key)
    const exp = expectOk(await exportPack(from.deps, { name: 'review', versions: [1, 2], pack }))
    const opened = expectOk(openPack(await download(from.dataDir, exp.token)))
    const legacyZip = zipSync(
      Object.fromEntries(
        [...opened.entries].map(([path, data]) => [
          path,
          path.startsWith('versions/')
            ? strToU8(new TextDecoder().decode(data).replaceAll('{workflow}/', '{assets}/'))
            : data,
        ]),
      ),
    )

    const to = await side('legacy-to', [{ name: 'web' }])
    const tok = await upload(to.dataDir, legacyZip)
    expectOk(await applyPack(to.deps, { token: tok, mode: 'new', name: 'review' }))
    expect(await readFile(versionFile(to.dataDir, 'review', 1), 'utf8')).toContain(
      '{workflow}/spec.md',
    )
    expect(await compileWorkflow(to.repository, to.dataDir, 'review')).toMatchObject({ ok: true })

    // 资料目录随改名/删除走
    expectOk(await to.repository.rename('review', 'renamed'))
    expect(await pathKind(assetsDir(to.dataDir, 'review'))).toBe('missing')
    expect(await readFile(join(assetsDir(to.dataDir, 'renamed'), 'notes.md'), 'utf8')).toBe('笔记')
    expectOk(await to.repository.remove('renamed'))
    expect(await pathKind(assetsDir(to.dataDir, 'renamed'))).toBe('missing')
  })
})
