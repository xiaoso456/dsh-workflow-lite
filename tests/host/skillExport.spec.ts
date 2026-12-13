import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { SkillViewer } from '../../src/host/hostFs.ts'
import { type PackDeps, scanPack } from '../../src/host/pack/exporter.ts'
import { skillDir, skillFile, skillImage, splitHead } from '../../src/host/pack/skillBrowse.ts'
import { exportSkill, previewSkill } from '../../src/host/pack/skillExporter.ts'
import { discard, readChunk } from '../../src/host/pack/staging.ts'
import { createMemory } from '../../src/host/store/memories.ts'
import {
  assetsDir,
  memoriesDir,
  memoryFolder,
  versionFile,
  workflowFile,
} from '../../src/host/store/paths.ts'
import type { Outcome } from '../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../src/host/store/repository.ts'
import { DSH_ONLY_TERMS } from '../../src/shared/dialect.ts'
import { addGlobalMemory, addStepMemory } from '../../src/shared/presets.ts'
import {
  INPUT_TYPE,
  NODE_TYPE,
  RESOURCE_TYPE,
  type ResourceItem,
  type WorkflowDocument,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import { need } from '../support/need.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-skill-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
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

const edge = (source: string, target: string) => ({
  id: `${source}->${target}`,
  source,
  target,
  sourceHandle: null,
  targetHandle: null,
})

function graph(items: ResourceItem[], extra: Partial<WorkflowDocument> = {}): WorkflowDocument {
  return {
    nodes: [
      {
        id: 'write',
        type: NODE_TYPE,
        position: { x: 0, y: 0 },
        data: { label: '写报告', prompt: '读资料，写报告' },
      },
      { id: 'spec', type: RESOURCE_TYPE, position: { x: 0, y: 100 }, data: { items } },
      {
        id: 'out',
        type: RESOURCE_TYPE,
        position: { x: 0, y: 200 },
        data: { items: [{ kind: 'file', value: 'report.md' }] },
      },
      {
        id: 'topic',
        type: INPUT_TYPE,
        position: { x: 200, y: 0 },
        data: { question: '写什么主题？', required: true },
      },
    ],
    edges: [edge('spec', 'write'), edge('write', 'out'), edge('topic', 'write')],
    viewport: { x: 0, y: 0, zoom: 1 },
    ...extra,
  }
}

interface Fixture {
  deps: PackDeps
  repository: Repository
  skillsRoot: string
  ext: string
}

async function fixture(
  document?: (items: ResourceItem[]) => WorkflowDocument,
  sub = '',
): Promise<Fixture> {
  const base = sub ? join(root, sub) : root
  const dataDir = join(base, 'data')
  const skillsRoot = join(base, 'home', '.agents', 'skills')
  const ext = join(base, 'ext')
  await mkdir(ext, { recursive: true })
  await writeFile(join(ext, 'spec.md'), '# 需求')
  await writeFile(join(ext, 'style.md'), '# 风格')
  const skillDirPath = join(base, 'src-skills', 'my-skill')
  await mkdir(skillDirPath, { recursive: true })
  await writeFile(join(skillDirPath, 'SKILL.md'), '---\nname: my-skill\ndescription: x\n---\n正文')
  await mkdir(dataDir, { recursive: true })
  const repository = createRepository({ dataDir })
  await mkdir(assetsDir(dataDir, 'review'), { recursive: true })
  await writeFile(join(assetsDir(dataDir, 'review'), 'notes.md'), '笔记')
  await mkdir(join(assetsDir(dataDir, 'review'), 'triggers', 'tick', 'secrets'), {
    recursive: true,
  })
  await writeFile(join(assetsDir(dataDir, 'review'), 'triggers', 'watch.mjs'), 'export {}')
  await writeFile(join(assetsDir(dataDir, 'review'), 'triggers', 'tick', 'secrets', 'k'), 'k')
  const items: ResourceItem[] = [
    { kind: 'file', value: slash(join(ext, 'spec.md')) },
    { kind: 'file', value: slash(join(ext, 'style.md')) },
    { kind: 'file', value: 'README.md' },
    { kind: 'skill', value: 'my-skill' },
    { kind: 'skill', value: 'web' },
    { kind: 'file', value: '{workflow}/notes.md' },
  ]
  expectOk(await repository.create('review'))
  expectOk(await repository.save('review', (document ?? graph)(items), { baseHash: null }))
  expectOk(await repository.saveVersion('review', 'v1'))
  return {
    repository,
    skillsRoot,
    ext,
    deps: {
      dataDir,
      repository,
      skills: viewer([{ name: 'my-skill', path: join(skillDirPath, 'SKILL.md') }, { name: 'web' }]),
      skillsRoot,
      plugin: '9.9.9',
      validate: (doc, workflow) => {
        const report = validateDocument(doc, { workflowName: workflow, maxNodes: 200 })
        return [...report.save, ...report.compile, ...report.warning, ...report.hint]
      },
    },
  }
}

async function picks(deps: PackDeps): Promise<string[]> {
  const scan = expectOk(await scanPack(deps, { name: 'review', versions: [1] }))
  return scan.items
    .filter((item) => item.value.endsWith('spec.md') || item.value === 'my-skill')
    .map((item) => item.key)
}

async function download(dataDir: string, token: string): Promise<Map<string, string>> {
  const parts: Buffer[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const chunk: { data: string; next: number | null } = expectOk(
      await readChunk(dataDir, token, offset),
    )
    parts.push(Buffer.from(chunk.data, 'base64'))
    offset = chunk.next
  }
  const entries = unzipSync(new Uint8Array(Buffer.concat(parts)))
  return new Map(Object.entries(entries).map(([path, data]) => [path, strFromU8(data)]))
}

const meta = { name: 'review-report', description: '读资料写报告', whenToUse: '要写报告时' }

describe('导出成 skill', () => {
  it('预览使用通用口径（不含 DSH 术语）并列出绝对路径、Skill 与输入提问', async () => {
    const ledger = slash(join(root, 'repo', 'docs', 'LEDGER.md'))
    const { deps } = await fixture((items) => {
      const document = graph(items)
      return {
        ...document,
        nodes: document.nodes.map((node) =>
          node.id === 'out'
            ? {
                ...node,
                data: {
                  items: [
                    { kind: 'file', value: 'report.md' },
                    { kind: 'file', value: ledger },
                  ],
                },
              }
            : node,
        ),
      } as WorkflowDocument
    })
    const preview = expectOk(
      await previewSkill(deps, { name: 'review', version: 1, pack: await picks(deps) }),
    )
    expect(preview.problems).toEqual([])
    expect(preview.steps).toEqual(['写报告'])
    expect(preview.needs).toEqual(['web'])
    expect(preview.absolute).toContain(ledger)
    expect(preview.absolute).toContain(slash(join(root, 'ext', 'style.md')))
    expect(preview.absolute).not.toContain('report.md')
    expect(preview.body).toContain('`{skill}/steps/write.md`')
    expect(preview.body).toContain('`{skill}/assets/spec.md`')
    expect(preview.body).toContain('`{skill}/assets/notes.md`')
    expect(preview.body).toContain('.workflow-lite/runs/{instance}/out/report.md')
    expect(preview.body).toContain('写什么主题？')
    for (const term of DSH_ONLY_TERMS) expect(preview.body).not.toContain(term)
  })

  it('zip 结构与旧写法 {assets} 升级：包含 SKILL/steps/assets/skills，不含 triggers', async () => {
    const { deps } = await fixture()
    for (const file of [
      workflowFile(deps.dataDir, 'review'),
      versionFile(deps.dataDir, 'review', 1),
    ]) {
      const text = await readFile(file, 'utf8')
      await writeFile(file, text.replaceAll('{workflow}/', '{assets}/'))
    }
    const req = { name: 'review', version: 1, pack: await picks(deps) }
    const preview = expectOk(await previewSkill(deps, req))
    expect(preview.body).toContain('`{skill}/assets/notes.md`')
    expect(preview.body).not.toContain('{assets}')

    const out = expectOk(await exportSkill(deps, { ...req, meta, target: 'zip' }))
    expect(out.fileName).toBe('review-report.zip')
    const files = await download(deps.dataDir, out.token as string)
    expect([...files.keys()].sort()).toEqual([
      'review-report/SKILL.md',
      'review-report/assets/notes.md',
      'review-report/assets/spec.md',
      'review-report/skills/my-skill/SKILL.md',
      'review-report/steps/write.md',
    ])
    expect(files.get('review-report/SKILL.md')).toContain('whenToUse: "要写报告时"')
    for (const [path, text] of files) {
      if (path.endsWith('.md') && !path.includes('/assets/'))
        expect(text, path).not.toContain('{assets}')
    }
  })

  it('装到本机覆盖控制，以及名字与空提示词校验拦截', async () => {
    const { deps, skillsRoot } = await fixture()
    const request = {
      name: 'review',
      version: 1,
      pack: await picks(deps),
      meta,
      target: 'install' as const,
    }
    expectOk(await exportSkill(deps, request))
    expect(await readFile(join(skillsRoot, 'review-report', 'assets', 'spec.md'), 'utf8')).toBe(
      '# 需求',
    )
    expect((await exportSkill(deps, request)).ok).toBe(false)
    await writeFile(join(skillsRoot, 'review-report', 'stale.md'), '旧的')
    expectOk(await exportSkill(deps, { ...request, replace: true }))
    await expect(readFile(join(skillsRoot, 'review-report', 'stale.md'))).rejects.toThrow()

    const badName = await exportSkill(deps, {
      ...request,
      meta: { ...meta, name: 'Review_Report' },
      target: 'zip',
    })
    expect(badName.ok === false && badName.error.code).toBe('invalid_args')

    const empty = await fixture((items) => {
      const d = graph(items)
      if (d.nodes[0]) d.nodes[0].data = { ...d.nodes[0].data, prompt: '' } as never
      return d
    }, 'empty')
    const emptyPreview = expectOk(
      await previewSkill(empty.deps, { name: 'review', version: 1, pack: [] }),
    )
    expect(emptyPreview.body).toBe('')
    expect(emptyPreview.problems.map((p) => p.code)).toContain('prompt_empty')
  })

  it('暂存区浏览、YAML splitHead、路径穿越防护与清理', async () => {
    const { deps } = await fixture()
    const preview = expectOk(
      await previewSkill(deps, { name: 'review', version: 1, pack: await picks(deps) }),
    )
    const token = preview.browse as string

    expect(
      expectOk(await skillDir(deps.dataDir, { token, meta })).entries.map(
        (e) => `${e.name}${e.dir ? '/' : ''}`,
      ),
    ).toEqual(['assets/', 'skills/', 'steps/', 'SKILL.md'])
    const doc = expectOk(await skillFile(deps.dataDir, { token, sub: 'SKILL.md', meta }))
    expect(doc.head).toEqual({
      name: 'review-report',
      description: '读资料写报告',
      whenToUse: '要写报告时',
    })
    expect(
      expectOk(await skillFile(deps.dataDir, { token, sub: 'skills/my-skill/SKILL.md' })).head,
    ).toEqual({
      name: 'my-skill',
      description: 'x',
    })
    expect(
      expectOk(await skillFile(deps.dataDir, { token, sub: 'steps/write.md' })).head,
    ).toBeUndefined()

    expect((await skillFile(deps.dataDir, { token, sub: '../body.md' })).ok).toBe(false)
    expect(
      (await skillImage(deps.dataDir, { token, sub: 'steps/write.md', src: '../../x.png' })).ok,
    ).toBe(false)
    await discard(deps.dataDir, token)
    expect((await skillDir(deps.dataDir, { token })).ok).toBe(false)

    expect(splitHead('---\nname: a\n---\n\n# 正文\n')).toEqual({
      head: { name: 'a' },
      content: '# 正文\n',
    })
    expect(splitHead('---\n- a\n---\n正文')).toBeNull()
  })

  it('记忆导出成 skill：打包到 memory/<id>/、删记忆后无残留，缺库记忆不报绝对路径', async () => {
    const { deps, repository } = await fixture(() => ({
      nodes: [
        { id: 'write', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: '写报告' } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }))
    const mem = { dataDir: deps.dataDir, repository }
    expectOk(await createMemory(mem, { type: 'step', id: 'review-write', name: '做法' }))
    expectOk(await createMemory(mem, { type: 'workflow', id: 'review', description: '约定' }))
    await mkdir(join(memoryFolder(deps.dataDir, 'review-write'), 'scripts'), { recursive: true })
    await writeFile(join(memoryFolder(deps.dataDir, 'review-write'), 'SKILL.md'), '# 写报告')
    await writeFile(join(memoryFolder(deps.dataDir, 'review-write'), 'scripts', 'fmt.sh'), 'echo')
    await writeFile(join(memoryFolder(deps.dataDir, 'review'), 'SKILL.md'), '# 约定')

    const baseDoc = (await repository.load('review')).document as WorkflowDocument
    const added = need(
      addStepMemory(baseDoc, 'write', { memory: 'review-write', type: 'step' }, { x: 0, y: 100 }),
    )
    const withMem = addGlobalMemory(
      added.document,
      { memory: 'review', type: 'workflow' },
      { x: 0, y: 0 },
    ).document
    expectOk(await repository.save('review', withMem, { baseHash: null }))
    expectOk(await repository.saveVersion('review', 'v2'))

    const scan = expectOk(await scanPack(deps, { name: 'review', versions: [2] }))
    const pack = scan.items.filter((i) => i.memory?.id === 'review-write').map((i) => i.key)
    const out = expectOk(
      await exportSkill(deps, {
        name: 'review',
        version: 2,
        pack,
        meta: { name: 'review-skill', description: '写报告' },
        target: 'zip',
      }),
    )
    const files = await download(deps.dataDir, out.token as string)
    expect([...files.keys()].filter((p) => p.includes('/memory/')).sort()).toEqual([
      'review-skill/memory/review-write/SKILL.md',
      'review-skill/memory/review-write/scripts/fmt.sh',
    ])
    const allText = [...files.values()].join('\n')
    expect(allText).toContain('`{skill}/memory/review-write`')
    expect(allText).toContain('`{skill}/memory/review`')
    expect(allText).not.toContain(slash(memoriesDir(deps.dataDir)))

    await rm(join(memoriesDir(deps.dataDir), 'review.json'))
    const missingPreview = expectOk(
      await previewSkill(deps, { name: 'review', version: 2, pack: [] }),
    )
    expect(missingPreview.absolute).toEqual([])
    expect(missingPreview.body).toContain('`{skill}/memory/review`')

    expectOk(await repository.deleteNode('review', 'mem-write'))
    expectOk(await repository.deleteNode('review', 'mem-global'))
    const clearedDoc = (await repository.load('review')).document as WorkflowDocument
    expectOk(
      await repository.save(
        'review',
        {
          ...clearedDoc,
          nodes: clearedDoc.nodes.map((n) =>
            n.id === 'write' && n.type === NODE_TYPE
              ? { ...n, data: { ...n.data, prompt: '只写结论' } }
              : n,
          ),
        },
        { baseHash: null },
      ),
    )
    expectOk(await repository.saveVersion('review', 'v3'))
    expect(
      expectOk(await previewSkill(deps, { name: 'review', version: 3, pack: [] })).writtenAssets,
    ).toEqual([])
  })
})
