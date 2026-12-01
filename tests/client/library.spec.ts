import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import { en, zh } from '../../src/client/i18n.ts'
import { NODE_H, NODE_W, RES_H, RES_W } from '../../src/client/model/layout.ts'
import {
  decodeStepSource,
  encodeStepSource,
  INPUT_KIND_OPTIONS,
  inputData,
  librarySections,
  PRESET_GROUPS,
  PRESETS,
  presetData,
  presetsOf,
  STARTERS,
  specruneStarterGraph,
  starterGraph,
} from '../../src/client/model/library.ts'
import { guessAppearance } from '../../src/shared/appearance.ts'
import { isInput, isResource, isStep, makeEdgeId, outputSpecs } from '../../src/shared/model.ts'
import { checkLabel, checkName, checkText } from '../../src/shared/naming.ts'
import { INPUT_KINDS, type WorkflowDocument } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

const t = (key: LocaleKey): string => zh[key]

describe('拖放载荷', () => {
  it('编码后能原样解回来', () => {
    for (const source of [
      { kind: 'blank' },
      { kind: 'resource' },
      { kind: 'input' },
      { kind: 'preset', id: 'scan' },
      { kind: 'template', name: 'my-check' },
    ] as const) {
      expect(decodeStepSource(encodeStepSource(source))).toEqual(source)
    }
  })

  it('别处拖进来的任意内容一律当作不认识，不抛异常', () => {
    for (const raw of [
      null,
      undefined,
      '',
      'hello',
      '42',
      '[]',
      'null',
      '{"kind":"preset"}',
      '{"kind":"preset","id":""}',
      '{"kind":"template","name":7}',
      '{"kind":"other"}',
      '{"__proto__":{"kind":"blank"}}',
    ]) {
      expect(decodeStepSource(raw)).toBeNull()
    }
  })
})

describe('用户输入', () => {
  it('库里只有一个：拖出来是一句话，交互方式在属性面板里切换（四种都列得出）', () => {
    expect(inputData(t)).toEqual({ question: zh['input.seed.text'] })
    expect(INPUT_KIND_OPTIONS.map((option) => option.kind)).toEqual([...INPUT_KINDS])
  })
})

describe('内置步骤', () => {
  it('id 都是合法文件名，显示名都能进计划表格', () => {
    for (const preset of PRESETS) {
      expect(checkName(preset.id)).toBeNull()
      expect(checkLabel(t(preset.labelKey))).toBeNull()
      expect(checkLabel(en[preset.labelKey])).toBeNull()
      expect(presetData(preset, t).prompt).not.toBe('')
    }
  })

  it('写文件的内置步骤都带生成规则，规则能过保存校验', () => {
    for (const preset of PRESETS) {
      const { output } = presetData(preset, t)
      if (preset.output === false) {
        expect(output).toBe(false)
        continue
      }
      const specs = outputSpecs(output)
      expect(specs).toHaveLength(1)
      expect(specs[0]?.path).toBe(preset.output)
      expect(specs[0]?.rule ?? '').not.toBe('')
      expect(checkText(specs[0]?.rule ?? '', 'rule')).toBeNull()
      // 英文词典里也有对应的规则。
      if (preset.ruleKey !== undefined) expect(en[preset.ruleKey]).not.toBe('')
    }
  })

  it('从 id 认样子：带序号的副本也认得', () => {
    expect(guessAppearance('review')).toEqual({ icon: 'review', color: 'amber' })
    expect(guessAppearance('Review-3')).toEqual({ icon: 'review', color: 'amber' })
    expect(guessAppearance('something')).toEqual({ icon: 'blank', color: 'slate' })
  })

  it('SpecRune 组的 14 个预设都在，中英文案齐全、样子认得出', () => {
    const ids = [...new Set(PRESET_GROUPS.specrune)]
    expect(ids).toHaveLength(14)
    for (const id of ids) {
      const preset = PRESETS.find((entry) => entry.id === id)
      if (preset === undefined) throw new Error(`缺少预设 ${id}`)
      const data = presetData(preset, t)
      expect(data.label).not.toBe('')
      expect(data.description).not.toBe('')
      expect(data.prompt).not.toBe('')
      // 映射表用的预设 id 都要在 `KIND_LOOK` 里认得出（不是通用的空白样子）。
      expect(guessAppearance(id)).not.toEqual({ icon: 'blank', color: 'slate' })
      expect(en[preset.labelKey]).not.toBe('')
      expect(en[preset.descKey]).not.toBe('')
      expect(en[preset.promptKey]).not.toBe('')
      if (preset.ruleKey !== undefined) expect(en[preset.ruleKey]).not.toBe('')
    }
  })

  it('示例流程只摆主线：新增的 SpecRune 预设不进示例', () => {
    const { nodes } = starterGraph(t)
    expect(nodes.filter(isStep).map((node) => node.id)).toEqual([
      'scan',
      'implement',
      'review',
      'fix',
      'report',
    ])
  })

  it('示例流程的每条线都连着真实存在的步骤', () => {
    const { nodes, edges } = starterGraph(t)
    const ids = new Set(nodes.map((node) => node.id))
    for (const edge of edges) {
      expect(ids.has(edge.source)).toBe(true)
      expect(ids.has(edge.target)).toBe(true)
    }
    expect(nodes.every((node) => node.position.x !== 0 || node.position.y !== 0)).toBe(true)
  })
})

