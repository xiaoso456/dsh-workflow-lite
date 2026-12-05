/**
 * `src/shared/resources.ts`：线的种类、「谁写谁读」、共享资源、产出同步、交接解释与资源校验。
 */

import { describe, expect, it } from 'vitest'
import { makeEdgeId, resourceIdFor } from '../../src/shared/model.ts'
import {
  edgeKind,
  flowEdges,
  isShared,
  nodeIndex,
  outputsOf,
  resolveHandoff,
  resourceByPath,
  resourceGraph,
  resourceTitle,
  roleOf,
  setStepOutputs,
  sharedResources,
  stepResources,
} from '../../src/shared/resources.ts'
import type {
  EdgeData,
  ResourceItem,
  ResourceNode,
  StepNode,
  WorkflowDocument,
  WorkflowEdge,
} from '../../src/shared/types.ts'
import { itemProblem, resourceProblem, validateDocument } from '../../src/shared/validate.ts'

function step(id: string): StepNode {
  return { id, type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: id } }
}

function resource(id: string, items: ResourceItem[], label?: string): ResourceNode {
  return {
    id,
    type: 'wfResource',
    position: { x: 0, y: 0 },
    data: label === undefined ? { items } : { label, items },
  }
}

function file(id: string, path: string, note?: string): ResourceNode {
  return resource(id, [
    note === undefined ? { kind: 'file', value: path } : { kind: 'file', value: path, note },
  ])
}

function edge(source: string, target: string, data?: EdgeData): WorkflowEdge {
  return {
    id: makeEdgeId(source, target, data?.when),
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(data === undefined ? {} : { data }),
  }
}

function doc(nodes: (StepNode | ResourceNode)[], edges: WorkflowEdge[]): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

const sample = doc(
  [step('review'), step('fix'), step('report'), file('f', 'issues.md', '问题清单')],
  [
    edge('review', 'fix', { when: 'fail' }),
    edge('review', 'f'),
    edge('fix', 'f', { update: true }),
    edge('f', 'fix'),
    edge('f', 'report'),
  ],
)

describe('线的种类与读写图谱', () => {
  it('edgeKind 区分 flow/write/read/invalid/dangling，flowEdges 只留流程线', () => {
    const nodes = nodeIndex(doc([step('a'), file('f', 'f.md'), file('g', 'g.md')], []))
    expect(edgeKind(nodes, edge('a', 'a'))).toBe('flow')
    expect(edgeKind(nodes, edge('a', 'f'))).toBe('write')
    expect(edgeKind(nodes, edge('f', 'a'))).toBe('read')
    expect(edgeKind(nodes, edge('f', 'g'))).toBe('invalid')
    expect(edgeKind(nodes, edge('a', 'ghost'))).toBe('dangling')
    expect(flowEdges(sample).map((e) => e.id)).toEqual(['review->fix#fail'])
  })

  it('resourceGraph / roleOf / stepResources / outputsOf（既写又读只计写）', () => {
    const info = resourceGraph(sample).get('f')
    expect(info?.writers).toEqual([
      { id: 'review', update: false },
      { id: 'fix', update: true },
    ])
    expect(info?.readers).toEqual(['report'])
    expect(roleOf(info, 'review')).toBe('producer')
    expect(roleOf(info, 'fix')).toBe('updater')
    expect(roleOf(info, 'report')).toBe('reader')
    expect(roleOf(info, 'nobody')).toBeNull()

    const linked = stepResources(sample, 'fix')
    expect(linked.writes.map((i) => [i.resource.id, i.update])).toEqual([['f', true]])
    expect(linked.reads.map((i) => i.resource.id)).toEqual(['f'])
    expect(outputsOf(sample, 'review')).toEqual([{ path: 'issues.md', rule: '问题清单' }])
  })

  it('无连线资源属于共享资源（sharedResources / isShared）', () => {
    const document = doc(
      [step('a'), resource('rules', [{ kind: 'text', value: '用中文回答' }]), file('f', 'x.md')],
      [edge('a', 'f')],
    )
    expect(sharedResources(document).map((n) => n.id)).toEqual(['rules'])
    expect(isShared(resourceGraph(document).get('f') ?? ({} as never))).toBe(false)
  })
})

