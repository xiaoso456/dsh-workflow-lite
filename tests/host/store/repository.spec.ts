import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { hashOf, readFileText } from '../../../src/host/store/atomic.ts'
import {
  dispatchDir,
  dispatchRoot,
  legacyStructureDetected,
  pathKind,
  payloadDir,
  payloadFile,
  scanTemplateDir,
  scanWorkflowDir,
  templateFile,
  templateOccupant,
  templatesDir,
  tempName,
  workflowFile,
  workflowNamesOnDisk,
  workflowOccupant,
  workflowsDir,
} from '../../../src/host/store/paths.ts'
import type { Outcome } from '../../../src/host/store/repoResult.ts'
import {
  createRepository,
  type Repository,
  reportProblems,
} from '../../../src/host/store/repository.ts'
import { diffDocuments } from '../../../src/host/store/repoWorkflows.ts'
import { readDocument, writeDocument } from '../../../src/shared/model.ts'
import {
  NODE_TYPE,
  type NodeData,
  type Point,
  type ToolError,
  type Viewport,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../../src/shared/types.ts'
import { validateDocument } from '../../../src/shared/validate.ts'
import { bigGraph } from '../../perf/bigGraph.ts'

let root = ''
let repo: Repository

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-repo-'))
  repo = createRepository({ dataDir: root })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function n(id: string, data: NodeData = {}, position: Point = { x: 0, y: 0 }): WorkflowNode {
  return { id, type: NODE_TYPE, position, data }
}

function e(id: string, source: string, target: string, when?: string): WorkflowEdge {
  return {
    id,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(when === undefined ? {} : { data: { when } }),
  }
}

function d(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[] = [],
  viewport: Viewport = { x: 0, y: 0, zoom: 1 },
): WorkflowDocument {
  return { nodes, edges, viewport }
}

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok)
    throw new Error(`期望成功，却失败：${outcome.error.code} ${outcome.error.message}`)
  return outcome.result
}

function expectError<T>(outcome: Outcome<T>): ToolError['error'] {
  if (outcome.ok) throw new Error('期望失败，却成功了')
  return outcome.error
}

async function seedGraph(name: string, document: WorkflowDocument): Promise<void> {
  await mkdir(workflowsDir(root), { recursive: true })
  await writeFile(workflowFile(root, name), writeDocument(document))
}

async function readGraph(name: string): Promise<WorkflowDocument | null> {
  const text = await readFileText(workflowFile(root, name))
  return text === null ? null : readDocument(text).document
}

function dataOf(node: WorkflowNode | undefined): NodeData {
  return node !== undefined && node.type === 'wfNode' ? node.data : {}
}

describe('paths 约定与目录扫描', () => {
  it('路径拼接与 tempName 格式正确，缺失目录扫描为空', async () => {
    expect(relative(root, workflowFile(root, 'code-review'))).toBe(
      join('workflows', 'code-review.json'),
    )
    expect(relative(root, templateFile(root, 'reviewer'))).toBe(
      join('templates', 'nodes', 'reviewer.json'),
    )
    expect(relative(root, dispatchDir(root, 'code-review'))).toBe(join('.dispatch', 'code-review'))
    expect(relative(root, payloadDir(root, 'code-review', '3f9a1c2e'))).toBe(
      join('.dispatch', 'code-review', '3f9a1c2e'),
    )
    expect(relative(root, payloadFile(root, 'code-review', '3f9a1c2e', 'scan'))).toBe(
      join('.dispatch', 'code-review', '3f9a1c2e', 'scan.md'),
    )
    expect(relative(root, workflowsDir(root))).toBe('workflows')
    expect(relative(root, dispatchRoot(root))).toBe('.dispatch')

    const tmp = tempName(workflowFile(root, 'a'))
    expect(tmp.startsWith(join(workflowsDir(root), '.tmp-'))).toBe(true)
    expect(tmp).not.toBe(tempName(workflowFile(root, 'a')))

    expect(await scanWorkflowDir(join(root, 'nowhere'))).toEqual({
      names: [],
      ignored: [],
      directories: [],
    })
  })

  it('只认非隐藏 .json 文件并识别占位（file/dir/both）与旧目录结构', async () => {
    const dir = workflowsDir(root)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'code-review.json'), '{}')
    await writeFile(join(dir, 'Scan.JSON'), '{}')
    await writeFile(join(dir, '.hidden.json'), '{}')
    await writeFile(join(dir, 'notes.txt'), 'not json')
    await mkdir(join(dir, 'legacy-graph'))
    expect(await workflowNamesOnDisk(root)).toEqual(['Scan', 'code-review'])

    const scan = await scanWorkflowDir(root)
    expect(scan.ignored).toEqual(['.hidden.json', 'notes.txt'])
    expect(scan.directories).toEqual(['legacy-graph'])
    expect(await legacyStructureDetected(root)).toBe(true)

    await mkdir(join(templatesDir(root), 'reviewer'), { recursive: true })
    await writeFile(join(templatesDir(root), 'ok.json'), '{}')
    await writeFile(join(templatesDir(root), 'README.md'), '#')
    expect(await scanTemplateDir(root)).toMatchObject({
      names: ['ok'],
      ignored: ['README.md'],
    })
    expect(await templateOccupant(root, 'reviewer')).toBe('dir')

    await writeFile(join(dir, 'c.json'), '{}')
    await mkdir(join(dir, 'c'))
    expect(await workflowOccupant(root, 'code-review')).toBe('file')
    expect(await workflowOccupant(root, 'c')).toBe('both')
    expect(await workflowOccupant(root, 'nope')).toBeNull()
  })
})

