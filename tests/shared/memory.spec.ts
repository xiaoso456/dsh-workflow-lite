/**
 * 记忆（`src/shared/presets.ts`）：引用记忆库里的一条、开关、换类型、存盘、编译出来的写法。
 */

import { describe, expect, it } from 'vitest'
import { buildFullText, buildPlan, buildTaskTexts } from '../../src/shared/compile.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { makeEdgeId, readDocument, writeDocument } from '../../src/shared/model.ts'
import {
  addGlobalMemory,
  addStepMemory,
  dropOrphanMemories,
  globalMemories,
  memoryData,
  memoryItemsOk,
  memoryMisplaced,
  memoryRefs,
  presetRefusal,
  rebindMemory,
  removeStepMemory,
  renameMemoryRefs,
  setPreset,
  stepMemories,
} from '../../src/shared/presets.ts'
import { bindDirs, setStepOutputs } from '../../src/shared/resources.ts'
import {
  NODE_TYPE,
  type PlanFacts,
  RESOURCE_TYPE,
  type ResourceData,
  type ResourceItem,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import { need } from '../support/need.ts'

function step(id: string): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: `做 ${id}` } }
}

function link(source: string, target: string, update = false): WorkflowEdge {
  return {
    id: makeEdgeId(source, target),
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(update ? { data: { update: true as const } } : {}),
  }
}

function doc(nodes: WorkflowNode[], edges: WorkflowEdge[] = []): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

const STEP_REF = { memory: 'demo-review', type: 'step' } as const
const FLOW_REF = { memory: 'demo', type: 'workflow' } as const
const LIB = 'C:/data/memories'

function withMemories(settings?: WorkflowDocument['settings']): WorkflowDocument {
  let document = doc([step('scan'), step('review')], [link('scan', 'review')])
  const added = addStepMemory(document, 'review', STEP_REF, { x: 0, y: 0 })
  if (added === null) throw new Error('没开成')
  document = addGlobalMemory(added.document, FLOW_REF, { x: 0, y: 0 }).document
  return settings === undefined ? document : { ...document, settings }
}

function facts(document: WorkflowDocument): PlanFacts {
  const bound = bindDirs(document, { memory: LIB })
  const payloadPaths = new Map(bound.nodes.map((node) => [node.id, `C:/p/${node.id}.md`]))
  return { name: 'demo', document: bound, payloadPaths }
}

describe('引用模型与校验', () => {
  it('memoryData / memoryItemsOk / rebindMemory / memoryRefs / renameMemoryRefs', () => {
    expect(memoryData(STEP_REF)).toEqual({
      items: [{ kind: 'folder', value: '{memory}/demo-review' }],
      preset: { kind: 'memory', memory: 'demo-review', type: 'step' },
    })
    expect(memoryData(FLOW_REF, '只记约定').items[0]?.note).toBe('只记约定')
    expect(memoryItemsOk(memoryData(STEP_REF))).toBe(true)
    expect(memoryItemsOk({ ...memoryData(STEP_REF), items: [] })).toBe(false)
    expect(memoryItemsOk(memoryData({ memory: '../x', type: 'step' }))).toBe(false)

    const data: ResourceData = { ...memoryData(STEP_REF, '只记坑'), label: '审查', color: 'teal' }
    expect(rebindMemory(data, FLOW_REF)).toEqual({
      label: '审查',
      color: 'teal',
      items: [{ kind: 'folder', value: '{memory}/demo', note: '只记坑' }],
      preset: { kind: 'memory', memory: 'demo', type: 'workflow' },
    })

    const document = withMemories()
    expect(memoryRefs(document)).toEqual(['demo-review', 'demo'])
    expect(memoryRefs(renameMemoryRefs(document, new Map([['demo', 'demo-2']])))).toEqual([
      'demo-review',
      'demo-2',
    ])
    expect(renameMemoryRefs(document, new Map())).toBe(document)
  })

  it('校验：错位/缺失为 warning，非法 id 挡编译，记忆免报 resource_unread', () => {
    const document = withMemories()
    const card = (id: string) =>
      document.nodes.find((n) => n.id === id) as Extract<
        WorkflowNode,
        { type: typeof RESOURCE_TYPE }
      >
    expect(memoryMisplaced(document, card('mem-review'))).toBe(false)
    expect(memoryMisplaced(document, card('mem-global'))).toBe(false)

    const moved = { ...document, edges: [...document.edges, link('scan', 'mem-global', true)] }
    expect(memoryMisplaced(moved, card('mem-global'))).toBe(true)
    expect(
      validateDocument(moved, { workflowName: 'demo', maxNodes: 100 }).warning.map((p) => p.code),
    ).toContain('memory_misplaced')

    const codes = (hasMemory?: (id: string) => boolean) =>
      validateDocument(document, {
        workflowName: 'demo',
        maxNodes: 100,
        ...(hasMemory === undefined ? {} : { hasMemory }),
      }).warning.map((p) => p.code)
    expect(codes()).not.toContain('memory_missing')
    expect(codes(() => true)).not.toContain('memory_missing')
    expect(codes((id) => id !== 'demo')).toContain('memory_missing')

    const invalid = (memory: string) => {
      const copy = withMemories()
      const c = copy.nodes.find((n) => n.id === 'mem-review') as Extract<
        WorkflowNode,
        { type: typeof RESOURCE_TYPE }
      >
      c.data = memoryData({ memory, type: 'step' })
      return validateDocument(copy, { workflowName: 'demo', maxNodes: 100 }).compile.some(
        (p) => p.code === 'memory_invalid',
      )
    }
    expect(invalid('demo-review')).toBe(false)
    expect(invalid('')).toBe(true)
    expect(invalid('../x')).toBe(true)

    const nonTerminal = need(
      addStepMemory(
        doc([step('scan'), step('review')], [link('scan', 'review')]),
        'scan',
        STEP_REF,
        { x: 0, y: 0 },
      ),
    )
    expect(
      validateDocument(nonTerminal.document, { workflowName: 'demo', maxNodes: 100 }).hint.map(
        (p) => p.code,
      ),
    ).not.toContain('resource_unread')
  })
})

