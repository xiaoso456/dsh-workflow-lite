/**
 * 输入节点（执行前问用户的问题）与步骤外观：读入规范化、写出、校验、编译进计划与选色选标。
 */

import { describe, expect, it } from 'vitest'
import {
  appearanceOf,
  pickAppearance,
  pickTemplateAppearance,
  presetAppearance,
} from '../../src/shared/appearance.ts'
import { buildFullText, buildPlan, buildTaskTexts } from '../../src/shared/compile.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import {
  allowsOther,
  checkAnswers,
  customAnswers,
  effectiveAnswer,
  inputReaders,
  orderedInputs,
  stepInputs,
} from '../../src/shared/inputs.ts'
import {
  isInput,
  isStep,
  makeEdgeId,
  readDocument,
  readInputData,
  sameNodeContent,
  writeDocument,
} from '../../src/shared/model.ts'
import { edgeKind, nodeIndex } from '../../src/shared/resources.ts'
import {
  INPUT_TYPE,
  type InputData,
  NODE_TYPE,
  type PlanFacts,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

function step(id: string, prompt = `做 ${id}`, x = 400, y = 100): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x, y }, data: { prompt } }
}

function input(id: string, data: InputData, x = 80, y = 100): WorkflowNode {
  return { id, type: INPUT_TYPE, position: { x, y }, data }
}

function edge(source: string, target: string): WorkflowEdge {
  return { id: makeEdgeId(source, target), source, target, sourceHandle: null, targetHandle: null }
}

function doc(nodes: WorkflowNode[], edges: WorkflowEdge[] = []): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

function sample(): WorkflowDocument {
  return doc(
    [
      step('scan', '扫一遍', 400, 100),
      step('fix', '修掉', 700, 100),
      input(
        'dir',
        {
          question: '要扫描哪个目录？',
          required: true,
          placeholder: '比如 src/',
          hint: '只写一个目录',
        },
        80,
        40,
      ),
      input(
        'lang',
        {
          question: '报告用什么语言？',
          kind: 'choice',
          options: ['中文', 'English'],
          default: '中文',
        },
        80,
        160,
      ),
      input('note', { question: '还有什么要交代的？', kind: 'textarea' }, 80, 280),
    ],
    [edge('scan', 'fix'), edge('dir', 'scan'), edge('lang', 'scan'), edge('lang', 'fix')],
  )
}

function facts(document: WorkflowDocument, extra: Partial<PlanFacts> = {}): PlanFacts {
  return {
    name: 'demo',
    document,
    cwd: '/work',
    payloadPaths: new Map(document.nodes.filter(isStep).map((n) => [n.id, `/tasks/${n.id}.md`])),
    ...extra,
  }
}

describe('输入节点：读入、往返与连线', () => {
  it('readInputData 规范化与 write/read 往返保持键序与内容', () => {
    expect(
      readInputData({
        question: '选',
        kind: 'multi',
        options: [' A ', 'B', '', 'A', 3],
        default: 'B',
        placeholder: '不该留',
        hint: '  ',
        required: true,
      }),
    ).toEqual({
      question: '选',
      kind: 'multi',
      options: ['A', 'B'],
      default: ['B'],
      required: true,
    })
    expect(readInputData({ question: 'q', kind: 'slider', default: ['x'] })).toEqual({
      question: 'q',
      default: 'x',
    })
    expect(readInputData('乱写')).toEqual({ question: '' })

    const original = sample()
    const text = writeDocument(original)
    const back = readDocument(text)
    expect(back.problems).toEqual([])
    expect(writeDocument(back.document as WorkflowDocument)).toBe(text)
    const lang = back.document?.nodes.find((n) => n.id === 'lang') as WorkflowNode
    expect(lang.type).toBe(INPUT_TYPE)
    expect(Object.keys(lang.data)).toEqual(['question', 'kind', 'options', 'default'])
    expect(sameNodeContent(lang, original.nodes[3] as WorkflowNode)).toBe(true)
  })

  it('不进图分析批次，边种类仅 input → step 为 ask', () => {
    expect(analyzeGraph(sample()).nodeIds).toEqual(['fix', 'scan'])
    expect(
      sample()
        .nodes.filter(isInput)
        .map((n) => n.id),
    ).toEqual(['dir', 'lang', 'note'])

    const document = doc(
      [
        step('a'),
        input('q', { question: '问' }),
        {
          id: 'f',
          type: 'wfResource',
          position: { x: 0, y: 0 },
          data: { items: [{ kind: 'file', value: 'f.md' }] },
        },
      ],
      [edge('q', 'a'), edge('a', 'q'), edge('q', 'f')],
    )
    const nodes = nodeIndex(document)
    expect(document.edges.map((e) => edgeKind(nodes, e))).toEqual(['ask', 'invalid', 'invalid'])
  })
})