describe('create / load', () => {
  it('create 建空白图（含默认 runState）与哈希，撞名/目录占位加序号，非法名 blocked', async () => {
    const created = expectOk(await repo.create('code-review'))
    expect(created.changed[0]).toMatchObject({ kind: 'workflow', op: 'add', id: 'code-review' })

    const loaded = await repo.load('code-review')
    expect(loaded).toMatchObject({ loadable: true, exists: true })
    expect(loaded.document).toEqual({
      workflowId: expect.any(String),
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      settings: { runState: true },
    })
    const text = await readFileText(workflowFile(root, 'code-review'))
    expect(loaded.hash).toBe(await hashOf(text ?? ''))

    expectOk(await repo.create('a'))
    expect(expectOk(await repo.create('a')).changed[0]?.id).toBe('a-2')
    await mkdir(join(workflowsDir(root), 'dup'), { recursive: true })
    expect(expectOk(await repo.create('dup')).changed[0]?.id).toBe('dup-2')

    expect(expectError(await repo.create('../escape')).code).toBe('blocked')
    expect(expectError(await repo.create('a/b')).code).toBe('blocked')
  })

  it('load 区分不存在、损坏 JSON、目录冲突、注入校验与 compile 级标红', async () => {
    expect(await repo.load('nope')).toMatchObject({
      exists: false,
      loadable: false,
      document: null,
    })

    await mkdir(workflowsDir(root), { recursive: true })
    await writeFile(workflowFile(root, 'broken'), '{ "nodes": [')
    const broken = await repo.load('broken')
    expect(broken).toMatchObject({ exists: true, loadable: false, text: '{ "nodes": [' })
    expect(broken.problems.some((p) => p.code === 'json_parse_failed' && p.level === 'save')).toBe(
      true,
    )

    await seedGraph('dup', d([]))
    await mkdir(join(workflowsDir(root), 'dup'), { recursive: true })
    expect((await repo.load('dup')).problems.some((p) => p.code === 'workflow_dir_collision')).toBe(
      true,
    )

    const wired = createRepository({
      dataDir: root,
      validate: (document, workflow) =>
        reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 200 })),
    })
    await seedGraph(
      'bad-graph',
      d([n('a', { prompt: 'A' }), n('a', { prompt: 'A2' })], [e('a->ghost', 'a', 'ghost')]),
    )
    const bad = await wired.load('bad-graph')
    expect(bad.loadable).toBe(false)
    expect(bad.problems.map((p) => p.code)).toEqual(
      expect.arrayContaining(['node_id_duplicate', 'edge_dangling']),
    )

    await seedGraph('no-prompt', d([n('a')]))
    const warnOnly = await wired.load('no-prompt')
    expect(warnOnly.loadable).toBe(true)
    expect(warnOnly.problems.some((p) => p.code === 'prompt_empty' && p.level === 'compile')).toBe(
      true,
    )
  })
})