describe('换类型、开关与存盘往返', () => {
  function resource(id: string, items: ResourceItem[]): WorkflowNode {
    return { id, type: RESOURCE_TYPE, position: { x: 0, y: 0 }, data: { label: '笔记', items } }
  }

  it('setPreset 与 presetRefusal：空卡切记忆改更新线、有项拒绝、切回普通保留数据', () => {
    const base = doc([step('a'), resource('notes', [])], [link('a', 'notes')])
    const next = setPreset(base, 'notes', 'memory', STEP_REF)
    if (next === null || 'refused' in next) throw new Error('没换成')
    expect(next.nodes[1]?.data).toEqual({
      label: '笔记',
      items: [{ kind: 'folder', value: '{memory}/demo-review' }],
      preset: { kind: 'memory', memory: 'demo-review', type: 'step' },
    })
    expect(next.edges).toEqual([link('a', 'notes', true)])
    expect(stepMemories(next, 'a').map((n) => n.id)).toEqual(['notes'])

    const withItems = doc([resource('notes', [{ kind: 'folder', value: 'docs/review' }])])
    expect(setPreset(withItems, 'notes', 'memory', STEP_REF)).toEqual({ refused: 'memory_items' })
    expect(
      presetRefusal({ items: [{ kind: 'url', value: 'https://x' }] }, 'memory', { id: 'notes' }),
    ).toBe('memory_items')
    expect(setPreset(doc([resource('notes', [])]), 'notes', 'memory')).toEqual({
      refused: 'memory_ref',
    })
    expect(presetRefusal({ items: [] }, 'memory', { id: 'notes' })).toBeNull()

    const withMem = withMemories()
    const plain = setPreset(withMem, 'mem-review', null)
    if (plain === null || 'refused' in plain) throw new Error('没换成')
    expect(plain.nodes.find((n) => n.id === 'mem-review')?.data).toEqual({
      items: [{ kind: 'folder', value: '{memory}/demo-review' }],
    })
    expect(plain.edges).toEqual(withMem.edges)
    expect(setPreset(plain, 'mem-review', null)).toBeNull()
    expect(setPreset(withMem, 'review', 'memory', STEP_REF)).toBeNull()
  })

  it('步骤记忆开关、孤立清理与 setStepOutputs 互不干扰', () => {
    const base = doc([step('review')])
    const added = addStepMemory(base, 'review', STEP_REF, { x: 0, y: 0 })
    expect(added?.id).toBe('mem-review')
    expect(added?.document.edges).toEqual([link('review', 'mem-review', true)])
    expect(addStepMemory(need(added).document, 'review', STEP_REF, { x: 0, y: 0 })).toBeNull()

    const document = withMemories()
    const off = removeStepMemory(document, 'review')
    expect(off?.nodes.map((n) => n.id)).toEqual(['scan', 'review', 'mem-global'])
    expect(globalMemories(need(off)).map((n) => n.id)).toEqual(['mem-global'])
    expect(removeStepMemory(document, 'scan')).toBeNull()

    const afterDelete = {
      ...document,
      nodes: document.nodes.filter((n) => n.id !== 'review'),
      edges: document.edges.filter((e) => e.source !== 'review' && e.target !== 'review'),
    }
    expect(dropOrphanMemories(document, afterDelete).nodes.map((n) => n.id)).toEqual([
      'scan',
      'mem-global',
    ])

    setStepOutputs(document, 'review', [{ path: 'report.md' }])
    expect(stepMemories(document, 'review').map((n) => n.id)).toEqual(['mem-review'])
  })

  it('存盘往返、畸形 preset 恢复与资源卡 color 白名单', () => {
    const parsed = readDocument(writeDocument(withMemories()))
    expect(parsed.document?.nodes.find((n) => n.id === 'mem-review')?.data).toEqual({
      items: [{ kind: 'folder', value: '{memory}/demo-review' }],
      preset: { kind: 'memory', memory: 'demo-review', type: 'step' },
    })

    const odd = readDocument(
      JSON.stringify({
        nodes: [
          {
            id: 'm',
            type: RESOURCE_TYPE,
            position: { x: 0, y: 0 },
            data: {
              color: 'teal',
              items: [{ kind: 'folder', value: 'somewhere/else', note: '只记坑' }],
              preset: { kind: 'memory', memory: ' notes ', type: '???' },
            },
          },
          {
            id: 'badColor',
            type: RESOURCE_TYPE,
            position: { x: 0, y: 0 },
            data: { color: 'rainbow', items: [{ kind: 'file', value: 'a.md' }] },
          },
        ],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    )
    expect(odd.document?.nodes[0]?.data).toEqual({
      color: 'teal',
      items: [{ kind: 'folder', value: '{memory}/notes', note: '只记坑' }],
      preset: { kind: 'memory', memory: 'notes', type: 'step' },
    })
    expect((odd.document?.nodes[1]?.data as ResourceData | undefined)?.color).toBeUndefined()
  })
})

describe('编译进计划、任务与整卷版', () => {
  const dir = `${LIB}/demo-review`
  const flow = `${LIB}/demo`

  it('{memory} 解析为绝对路径（忽略 outputRoot），区分步骤记忆与全局记忆', () => {
    const document = withMemories({ outputRoot: 'out' })
    const plan = buildPlan(facts(document), analyzeGraph(document)).plan
    expect(plan).toContain(`\`${dir}\``)
    expect(plan).toContain(`\`${flow}\``)
    expect(plan).not.toContain(`out/${LIB}`)
    expect(plan).not.toContain('{memory}')
    expect(plan).toContain('mem-review（记忆）')
    expect(plan).not.toContain('**更新**：')

    const tasks = buildTaskTexts(facts(document), analyzeGraph(document))
    const review = tasks.get('review') ?? ''
    expect(review).toContain('### 记忆 `mem-review`')
    expect(review).toContain(`- 记忆目录：\`${dir}\`。说明：`)
    expect(review).toContain('### 全局记忆 `mem-global`')
    expect(review).toContain(`- 记忆目录：\`${flow}\`\n`)
    const scan = tasks.get('scan') ?? ''
    expect(scan).not.toContain('### 记忆 ')
    expect(scan).toContain('### 全局记忆 `mem-global`')

    const full = buildFullText(facts(document), analyzeGraph(document))
    expect(full).toContain(`- 记忆目录：\`${dir}\`。说明：`)
    expect(full).toContain(`- 记忆目录：\`${flow}\`。说明：`)

    // 自定义 note 替换默认记忆提示
    const memCard = document.nodes.find((n) => n.id === 'mem-review') as Extract<
      WorkflowNode,
      { type: typeof RESOURCE_TYPE }
    >
    memCard.data = {
      ...memCard.data,
      items: [
        { ...(memCard.data.items[0] as ResourceItem), note: '只记接口约定，写进 SKILL.md。' },
      ],
    }
    const customReview = buildTaskTexts(facts(document), analyzeGraph(document)).get('review') ?? ''
    expect(customReview).toContain(`- 记忆目录：\`${dir}\`。说明：只记接口约定，写进 SKILL.md。`)
    expect(customReview).not.toContain('开始前先读')
  })

  it('导出成 skill 绑定 `{skill}/memory/...`，仅一种记忆时不提另一种', () => {
    const skillDoc = bindDirs(withMemories(), { memory: '{skill}/memory' })
    const payloadPaths = new Map(skillDoc.nodes.map((n) => [n.id, `{skill}/steps/${n.id}.md`]))
    const skill = { bundled: new Set<string>(), needs: [], absolute: [] }
    const skillPlan = buildPlan(
      { name: 'demo', document: skillDoc, payloadPaths },
      analyzeGraph(skillDoc),
      {
        skill,
      },
    ).plan
    expect(skillPlan).toContain('`{skill}/memory/demo-review`')
    expect(skillPlan).toContain('`{skill}/memory/demo`')

    const onlyStep = withMemories()
    const stepOnlyDoc: WorkflowDocument = {
      ...onlyStep,
      nodes: onlyStep.nodes.filter((n) => n.id !== 'mem-global'),
    }
    expect(buildPlan(facts(stepOnlyDoc), analyzeGraph(stepOnlyDoc)).plan).not.toContain('全局记忆')
  })

  it('删掉全部记忆卡后计划、任务、整卷版均不出现记忆字样', () => {
    const cleared = withMemories({ runState: true })
    const ids = new Set(['mem-review', 'mem-global'])
    const document: WorkflowDocument = {
      ...cleared,
      nodes: cleared.nodes.filter((n) => !ids.has(n.id)),
      edges: cleared.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
    }
    const analysis = analyzeGraph(document)
    const texts = [
      buildPlan(facts(document), analysis, { runState: { instance: 'r1' } }).plan,
      buildFullText(facts(document), analysis),
      ...buildTaskTexts(facts(document), analysis).values(),
    ]
    for (const text of texts) {
      expect(text).not.toBe('')
      expect(text).not.toMatch(/记忆|memory/u)
    }
  })
})