describe('步骤库分组', () => {
  it('两组：常用 5 项、SpecRune 14 项，顺序即 workflow.md 顺序', () => {
    expect(PRESET_GROUPS.common).toEqual(['scan', 'implement', 'review', 'fix', 'report'])
    expect(PRESET_GROUPS.specrune).toEqual([
      'create-task',
      'explore',
      'research',
      'context',
      'activate',
      'criteria',
      'implement',
      'review',
      'fix',
      'rollback',
      'retrospective',
      'spec-update',
      'commit',
      'report',
    ])
    expect(new Set(PRESET_GROUPS.specrune).size).toBe(14)
    expect(zh['lib.specrune']).toBe('SpecRune 步骤')
    expect(en['lib.specrune']).toBe('SpecRune steps')
  })

  it('组里引用的 id 都在 PRESETS 里，且 id 唯一', () => {
    const ids = new Set(PRESETS.map((preset) => preset.id))
    expect(ids.size).toBe(PRESETS.length)
    for (const group of ['common', 'specrune'] as const) {
      for (const id of PRESET_GROUPS[group]) expect(ids.has(id)).toBe(true)
      expect(presetsOf(group).map((preset) => preset.id)).toEqual([...PRESET_GROUPS[group]])
    }
  })

  it('通用预设可以在两组复用（同一 id、同一预设）', () => {
    const shared = PRESET_GROUPS.common.filter((id) => PRESET_GROUPS.specrune.includes(id))
    expect(shared).toEqual(['implement', 'review', 'fix', 'report'])
    for (const id of shared) {
      expect(presetsOf('common').find((preset) => preset.id === id)).toBe(
        presetsOf('specrune').find((preset) => preset.id === id),
      )
    }
  })

  it('librarySections：常用 5 项、SpecRune 14 项，标题与计数同源（渲染按它取）', () => {
    const sections = librarySections()
    expect(sections.map((section) => section.id)).toEqual(['common', 'specrune'])
    expect(sections.map((section) => section.titleKey)).toEqual(['lib.builtin', 'lib.specrune'])
    expect(sections.map((section) => section.count)).toEqual([5, 14])
    const [common, specrune] = sections
    expect(common?.items.map((preset) => preset.id)).toEqual([...PRESET_GROUPS.common])
    expect(specrune?.items.map((preset) => preset.id)).toEqual([...PRESET_GROUPS.specrune])
    // 计数就是这一节的项数，不另算。
    for (const section of sections) expect(section.count).toBe(section.items.length)
  })

  it('组里引用了不存在的 id 时跳过（防御分支）', () => {
    const sections = librarySections({
      common: ['scan', 'missing', 'implement'],
      specrune: [],
    })
    const [common, specrune] = sections
    expect(common?.items.map((preset) => preset.id)).toEqual(['scan', 'implement'])
    expect(common?.count).toBe(2)
    expect(specrune?.items).toEqual([])
    expect(specrune?.count).toBe(0)
  })

  it('explore（需求探索）：清单样子、不产出文件、中英文案齐全', () => {
    const preset = PRESETS.find((entry) => entry.id === 'explore')
    if (preset === undefined) throw new Error('缺少 explore 预设')
    expect(presetData(preset, t)).toMatchObject({
      label: '需求探索',
      icon: 'checklist',
      color: 'blue',
      output: false,
    })
    expect(zh[preset.labelKey]).toBe('需求探索')
    expect(en[preset.labelKey]).toBe('Requirement exploration')
    expect(en[preset.descKey]).not.toBe('')
    expect(en[preset.promptKey]).not.toBe('')
    expect(preset.output).toBe(false)
  })
})