describe('save', () => {
  it('基线一致写回、不同节点改动自动合并、不留 .tmp- 且缺失目标报 not_found', async () => {
    expect(expectError(await repo.save('ghost', d([]), { baseHash: null })).code).toBe('not_found')

    const base = d([n('a', { prompt: 'A' }), n('b', { prompt: 'B' })])
    await seedGraph('m', base)
    const loaded = await repo.load('m')
    await writeFile(
      workflowFile(root, 'm'),
      writeDocument(d([n('a', { prompt: 'A' }), n('b', { prompt: 'B2' })])),
    )

    const saved = expectOk(
      await repo.save('m', d([n('a', { prompt: 'A2' }), n('b', { prompt: 'B' })]), {
        baseHash: loaded.hash,
      }),
    )
    expect(saved.changed.map((entry) => entry.id)).toEqual(['a'])
    const merged = await readGraph('m')
    expect(dataOf(merged?.nodes.find((node) => node.id === 'a')).prompt).toBe('A2')
    expect(dataOf(merged?.nodes.find((node) => node.id === 'b')).prompt).toBe('B2')
    expect((await readdir(workflowsDir(root))).filter((name) => name.startsWith('.tmp-'))).toEqual(
      [],
    )
  })

  it('同节点冲突拒写（force=true 可覆盖）；阻塞问题与合并出悬空边不写出', async () => {
    await seedGraph('c', d([n('a', { prompt: 'A' }), n('b', { prompt: 'B' })]))
    const loaded = await repo.load('c')
    await writeFile(
      workflowFile(root, 'c'),
      writeDocument(d([n('a', { prompt: 'theirs' }), n('b', { prompt: 'B' })])),
    )

    const conflict = expectError(
      await repo.save('c', d([n('a', { prompt: 'mine' }), n('b', { prompt: 'B' })]), {
        baseHash: loaded.hash,
      }),
    )
    expect(conflict.code).toBe('conflict')
    expect(conflict.detail?.ids).toEqual(['a'])

    expectOk(
      await repo.save('c', d([n('a', { prompt: 'mine' }), n('b', { prompt: 'B' })]), {
        baseHash: loaded.hash,
        force: true,
      }),
    )
    expect(dataOf((await readGraph('c'))?.nodes[0]).prompt).toBe('mine')

    // 合并出悬空边 -> blocked
    const l2 = await repo.load('c')
    await writeFile(
      workflowFile(root, 'c'),
      writeDocument(
        d([n('a', { prompt: 'mine' }), n('b', { prompt: 'B' })], [e('a->b', 'a', 'b')]),
      ),
    )
    expect(
      expectError(await repo.save('c', d([n('b', { prompt: 'B' })]), { baseHash: l2.hash })).code,
    ).toBe('blocked')
  })

  it('并发保存串行排队：两边改动均保留', async () => {
    await seedGraph('p', d([n('a', { prompt: 'A' }), n('b', { prompt: 'B' })]))
    const loaded = await repo.load('p')
    await Promise.all([
      repo.save('p', d([n('a', { prompt: 'A2' }), n('b', { prompt: 'B' })]), {
        baseHash: loaded.hash,
      }),
      repo.save('p', d([n('a', { prompt: 'A' }), n('b', { prompt: 'B2' })]), {
        baseHash: loaded.hash,
      }),
    ])
    const final = await readGraph('p')
    expect(dataOf(final?.nodes.find((node) => node.id === 'a')).prompt).toBe('A2')
    expect(dataOf(final?.nodes.find((node) => node.id === 'b')).prompt).toBe('B2')
  })
})