describe('路由与回答校验', () => {
  it('按画布纵坐标排序、读取者路由与 checkAnswers 默认值/缺失/非法选项/非法默认值兜底', () => {
    const document = sample()
    expect(orderedInputs(document).map((n) => n.id)).toEqual(['dir', 'lang', 'note'])
    expect(inputReaders(document, 'lang')).toEqual(['fix', 'scan'])
    expect(inputReaders(document, 'note')).toEqual([])
    expect(stepInputs(document, 'scan').map((n) => n.id)).toEqual(['dir', 'lang'])

    const ok = checkAnswers(document, { dir: 'src/' })
    expect(ok).toMatchObject({ errors: [], missing: [], answers: { dir: 'src/', lang: '中文' } })

    const bad = checkAnswers(document, { lang: '法语', ghost: 'x' })
    expect(bad.errors).toHaveLength(2)
    expect(bad.missing.map((n) => n.id)).toEqual(['dir'])

    const badDefault = input('c', { question: 'q', kind: 'choice', options: ['A'], default: 'Z' })
    expect(effectiveAnswer(badDefault as never, {})).toBeUndefined()
  })

  it('allowsOther 与 customAnswers：仅选择题有效、多选自填排后、空白不满足必填', () => {
    const single: InputData = {
      question: '用哪种方案？',
      kind: 'choice',
      options: ['A', 'B'],
      other: true,
    }
    const multi: InputData = {
      question: '覆盖哪些端？',
      kind: 'multi',
      options: ['Web', 'iOS'],
      other: true,
    }

    expect(
      readInputData({ question: 'q', kind: 'choice', options: ['A'], other: true }).other,
    ).toBe(true)
    expect(readInputData({ question: 'q', other: true }).other).toBeUndefined()
    expect(allowsOther(single)).toBe(true)
    expect(allowsOther({ question: 'q', other: true })).toBe(false)

    const one = input('p', single)
    const many = input('m', multi)
    const closed = input('c', { ...single, other: undefined })
    expect(checkAnswers(doc([one]), { p: '方案 C' }).answers).toEqual({ p: '方案 C' })
    expect(checkAnswers(doc([one]), { p: 'B' }).answers).toEqual({ p: 'B' })
    expect(checkAnswers(doc([many]), { m: ['其他端', 'iOS'] }).answers).toEqual({
      m: ['iOS', '其他端'],
    })
    expect(checkAnswers(doc([closed]), { c: '方案 C' }).errors).toHaveLength(1)

    const required = input('p', { ...single, required: true })
    expect(checkAnswers(doc([required]), { p: '方案 C' }).missing).toEqual([])
    expect(checkAnswers(doc([required]), { p: '   ' }).missing).toHaveLength(1)

    expect(customAnswers(single, 'B')).toEqual([])
    expect(customAnswers(single, '方案 C')).toEqual(['方案 C'])
    expect(customAnswers(multi, ['Web', '其他端'])).toEqual(['其他端'])
    expect(customAnswers({ ...single, other: undefined }, '方案 C')).toEqual([])
  })
})

