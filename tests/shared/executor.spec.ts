/**
 * 步骤的执行设置（执行者用的预设、模型、思考强度）：存盘往返、名字规矩、检查提示、
 * 两套口径的编译（DSH 口径交代用 `dispatch`，通用口径一字不提）、对着清单查用不用得上、导出勾选。
 */

import { describe, expect, it } from 'vitest'
import { executorIssues } from '../../src/shared/choiceCheck.ts'
import { buildFullText, buildPlan, type PlanOptions } from '../../src/shared/compile.ts'
import { DSH_ONLY_TERMS } from '../../src/shared/dialect.ts'
import {
  dispatchedByPlugin,
  EXECUTOR_NAME_MAX,
  executorName,
  executorsApply,
  hasExecutor,
  isExecutorName,
} from '../../src/shared/executor.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { graphChanges } from '../../src/shared/graphDiff.ts'
import { makeEdgeId, readNodeData, sameNodeData, writeDocument } from '../../src/shared/model.ts'
import {
  DEFAULT_CHOICE_KEEP,
  documentChoices,
  documentWithChoice,
} from '../../src/shared/sessionChoice.ts'
import {
  type ExecutionMode,
  type ModelChoice,
  NODE_TYPE,
  type NodeData,
  type PlanFacts,
  type StepNode,
  type WorkflowDocument,
  type WorkflowNode,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'
import type { HostAgentsResponse } from '../../src/shared/wire/host.ts'

const MODEL: ModelChoice = { provider: 'ds', model: 'v4', effort: 'high' }

function step(id: string, data: NodeData = {}): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: `做 ${id}`, ...data } }
}