describe('rename / remove 与节点边模板操作', () => {
  it('改名（含只改大小写）与删除同步清理 .dispatch，撞名/缺失拒操作', async () => {
    expectOk(await repo.create('Case'))
    await mkdir(dispatchDir(root, 'Case'), { recursive: true })
    await writeFile(join(dispatchDir(root, 'Case'), 'scan.md'), 'x')

    expectOk(await repo.rename('Case', 'case'))
    expect(await workflowNamesOnDisk(root)).toEqual(['case'])
    expect(await pathKind(dispatchDir(root, 'Case'))).toBe('missing')

    expectOk(await repo.create('taken'))
    expect(expectError(await repo.rename('case', 'taken')).code).toBe('invalid_args')
    expect(expectError(await repo.rename('nope', 'x')).code).toBe('not_found')

    expectOk(await repo.remove('case'))
    expect(expectError(await repo.remove('case')).code).toBe('not_found')
  })

  it('writeNode（含 fromTemplate 与多 outputs）、writeResource、setLabel 与 deleteNode', async () => {
    expectOk(await repo.create('w'))
    await mkdir(templatesDir(root), { recursive: true })
    await writeFile(
      templateFile(root, 'reviewer'),
      `${JSON.stringify({ label: '审查', prompt: 'R', output: 'r.md' })}\n`,
    )

    const fromTpl = expectOk(await repo.writeNode('w', { id: 'rev', fromTemplate: 'reviewer' }))
    expect(fromTpl.warnings.some((w) => w.code === 'position_filled')).toBe(true)
    expect(
      expectOk(
        await repo.writeNode('w', {
          id: 'scan',
          content: 'P',
          outputs: [{ path: 'x.md', rule: 'r' }],
        }),
      ).changed[0],
    ).toMatchObject({
      kind: 'node',
      op: 'add',
      id: 'scan',
    })
    expectOk(await repo.writeNode('w', { id: 'b', content: 'Q', output: 'x.md' }))
    expect((await readGraph('w'))?.edges.find((edge) => edge.id === 'b->res-x')?.data).toEqual({
      update: true,
    })
    expectOk(await repo.writeNode('w', { id: 'scan', noOutput: true }))
    expect((await readGraph('w'))?.nodes.map((node) => node.id)).toContain('res-x')

    expectOk(
      await repo.writeResource('w', {
        label: '笔记',
        items: [{ kind: 'file', value: 'notes.md', note: '要点' }],
      }),
    )
    expectOk(await repo.setLabel('w', 'res-笔记', '资料'))
    expectOk(await repo.setLabel('w', 'scan', ''))
    expect(dataOf((await readGraph('w'))?.nodes.find((x) => x.id === 'scan')).label).toBeUndefined()

    const deleted = expectOk(await repo.deleteNode('w', 'rev'))
    expect(deleted.changed).toEqual([
      { kind: 'node', op: 'delete', id: 'rev', detail: { edges: ['rev->res-r'] } },
    ])

    expect(expectError(await repo.writeNode('w', { id: 'a/b', content: 'P' })).code).toBe('blocked')
    expect(expectError(await repo.writeNode('w', { id: 'a', fromTemplate: 'nope' })).code).toBe(
      'not_found',
    )
    expect(expectError(await repo.setLabel('w', 'scan', 'a|b')).code).toBe('blocked')
  })

  it('connect / disconnect 支持条件边与多边消歧，diffDocuments 覆盖增改删', async () => {
    expectOk(await repo.create('w'))
    expectOk(await repo.writeNode('w', { id: 'a', content: 'A' }))
    expectOk(await repo.writeNode('w', { id: 'b', content: 'B' }))

    expect(expectOk(await repo.connect('w', 'a', 'b')).changed).toEqual([
      { kind: 'edge', op: 'add', id: 'a->b' },
    ])
    expect(expectOk(await repo.connect('w', 'a', 'b')).changed).toEqual([])
    expectOk(await repo.connect('w', 'a', 'b', 'pass'))
    expect(expectError(await repo.disconnect('w', 'a', 'b')).code).toBe('invalid_args')
    expect(expectOk(await repo.disconnect('w', 'a', 'b', 'pass')).changed).toEqual([
      { kind: 'edge', op: 'delete', id: 'a->b#pass' },
    ])
    expect(expectError(await repo.connect('w', 'a', 'b', '')).code).toBe('blocked')

    expect(
      diffDocuments(
        d([n('keep', { prompt: 'K' }), n('drop')], [e('a->b', 'a', 'b')]),
        d([n('keep', { prompt: 'K2' }), n('fresh')], [e('c->d', 'c', 'd')]),
      ),
    ).toEqual([
      { kind: 'node', op: 'update', id: 'keep' },
      { kind: 'node', op: 'add', id: 'fresh' },
      { kind: 'node', op: 'delete', id: 'drop' },
      { kind: 'edge', op: 'add', id: 'c->d' },
      { kind: 'edge', op: 'delete', id: 'a->b' },
    ])
  })

  it('节点模板增删改、改名与草稿读写完整往返，撞名/非法名拒绝', async () => {
    expectOk(
      await repo.createNodeTemplate('my-check', {
        label: '检查',
        description: '说明',
        prompt: 'P',
        output: [{ path: 'a.md', rule: '列出' }],
      }),
    )
    expect(expectError(await repo.createNodeTemplate('my-check', { prompt: 'Q' })).code).toBe(
      'conflict',
    )
    expect(expectError(await repo.createNodeTemplate('../escape', { prompt: 'P' })).code).toBe(
      'blocked',
    )

    expectOk(await repo.createNodeTemplate('draft', { prompt: '' }))
    expect(expectError(await repo.readTemplate('draft')).code).toBe('blocked')
    expect(expectOk(await repo.readNodeTemplateDraft('draft'))).toEqual({ prompt: '' })

    expectOk(await repo.saveNodeTemplate('draft', { prompt: '新', output: false }))
    expectOk(await repo.saveNodeTemplate('Draft', { prompt: '新', output: false }, 'draft'))
    expectOk(await repo.deleteNodeTemplate('Draft'))
    expect(expectError(await repo.deleteNodeTemplate('Draft')).code).toBe('not_found')
  })
})