describe('称呼、起名与校验', () => {
  it('resourceTitle 与 resourceIdFor：默认命名与冲突序号', () => {
    expect(resourceTitle(resource('r', [], '需求'))).toBe('需求')
    expect(resourceTitle(file('r', 'docs/spec/api.md'))).toBe('api.md')
    expect(resourceTitle(resource('r', [{ kind: 'url', value: 'https://example.com/a?b' }]))).toBe(
      'example.com',
    )
    expect(resourceTitle(resource('r', []))).toBe('r')

    const idOf = (item: ResourceItem, taken: string[] = []): string =>
      resourceIdFor({ items: [item] }, (id) => taken.includes(id))
    expect(idOf({ kind: 'file', value: 'D:/proj/docs/spec.md' })).toBe('res-spec')
    expect(idOf({ kind: 'file', value: '.env' })).toBe('res-env')
    expect(idOf({ kind: 'folder', value: 'src/lib.v2/' })).toBe('res-lib.v2')
    expect(idOf({ kind: 'url', value: 'https://example.com/a' })).toBe('res-example.com')
    expect(idOf({ kind: 'skill', value: 'pdf' })).toBe('res-pdf')
    expect(idOf({ kind: 'text', value: '用中文回答' })).toBe('res-custom')
    expect(idOf({ kind: 'file', value: 'x.txt' }, ['res-x'])).toBe('res-x-2')
    expect(resourceIdFor({ label: '需求 资料', items: [] }, () => false)).toBe('res-需求-资料')
  })

  it('校验：空资源/空项/不可写为编译级，skill/换行/超长为保存级，多写/先后/疑似文件夹为警告提示', () => {
    const compileBad = validateDocument(
      doc(
        [
          step('a'),
          resource('empty', []),
          resource('blank', [{ kind: 'url', value: ' ' }]),
          resource('links', [{ kind: 'url', value: 'https://x.dev' }]),
        ],
        [edge('a', 'links'), edge('empty', 'a'), edge('blank', 'a')],
      ),
      { workflowName: 'g', maxNodes: 50 },
    )
    expect(compileBad.compile.map((p) => [p.code, p.node])).toEqual([
      ['resource_empty', 'empty'],
      ['resource_item_empty', 'blank'],
      ['resource_unwritable', 'links'],
    ])

    const saveBad = validateDocument(
      doc(
        [
          step('a'),
          resource('s', [{ kind: 'skill', value: 'Bad Name' }]),
          resource('p', [{ kind: 'file', value: 'a\nb' }]),
        ],
        [],
      ),
      { workflowName: 'g', maxNodes: 50 },
    )
    expect(saveBad.save.map((p) => [p.code, p.node])).toEqual([
      ['resource_invalid', 's'],
      ['resource_invalid', 'p'],
    ])

    const orderAndFolder = validateDocument(
      doc(
        [
          step('a'),
          step('b'),
          step('c'),
          file('f', 'x.md'),
          resource('r', [
            { kind: 'file', value: 'e2e/tests/' },
            { kind: 'folder', value: 'e2e/support/' },
            { kind: 'file', value: 'notes.md' },
          ]),
        ],
        [edge('a', 'f'), edge('b', 'f'), edge('f', 'c'), edge('r', 'a')],
      ),
      { workflowName: 'g', maxNodes: 50 },
    )
    expect(orderAndFolder.warning.map((p) => p.code)).toContain('resource_overwritten')
    expect(orderAndFolder.warning.filter((p) => p.code === 'file_looks_folder')).toHaveLength(1)
    expect(orderAndFolder.hint.map((p) => p.code)).toContain('resource_order')

    expect(itemProblem({ kind: 'file', value: 'docs/a.md', note: '看第 3 节' })).toBeNull()
    expect(itemProblem({ kind: 'text', value: '第一行\n第二行' })).toBeNull()
    expect(itemProblem({ kind: 'file', value: '~/a.md' })).not.toBeNull()
    expect(itemProblem({ kind: 'skill', value: 'PDF Tool' })).not.toBeNull()
    expect(itemProblem({ kind: 'url', value: 'https://a\nb' })).not.toBeNull()
    expect(itemProblem({ kind: 'text', value: 'x'.repeat(20001) })).not.toBeNull()
    expect(
      resourceProblem({
        items: [
          { kind: 'file', value: 'a.md' },
          { kind: 'skill', value: 'Bad Name' },
        ],
      }),
    ).not.toBeNull()
  })
})

describe('产出同步与交接', () => {
  it('setStepOutputs 新建/复用/update/清理，resolveHandoff 规范化', () => {
    const document = doc(
      [step('a'), step('b'), file('res-old.md', 'old.md')],
      [edge('b', 'res-old.md')],
    )
    setStepOutputs(document, 'a', [{ path: 'new.md', rule: 'r' }, { path: 'old.md' }])
    expect(document.nodes.map((n) => n.id)).toEqual(['a', 'b', 'res-old.md', 'res-new'])
    expect(document.edges.find((e) => e.id === 'a->res-old.md')?.data).toEqual({ update: true })
    expect(document.nodes[3]?.data).toEqual({
      items: [{ kind: 'file', value: 'new.md', note: 'r' }],
    })
    expect(resourceByPath(document, './new.md')?.id).toBe('res-new')

    setStepOutputs(document, 'a', [])
    expect(document.nodes.map((n) => n.id)).toEqual(['a', 'b', 'res-old.md'])
    expect(document.edges.map((e) => e.id)).toEqual(['b->res-old.md'])

    expect(resolveHandoff(undefined)).toEqual({ result: true })
    expect(resolveHandoff({ note: ' 修 ' })).toEqual({ result: true, note: '修' })
    expect(resolveHandoff({ note: '  ' })).toEqual({ result: true })
    expect(resolveHandoff(false)).toEqual({ result: false })
  })
})