describe('示例流程注册表', () => {
  it('空态可选两项：默认流程与 SpecRune 流程，文案中英文都有', () => {
    expect(STARTERS.map((example) => example.id)).toEqual(['default', 'specrune'])
    for (const example of STARTERS) {
      expect(zh[example.labelKey]).not.toBe('')
      expect(en[example.labelKey]).not.toBe('')
      expect(example.build(t).nodes.length).toBeGreaterThan(0)
    }
  })

  it('默认示例的步骤与资源位置钉住（改坐标会红）', () => {
    const example = STARTERS.find((entry) => entry.id === 'default')
    if (example === undefined) throw new Error('缺少默认示例')
    const { nodes } = example.build(t)
    const at = (id: string): { x: number; y: number } | undefined =>
      nodes.find((node) => node.id === id)?.position
    expect(at('scan')).toEqual({ x: 428, y: 120 })
    expect(at('implement')).toEqual({ x: 776, y: 120 })
    expect(at('review')).toEqual({ x: 1124, y: 120 })
    expect(at('report')).toEqual({ x: 1472, y: 120 })
    expect(at('fix')).toEqual({ x: 1472, y: 520 })
    expect(at('res-scan-notes')).toEqual({ x: 468, y: 252 })
    expect(at('res-changes')).toEqual({ x: 816, y: 252 })
    expect(at('res-review')).toEqual({ x: 1164, y: 252 })
    expect(at('res-fix-notes')).toEqual({ x: 1512, y: 652 })
    expect(at('res-context')).toEqual({ x: 80, y: 260 })
    expect(at('res-rules')).toEqual({ x: 80, y: 440 })
    expect(at('ask-goal')).toEqual({ x: 98, y: 140 })
    expect(at('ask-strict')).toEqual({ x: 884, y: -40 })
  })
})