/** `scan` → `write`，`write` 设了执行设置。 */
function graph(mode?: ExecutionMode, data: NodeData = { preset: 'reviewer', model: MODEL }) {
  const document: WorkflowDocument = {
    nodes: [step('scan'), step('write', { label: '写报告', ...data })],
    edges: [
      {
        id: makeEdgeId('scan', 'write'),
        source: 'scan',
        target: 'write',
        sourceHandle: null,
        targetHandle: null,
      },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    // 「自动」就是没设执行方式。
    ...(mode === undefined || mode === 'auto' ? {} : { settings: { mode } }),
  }
  return document
}

function planFor(document: WorkflowDocument, options?: PlanOptions): string {
  const facts: PlanFacts = {
    name: 'exec',
    document,
    instance: 'r-20261204-e390',
    payloadPaths: new Map([
      ['scan', '{skill}/steps/scan.md'],
      ['write', '{skill}/steps/write.md'],
    ]),
  }
  return buildPlan(facts, analyzeGraph(document), options).plan
}

function catalog(extra: Partial<HostAgentsResponse> = {}): HostAgentsResponse {
  return {
    presets: [
      { id: 'standard', isDefault: true },
      { id: 'reviewer', isDefault: false },
    ],
    providers: [
      {
        id: 'ds',
        name: 'DeepSeek',
        models: [{ id: 'v4', name: 'V4', efforts: [{ id: 'high', name: '高' }] }],
      },
    ],
    failures: [],
    modelSelectable: true,
    executors: { available: true, preset: true, model: true },
    ...extra,
  } as HostAgentsResponse
}

// ─────────────────────────────────────────────────────────────
// 模型
// ─────────────────────────────────────────────────────────────

describe('执行设置的 data', () => {
  it('读进来去掉不成形的值，没设的不出现', () => {
    expect(readNodeData({ prompt: 'x', preset: ' reviewer ', model: MODEL })).toEqual({
      prompt: 'x',
      preset: 'reviewer',
      model: MODEL,
    })
    expect(readNodeData({ prompt: 'x', preset: '', model: { provider: 'ds' } })).toEqual({
      prompt: 'x',
    })
  })

  it('没设的图写盘不多键；设了的步骤比较时算不同', () => {
    expect(writeDocument(graph(undefined, {}))).not.toMatch(/"preset"|"model"/u)
    expect(writeDocument(graph())).toContain('"preset": "reviewer"')
    expect(sameNodeData({ prompt: 'x', model: MODEL }, { prompt: 'x' })).toBe(false)
    expect(sameNodeData({ prompt: 'x', model: MODEL }, { prompt: 'x', model: { ...MODEL } })).toBe(
      true,
    )
  })

  it('只在子代理、团队两种方式下由插件派发', () => {
    const data = { preset: 'reviewer' }
    expect(executorsApply('subagent')).toBe(true)
    expect(executorsApply('team')).toBe(true)
    for (const mode of ['serial', 'auto', undefined] as const) {
      expect(executorsApply(mode)).toBe(false)
      const settings = mode === undefined || mode === 'auto' ? undefined : { mode }
      expect(dispatchedByPlugin(settings, data)).toBe(false)
    }
    expect(dispatchedByPlugin({ mode: 'team' }, data)).toBe(true)
    expect(hasExecutor({ prompt: 'x' })).toBe(false)
  })

  it('改了执行设置在改动比对里是一项', () => {
    const before = graph('subagent')
    const after = graph('subagent', { preset: 'standard' })
    const change = graphChanges(before, after).find((item) => item.id === 'write')
    expect(change?.fields).toContain('executor')
  })
})

// ─────────────────────────────────────────────────────────────
// 名字
// ─────────────────────────────────────────────────────────────

describe('执行者的名字', () => {
  it('步骤 id 转小写连字符，末尾接实例 id 的末 4 位；第二个起中间加序号', () => {
    expect(executorName('a', 'r-20261204-e390')).toBe('a-e390')
    expect(executorName('a', 'r-20261204-e390', 2)).toBe('a-2-e390')
    expect(executorName('Write_Report', 'x-AB12')).toBe('write-report-ab12')
    expect(executorName('1st', 'x-0001')).toBe('s-1st-0001')
    expect(executorName('写报告', 'x-0001')).toBe('step-0001')
  })

  it('超长时截步骤那一段，结果合子代理名字的规矩', () => {
    const name = executorName('a'.repeat(60), 'r-20261204-e390', 12)
    expect(name.length).toBeLessThanOrEqual(EXECUTOR_NAME_MAX)
    expect(name.endsWith('-12-e390')).toBe(true)
    expect(isExecutorName(name)).toBe(true)
  })

  it('名字规矩：字母开头、小写字母数字连字符、不超长、不是 lead', () => {
    expect(isExecutorName('a-e390')).toBe(true)
    expect(isExecutorName('lead')).toBe(false)
    expect(isExecutorName('A-1')).toBe(false)
    expect(isExecutorName('1a')).toBe(false)
    expect(isExecutorName('a'.repeat(EXECUTOR_NAME_MAX + 1))).toBe(false)
  })
})

// ─────────────────────────────────────────────────────────────
// 检查与编译
// ─────────────────────────────────────────────────────────────

describe('检查：执行方式用不上时提示设置不生效', () => {
  const hints = (document: WorkflowDocument) =>
    validateDocument(document, { workflowName: 'w', maxNodes: 50 }).hint.filter(
      (item) => item.code === 'executor_mode_ignored',
    )

  it('串行、自动、没设时各提示一条，落在那一步上', () => {
    for (const mode of ['serial', 'auto', undefined] as const) {
      const found = hints(graph(mode))
      expect(found).toHaveLength(1)
      expect(found[0]?.node).toBe('write')
    }
  })

  it('子代理、团队时不提示；没设执行设置的图不提示', () => {
    expect(hints(graph('subagent'))).toEqual([])
    expect(hints(graph('team'))).toEqual([])
    expect(hints(graph('serial', {}))).toEqual([])
  })
})

describe('编译：DSH 口径交代插件派发，通用口径一字不提', () => {
  it('子代理方式：点名设了的步骤，例子带计划里的实例 id', () => {
    const plan = planFor(graph('subagent'))
    expect(plan).toContain('**插件派发**：步骤 `write` 设了执行者用的预设或模型')
    expect(plan).toContain('"action":"dispatch","instance":"r-20261204-e390","node":"write"')
    expect(plan).toContain('`send_message`')
    expect(plan).not.toContain('任务板上这一步的任务指派给这个名字')
  })

  it('团队方式在回名字那句后面交代任务板指派', () => {
    expect(planFor(graph('team'))).toContain('回它的 `name`；任务板上这一步的任务指派给这个名字。')
  })

  it('例子挑有上游的步骤；设了的步骤都没有上游时例子里不写交接内容', () => {
    const document = graph('subagent', {})
    document.nodes = [step('scan', { preset: 'reviewer' }), step('write', { preset: 'reviewer' })]
    expect(planFor(document)).toContain('"node":"write","message"')
    const alone = graph('subagent', {})
    alone.nodes = [step('scan', { preset: 'reviewer' }), step('write')]
    const plan = planFor(alone)
    expect(plan).toContain('{"action":"dispatch","instance":"r-20261204-e390","node":"scan"}')
  })

  it('再次执行同一步骤怎么办跟着「复用执行者」走', () => {
    const withReuse = (reuse: 'reuse' | 'fresh') => {
      const document = graph('subagent')
      document.settings = { mode: 'subagent', reuse }
      return planFor(document)
    }
    expect(planFor(graph('subagent'))).toContain('要沿用上次那个就用 `send_message` 按这个名字发')
    expect(withReuse('reuse')).toContain('用 `send_message` 按回执里的名字发，不另起名')
    const fresh = withReuse('fresh')
    expect(fresh).toContain('都调一次 `dispatch` 新建，不沿用上次那个')
    expect(fresh).not.toContain('按这个名字发')
  })

  it('有插件派发的步骤时，执行方式第一次点名 `subagent` 处就说明例外', () => {
    expect(planFor(graph('subagent'))).toContain(
      '（`subagent` 工具，下面「插件派发」里列的步骤除外）',
    )
    expect(planFor(graph('team'))).toContain(
      '用 `subagent` 给每个步骤建一名队员（下面「插件派发」里列的步骤除外）',
    )
    expect(planFor(graph('team', {}))).not.toContain('插件派发」里列的步骤除外')
    const skill = { bundled: new Set<string>(), needs: [], absolute: [] }
    expect(planFor(graph('team'), { skill })).not.toContain('插件派发」里列的步骤除外')
  })

  it('整卷版不写插件派发（不建实例、不写任务描述文件）', () => {
    const facts: PlanFacts = {
      name: 'exec',
      document: graph('team'),
      payloadPaths: new Map(),
    }
    const text = buildFullText(facts, analyzeGraph(facts.document))
    expect(text).toContain('Agent Team')
    expect(text).not.toContain('**插件派发**')
  })

  it('串行、自动、没设执行设置时没有这一段', () => {
    expect(planFor(graph('serial'))).not.toContain('**插件派发**')
    expect(planFor(graph('auto'))).not.toContain('**插件派发**')
    expect(planFor(graph('team', {}))).not.toContain('**插件派发**')
  })

  it('导出成 skill 时不出现 dispatch 和别的 DSH 说法', () => {
    const skill = { bundled: new Set<string>(), needs: [], absolute: [] }
    const plan = planFor(graph('team'), { skill })
    expect(plan).not.toContain('**插件派发**')
    for (const term of DSH_ONLY_TERMS) expect(plan).not.toContain(term)
  })
})

// ─────────────────────────────────────────────────────────────
// 用不用得上
// ─────────────────────────────────────────────────────────────

describe('对着清单查执行设置', () => {
  const choice = { preset: 'reviewer', model: MODEL }

  it('清单没读到、没设时不报', () => {
    expect(executorIssues(null, choice)).toEqual([])
    expect(executorIssues(catalog(), {})).toEqual([])
    expect(executorIssues(catalog(), choice)).toEqual([])
  })

  it('建不了执行者时只报这一条', () => {
    const issues = executorIssues(
      catalog({ executors: { available: false, preset: false, model: false, reason: '旧' } }),
      { preset: 'nope', model: MODEL },
    )
    expect(issues).toEqual([{ kind: 'executorUnavailable', reason: '旧' }])
  })

  it('不能指定某一项时报那一项；预设、模型、档位不在各报一条', () => {
    expect(
      executorIssues(
        catalog({ executors: { available: true, preset: false, model: true } }),
        choice,
      ),
    ).toEqual([{ kind: 'executorPreset' }])
    expect(
      executorIssues(catalog(), { preset: 'nope', model: { provider: 'ds', model: 'v9' } }),
    ).toEqual([
      { kind: 'preset', preset: 'nope' },
      { kind: 'model', model: { provider: 'ds', model: 'v9' } },
    ])
    expect(executorIssues(catalog(), { model: { ...MODEL, effort: 'max' } })).toEqual([
      { kind: 'effort', model: { ...MODEL, effort: 'max' } },
    ])
  })

  it('不看「只给一个会话换模型」：执行者的模型由插件建的时候指定', () => {
    expect(executorIssues(catalog({ modelSelectable: false }), choice)).toEqual([])
  })
})

describe('导出勾选：步骤的执行设置逐步勾选', () => {
  const ALL = { model: true, preset: true, permission: true }

  it('列成单独一处（带步骤 id 和名字）', () => {
    expect(documentChoices(graph('team'))).toEqual([
      { step: 'write', label: '写报告', choice: { preset: 'reviewer', model: MODEL } },
    ])
  })

  it('按这一步的勾选去掉模型或预设，和工作流设置的勾选无关', () => {
    const document = graph('team')
    const kept = documentWithChoice(document, {
      workflow: ALL,
      steps: new Map([['write', { ...DEFAULT_CHOICE_KEEP, preset: true }]]),
    })
    const data = (kept.nodes[1] as StepNode).data
    expect(data.preset).toBe('reviewer')
    expect(data.model).toBeUndefined()
  })

  it('列表里没有的步骤按缺省（模型、预设都不带）', () => {
    const none = documentWithChoice(graph('team'), { workflow: ALL, steps: new Map() })
    expect(documentChoices(none)).toEqual([])
  })

  it('旧请求没分开勾选：跟工作流设置同一份', () => {
    const kept = documentWithChoice(graph('team'), {
      workflow: { ...DEFAULT_CHOICE_KEEP, model: true },
    })
    const data = (kept.nodes[1] as StepNode).data
    expect(data.model).toEqual(MODEL)
    expect(data.preset).toBeUndefined()
  })
})