describe('list、mtime 缓存与错误降级', () => {
  it('列出图与模板元信息（triggers 计数、runState、坏图标记、杂项告警）', async () => {
    expect(await repo.list()).toEqual({ workflows: [], templates: { nodes: [] }, warnings: [] })

    const trigger = (id: string): WorkflowNode => ({
      id,
      type: 'wfTrigger',
      position: { x: 0, y: 0 },
      data: { source: { kind: 'http' } },
    })
    await seedGraph('hooks', {
      ...d([n('s1', { prompt: 'P' }), trigger('t1'), trigger('t2')]),
      settings: { runState: true },
    })
    await writeFile(workflowFile(root, 'broken'), '{ oops')
    await writeFile(join(workflowsDir(root), 'notes.txt'), 'hi')
    await mkdir(join(root, 'nodes'), { recursive: true })
    await mkdir(templatesDir(root), { recursive: true })
    await writeFile(templateFile(root, 'bad'), '{}\n')

    const listed = await repo.list()
    expect(listed.workflows.find((e) => e.name === 'hooks')).toMatchObject({
      triggers: 2,
      runState: true,
    })
    expect(listed.workflows.find((e) => e.name === 'broken')?.invalid).toBe(true)
    expect(listed.templates.nodes[0]?.invalid).toBe(true)
    expect(listed.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['legacy_structure', 'stray_entry']),
    )
  })

  it('文件未变时复用列表校验缓存；保存、外部同长度改写与删除立即失效', async () => {
    let checked = 0
    const counted = createRepository({
      dataDir: root,
      validate: (document, workflow) => {
        checked += 1
        return reportProblems(validateDocument(document, { workflowName: workflow, maxNodes: 400 }))
      },
    })
    await seedGraph('a', d([n('s1', { prompt: 'P' })]))
    await seedGraph('b', d([n('s1', { prompt: 'P' })]))
    const first = await counted.list()
    expect(checked).toBe(2)
    expect(await counted.list()).toEqual(first)
    expect(checked).toBe(2)

    const loaded = await counted.load('a')
    expectOk(
      await counted.save('a', d([n('s1', { prompt: 'P' }), n('s2', { prompt: 'Q' })]), {
        baseHash: loaded.hash,
      }),
    )
    const text = writeDocument(d([n('s1', { prompt: 'P' })]))
    await writeFile(workflowFile(root, 'b'), text.replace('{', '!'))
    const listed = await counted.list()
    expect(listed.workflows.find((entry) => entry.name === 'a')?.nodeCount).toBe(2)
    expect(listed.workflows.find((entry) => entry.name === 'b')?.invalid).toBe(true)

    await writeFile(workflowFile(root, 'b'), text)
    expect(
      (await counted.list()).workflows.find((entry) => entry.name === 'b')?.invalid,
    ).toBeUndefined()
    await rm(workflowFile(root, 'a'))
    expect((await counted.list()).workflows.map((entry) => entry.name)).toEqual(['b'])
  })

  it('列表 save 级问题纯函数不依赖 maxNodes 或 hasMemory；dataDir 不可写不崩溃', async () => {
    const doc = bigGraph(2) as WorkflowDocument
    const saveLevel = (maxNodes: number, hasMemory: boolean) =>
      reportProblems(
        validateDocument(doc, { workflowName: 'x', maxNodes, hasMemory: () => hasMemory }),
      ).filter((problem) => problem.level === 'save')
    expect(saveLevel(1, false)).toEqual(saveLevel(10_000, true))

    const blocker = join(root, 'blocker')
    await writeFile(blocker, 'x')
    const broken = createRepository({ dataDir: join(blocker, 'sub') })
    expect(expectError(await broken.create('a')).code).toBe('invalid_args')
    expect((await broken.list()).workflows).toEqual([])
  })
})