describe('SpecRune 示例流程', () => {
  const steps = [
    ['1.0', 'create-task'],
    ['1.1', 'explore'],
    ['1.2', 'research'],
    ['1.3', 'context'],
    ['1.4', 'activate'],
    ['1.5', 'criteria'],
    ['2.1', 'implement'],
    ['2.2', 'review'],
    ['2.3', 'fix'],
    ['2.4', 'rollback'],
    ['3.1', 'retrospective'],
    ['3.2', 'spec-update'],
    ['3.3', 'commit'],
    ['3.4', 'report'],
  ] as const

  it('14 个步骤按 workflow.md 顺序排一列，名字带编号，icon / color 与步骤库预设一致', () => {
    const stepNodes = specruneStarterGraph(t).nodes.filter(isStep)
    expect(stepNodes.map((node) => node.id)).toEqual(steps.map(([id]) => id))
    expect(stepNodes.map((node) => node.position)).toEqual(
      steps.map((_, index) => ({ x: 80, y: 80 + index * 132 })),
    )
    for (const [id, presetId] of steps) {
      const node = stepNodes.find((entry) => entry.id === id)
      const preset = PRESETS.find((entry) => entry.id === presetId)
      if (node === undefined || preset === undefined) throw new Error(`缺少步骤 ${id}`)
      const data = presetData(preset, t)
      // 展示名带 SpecRune 编号（`1.1 需求探索`），与派生图一致；其余预设字段原样。
      expect(node.data.label).toBe(`${id} ${data.label}`)
      expect(node.data.description).toBe(data.description)
      expect(node.data.prompt).toBe(data.prompt)
      expect(node.data.icon).toBe(data.icon)
      expect(node.data.color).toBe(data.color)
      // 产出由资源卡承载，步骤自己不声明文件。
      expect(node.data.output).toBeUndefined()
    }
    // 14 步全部来自 SpecRune 组：1.1 是「1.1 需求探索」，不再是「侦察」。
    expect(steps.map(([, presetId]) => presetId)).toEqual([...PRESET_GROUPS.specrune])
    expect(stepNodes.find((node) => node.id === '1.1')?.data.label).toBe('1.1 需求探索')
    expect(stepNodes.every((node) => node.data.label !== '侦察')).toBe(true)
  })

  it('布局不重叠：列间距放得下步骤卡与资源卡，行间距放得下卡高', () => {
    const { nodes } = specruneStarterGraph(t)
    const steps = nodes.filter(isStep)
    const resources = nodes.filter(isResource)
    const stepX = Math.max(...steps.map((node) => node.position.x))
    const resourceX = Math.min(...resources.map((node) => node.position.x))
    expect(resourceX - stepX).toBeGreaterThan(Math.max(NODE_W, RES_W))
    const stepYs = steps.map((node) => node.position.y)
    for (let index = 1; index < stepYs.length; index += 1) {
      expect(stepYs[index] - stepYs[index - 1]).toBeGreaterThan(NODE_H)
    }
    const resourceYs = resources.map((node) => node.position.y)
    for (let index = 1; index < resourceYs.length; index += 1) {
      expect(resourceYs[index] - resourceYs[index - 1]).toBeGreaterThan(RES_H)
    }
  })

  it('4 张资源卡一列：任务 PRD / 设计文档 / 实施计划 / 审查报告，相对路径占位并提示按任务改', () => {
    const resources = specruneStarterGraph(t).nodes.filter(isResource)
    const ids = ['task-prd', 'task-design', 'task-implement', 'task-review']
    expect(resources.map((node) => node.id)).toEqual(ids)
    expect(resources.map((node) => node.position)).toEqual(
      ids.map((_, index) => ({ x: 520, y: 80 + index * 256 })),
    )
    expect(resources.map((node) => node.data.label)).toEqual([
      zh['starter.specrune.prd'],
      zh['starter.specrune.design'],
      zh['starter.specrune.implement'],
      zh['starter.specrune.review'],
    ])
    for (const node of resources) {
      expect(node.data.items).toHaveLength(1)
      expect(node.data.items[0]?.kind).toBe('file')
      expect(node.data.items[0]?.value).toMatch(
        /^\.specrune\/tasks\/<task>\/(prd|design|implement|review)\.md$/u,
      )
      expect(node.data.items[0]?.note).toBe(zh['starter.specrune.resourceNote'])
    }
  })

  it('边：步骤链、通过 / 未通过分支、修完回到实现，以及资源的写与读', () => {
    const { nodes, edges } = specruneStarterGraph(t)
    const key = (edge: { source: string; target: string; when?: string }): string =>
      `${edge.source}->${edge.target}${edge.when === undefined ? '' : `#${edge.when}`}`
    expect(edges.map(key)).toEqual([
      '1.0->1.1',
      '1.1->1.2',
      '1.2->1.3',
      '1.3->1.4',
      '1.4->1.5',
      '1.5->2.1',
      '2.1->2.2',
      '2.2->2.3#fail',
      '2.2->3.2#pass',
      '2.3->2.1',
      '3.2->3.3',
      '3.3->3.4',
      '1.1->task-prd',
      '1.1->task-design',
      '1.1->task-implement',
      'task-prd->2.1',
      'task-design->2.1',
      'task-implement->2.1',
      '2.2->task-review',
      'task-review->2.3',
    ])
    const ids = new Set(nodes.map((node) => node.id))
    for (const edge of edges) {
      expect(ids.has(edge.source)).toBe(true)
      expect(ids.has(edge.target)).toBe(true)
    }
  })

  it('整张图过保存、警告与编译校验，是一张普通可执行的图', () => {
    const { nodes, edges, settings } = specruneStarterGraph(t)
    const document: WorkflowDocument = {
      nodes,
      edges: edges.map((edge) => ({
        id: makeEdgeId(edge.source, edge.target, edge.when),
        source: edge.source,
        target: edge.target,
        sourceHandle: null,
        targetHandle: null,
        data: {
          ...(edge.when === undefined ? {} : { when: edge.when }),
          ...(edge.handoff === undefined ? {} : { handoff: edge.handoff }),
          ...(edge.update === true ? { update: true as const } : {}),
        },
      })),
      viewport: { x: 0, y: 0, zoom: 1 },
      settings,
    }
    const report = validateDocument(document, { workflowName: 'specrune', maxNodes: 200 })
    expect(report.save).toEqual([])
    expect(report.warning).toEqual([])
    expect(report.compile).toEqual([])
  })
})