describe('文档校验与编译进计划', () => {
  it('validateDocument：空题/无选项编译级、占位选项/无效默认警告、连线与换行保存级', () => {
    const document = doc(
      [
        step('a'),
        input('empty', { question: '  ' }),
        input('noopt', { question: '选', kind: 'choice' }),
        input('baddef', { question: '选', kind: 'choice', options: ['A'], default: 'B' }),
        input('seeded', {
          question: '哪个缺陷？',
          kind: 'choice',
          options: ['选项 1', 'Option 2'],
        }),
        input('real', { question: '语言？', kind: 'choice', options: ['中文', '选项卡 3'] }),
        input('nl', { question: '第一行\n第二行' }),
      ],
      [{ ...edge('empty', 'a'), data: { when: 'pass' } }, edge('a', 'real')],
    )
    const report = validateDocument(document, { workflowName: 'w', maxNodes: 50 })
    expect(report.compile.map((p) => p.code).sort()).toEqual([
      'input_options_empty',
      'input_question_empty',
    ])
    expect(report.warning.map((p) => p.code)).toContain('input_default_invalid')
    expect(
      report.warning.filter((p) => p.code === 'input_options_placeholder').map((p) => p.node),
    ).toEqual(['seeded'])
    expect(report.save.map((p) => p.code)).toContain('resource_edge_invalid')
    expect(report.save.map((p) => p.code)).toContain('input_invalid')
  })

  it('编译：已填/默认/多行/未填/自填标记与按步骤定向投放', () => {
    const document = sample()
    const answered = facts(document, { answers: { dir: 'src/', note: '第一行\n\n第三行' } })
    const { plan, problems } = buildPlan(answered, analyzeGraph(document))
    expect(problems).toEqual([])
    expect(plan).toContain('**用户输入**')
    expect(plan).toContain('src/')
    expect(plan).toContain('中文')
    expect(plan).toContain('> 第一行\n    >\n    > 第三行')
    expect(plan).not.toContain('比如 src/')
    expect(plan).not.toContain('只写一个目录')

    const tasks = buildTaskTexts(answered, analyzeGraph(document))
    const scan = tasks.get('scan') ?? ''
    expect(scan).toContain('## 用户输入')
    expect(scan).toContain('src/')
    expect(scan).toContain('中文')
    const fix = tasks.get('fix') ?? ''
    expect(fix).toContain('报告用什么语言？')
    expect(fix).not.toContain('要扫描哪个目录')

    const otherDoc = doc(
      [
        step('scan'),
        input(
          'p',
          { question: '方案？', kind: 'choice', options: ['A', 'B'], other: true },
          80,
          40,
        ),
        input('m', { question: '端？', kind: 'multi', options: ['Web'], other: true }, 80, 160),
      ],
      [edge('p', 'scan'), edge('m', 'scan')],
    )
    const withOther = buildPlan(
      facts(otherDoc, { answers: { p: '方案 C', m: ['Web', '鸿蒙'] } }),
      analyzeGraph(otherDoc),
    ).plan
    expect(withOther).toContain('用户自填')
    expect(withOther).toContain('方案 C')
    expect(withOther).toContain('鸿蒙')
    expect(
      buildPlan(facts(otherDoc, { answers: { p: 'A', m: ['Web'] } }), analyzeGraph(otherDoc)).plan,
    ).not.toContain('用户自填')
  })

  it('预览、必填缺失拦截、导出 skill 带提示示例、无输入节点省略区块', () => {
    const document = sample()
    const preview = buildPlan(facts(document), analyzeGraph(document))
    expect(preview.problems).toEqual([])
    expect(preview.plan).toContain('要扫描哪个目录？')
    expect(buildFullText(facts(document), analyzeGraph(document))).toContain('要扫描哪个目录？')
    expect(buildTaskTexts(facts(document), analyzeGraph(document)).get('scan')).toContain(
      '要扫描哪个目录？',
    )

    const missing = buildPlan(facts(document, { answers: {} }), analyzeGraph(document))
    expect(missing.plan).toBe('')
    expect(missing.problems).toMatchObject([
      { level: 'compile', code: 'input_missing', node: 'dir' },
    ])

    const skill = { bundled: new Set<string>(), needs: [], absolute: [] }
    const skillPlan = buildPlan(facts(document), analyzeGraph(document), { skill }).plan
    expect(skillPlan).toContain('只写一个目录')
    expect(skillPlan).toContain('比如 src/')

    const bare = doc([step('a')])
    expect(buildPlan(facts(bare, { answers: {} }), analyzeGraph(bare)).plan).not.toContain(
      '用户输入',
    )
  })
})

describe('步骤的图标与颜色（appearance）', () => {
  it('appearanceOf / pickAppearance / pickTemplateAppearance 避开重复与内置配色', () => {
    expect(appearanceOf('review-2', {})).toEqual({ icon: 'review', color: 'amber' })
    expect(appearanceOf('x', { color: 'pink' })).toEqual({ icon: 'blank', color: 'pink' })

    const nodes: WorkflowNode[] = []
    const picked: string[] = []
    for (let i = 0; i < 4; i += 1) {
      const look = pickAppearance(nodes)
      picked.push(`${look.icon}/${look.color}`)
      nodes.push({
        id: `s${i}`,
        type: NODE_TYPE,
        position: { x: 0, y: 0 },
        data: { icon: look.icon, color: look.color },
      })
    }
    expect(new Set(picked).size).toBe(4)
    expect(new Set(picked.map((x) => x.split('/')[1])).size).toBe(4)
    expect(pickAppearance(nodes, { icon: 'bug' }).icon).toBe('bug')
    expect(pickAppearance(nodes, {}, 'scan')).toEqual({ icon: 'scan', color: 'blue' })

    const builtin = ['scan', 'plan', 'implement', 'review', 'fix', 'report'].map(presetAppearance)
    const templates: { name: string; icon?: string; color?: string }[] = [{ name: 'legacy' }]
    const tplPicked: string[] = []
    for (let i = 0; i < 3; i += 1) {
      const look = pickTemplateAppearance(templates)
      tplPicked.push(`${look.icon}/${look.color}`)
      templates.push({ name: `my-step-${i}`, icon: look.icon, color: look.color })
      expect(builtin.map((o) => o.icon)).not.toContain(look.icon)
      expect(builtin.map((o) => o.color)).not.toContain(look.color)
    }
    expect(new Set(tplPicked).size).toBe(3)
    expect(new Set(tplPicked.map((x) => x.split('/')[1])).size).toBe(3)
  })
})