describe('词典', () => {
  it('中英文键完全一致', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

describe('示例流程的文件与交接', () => {
  it('每个写文件的内置步骤挂一张资源卡；审查报告被修复在原文件上更新、汇总读它；整张图过保存校验', () => {
    const { nodes, edges, settings } = starterGraph(t)
    const files = nodes.filter(isResource).filter((node) => node.data.label === undefined)
    expect(files.map((node) => node.data.items[0]?.value)).toEqual([
      'scan-notes.md',
      'changes.md',
      'review.md',
      'fix-notes.md',
    ])
    expect(nodes.filter(isStep).every((node) => node.data.output === undefined)).toBe(true)
    const update = edges.find((edge) => edge.source === 'fix' && edge.target === 'res-review')
    expect(update?.update).toBe(true)
    expect(edges.some((edge) => edge.source === 'res-review' && edge.target === 'report')).toBe(
      true,
    )
    const fix = edges.find((edge) => edge.source === 'review' && edge.target === 'fix')
    expect(fix?.handoff).toEqual({ note: zh['starter.fixNote'] })

    const document: WorkflowDocument = {
      nodes,
      edges: edges.map((edge) => ({
        id: makeEdgeId(edge.source, edge.target, edge.when),
        source: edge.source,
        target: edge.target,
        sourceHandle: null,
        targetHandle: null,
        data: {
          ...(edge.when === undefined ? {} : { when: edge.when }),
          ...(edge.handoff === undefined ? {} : { handoff: edge.handoff }),
          ...(edge.update === true ? { update: true as const } : {}),
        },
      })),
      viewport: { x: 0, y: 0, zoom: 1 },
      settings,
    }
    const report = validateDocument(document, { workflowName: 'starter', maxNodes: 200 })
    expect(report.save).toEqual([])
    expect(report.warning).toEqual([])
    expect(report.compile).toEqual([])
    expect(en['starter.fixNote']).not.toBe('')
  })

  it('把各种用法都摆出来：两种用户输入、多项资料、交给整个工作流的自定义约定、记录运行状态', () => {
    const { nodes, edges, settings } = starterGraph(t)
    expect(settings).toEqual({ runState: true })
    const linked = (id: string): string[] =>
      edges.filter((edge) => edge.source === id).map((edge) => edge.target)
    const inputs = nodes.filter(isInput)
    expect(inputs.map((node) => [node.id, node.data.kind])).toEqual([
      ['ask-goal', 'textarea'],
      ['ask-strict', 'choice'],
    ])
    expect(linked('ask-goal')).toEqual(['scan', 'implement'])
    expect(linked('ask-strict')).toEqual(['review'])
    const context = nodes.find((node) => node.id === 'res-context')
    expect(
      context !== undefined && isResource(context) && context.data.items.map((item) => item.kind),
    ).toEqual(['folder', 'file', 'url'])
    expect(linked('res-context')).toEqual(['scan', 'implement'])
    const rules = nodes.find((node) => node.id === 'res-rules')
    expect(rules !== undefined && isResource(rules) && rules.data.items[0]?.kind).toBe('text')
    expect(edges.some((edge) => edge.source === 'res-rules' || edge.target === 'res-rules')).toBe(
      false,
    )
  })
})
