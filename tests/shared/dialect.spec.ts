/**
 * 编译口径（`src/shared/dialect.ts`）：插件里点名 DSH 的工具与插件动作；导出成 skill 时一个都不出现。
 */

import { describe, expect, it } from 'vitest'
import { buildPlan, buildTaskTexts, type SkillPlan } from '../../src/shared/compile.ts'
import {
  DSH_DIALECT,
  DSH_ONLY_TERMS,
  PORTABLE_DIALECT,
  PORTABLE_STATE_FILE,
} from '../../src/shared/dialect.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { makeEdgeId } from '../../src/shared/model.ts'
import {
  type ExecutionMode,
  INPUT_TYPE,
  NODE_TYPE,
  type PlanFacts,
  RESOURCE_TYPE,
  type ReusePolicy,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'

function step(id: string, prompt: string): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt } }
}

function edge(source: string, target: string, when?: string): WorkflowEdge {
  return {
    id: makeEdgeId(source, target, when),
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(when === undefined ? {} : { data: { when } }),
  }
}

function sample(mode: ExecutionMode, reuse: ReusePolicy): WorkflowDocument {
  return {
    nodes: [
      step('scan', '扫描仓库。'),
      step('review', '审查。'),
      step('fix', '修复。'),
      step('report', '写报告。'),
      {
        id: 'res-scan',
        type: RESOURCE_TYPE,
        position: { x: 0, y: 0 },
        data: {
          items: [{ kind: 'file', value: 'scan.md', note: '列出疑点' }],
          view: { width: 360, height: 260 },
        },
      },
      {
        id: 'res-skill',
        type: RESOURCE_TYPE,
        position: { x: 0, y: 0 },
        data: {
          items: [
            { kind: 'skill', value: 'code-review' },
            { kind: 'mcp', value: 'pubmed' },
          ],
        },
      },
      {
        id: 'dir',
        type: INPUT_TYPE,
        position: { x: 0, y: 0 },
        data: { question: '扫哪个目录？', hint: '只写一个目录' },
      },
    ],
    edges: [
      edge('scan', 'review'),
      edge('review', 'fix', 'fail'),
      edge('fix', 'review'),
      edge('review', 'report', 'pass'),
      edge('scan', 'res-scan'),
      edge('res-scan', 'review'),
      edge('res-skill', 'review'),
      edge('dir', 'scan'),
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {
      ...(mode === 'auto' ? {} : { mode }),
      ...(reuse === 'auto' ? {} : { reuse }),
      runState: true,
    },
  }
}

function factsOf(document: WorkflowDocument): PlanFacts {
  const payloadPaths = new Map(
    ['scan', 'review', 'fix', 'report'].map((id) => [id, `{skill}/steps/${id}.md`]),
  )
  return { name: 'code-review', document, payloadPaths }
}

const SKILL: SkillPlan = { bundled: new Set(), needs: ['code-review'], absolute: [] }
const MODES: ExecutionMode[] = ['auto', 'serial', 'subagent', 'team']
const REUSES: ReusePolicy[] = ['auto', 'reuse', 'fresh']

function portable(mode: ExecutionMode, reuse: ReusePolicy): string[] {
  const document = sample(mode, reuse)
  const analysis = analyzeGraph(document)
  const { plan, problems } = buildPlan(factsOf(document), analysis, {
    skill: SKILL,
    runState: { instance: '{instance}' },
  })
  expect(problems).toEqual([])
  return [plan, ...buildTaskTexts(factsOf(document), analysis, { skill: SKILL }).values()]
}

describe('通用口径：导出成 skill 时不点名任何 DSH 工具、插件动作', () => {
  it('全部 4 种执行方式 × 3 种复用组合编译后不含任何 DSH_ONLY_TERMS', () => {
    for (const mode of MODES) {
      for (const reuse of REUSES) {
        for (const text of portable(mode, reuse)) {
          for (const term of DSH_ONLY_TERMS) {
            expect(text, `${mode}×${reuse} 不应包含 ${term}`).not.toContain(term)
          }
        }
      }
    }
  })

  it('两套口径各自写全了所有设置（不共用 DSH 工具名）', () => {
    for (const mode of MODES) {
      for (const term of DSH_ONLY_TERMS)
        expect(PORTABLE_DIALECT.mode(mode, false)).not.toContain(term)
    }
    // DSH 的 Agent Team 用普通子代理当队员，另有共享任务板；早就没有专门建队员的工具了。
    expect(DSH_DIALECT.mode('team', false)).toContain('`subagent`')
    expect(DSH_DIALECT.mode('team', false)).toContain('team_task_')
    expect(DSH_DIALECT.mode('team', false)).not.toContain('spawn_teammate')
    expect(PORTABLE_DIALECT.mode('team', false)).not.toBe(DSH_DIALECT.mode('team', false))
  })

  it('DSH 口径的复用说清用哪些工具：按步骤起名、按名字发消息、记不清就查（命名规则由工具自己交代）', () => {
    const text = DSH_DIALECT.reuse.reuse
    expect(text).toContain('`name`')
    expect(text).toContain('`send_message`')
    expect(text).toContain('`list_agents`')
    for (const term of DSH_ONLY_TERMS) expect(PORTABLE_DIALECT.reuse.reuse).not.toContain(term)
  })
})

describe('通用与 DSH 口径差异', () => {
  it('通用口径运行状态给出状态文件路径与全 pending 初始 YAML 模板', () => {
    const [plan = ''] = portable('serial', 'auto')
    expect(plan).toContain(PORTABLE_STATE_FILE)
    expect(plan).toContain(
      [
        '```yaml',
        'workflow: code-review',
        'instance: "{instance}"',
        'status: pending',
        'updatedAt: ""',
        'note: ""',
        'nodes:',
        '  scan: { status: pending }',
        '  review: { status: pending }',
        '  fix: { status: pending }',
        '  report: { status: pending }',
        'log: []',
        '```',
      ].join('\n'),
    )
  })

  it('串行模式在两种口径下都不出现派发子代理/队员的交代', () => {
    const handOut = ['子代理、队员不', '派给子代理或队员时']
    const [serial = ''] = portable('serial', 'auto')
    for (const text of handOut) expect(serial).not.toContain(text)
    const [delegated = ''] = portable('subagent', 'auto')
    for (const text of handOut) expect(delegated).toContain(text)

    const document = sample('serial', 'auto')
    const { plan } = buildPlan(factsOf(document), analyzeGraph(document), {
      runState: { instance: '20261002-143012-a3f9' },
    })
    expect(plan).not.toContain('子代理、队员不调用它')
  })

  it('DSH 口径照旧点名工具且不含通用状态文件路径', () => {
    const document = sample('subagent', 'reuse')
    const { plan } = buildPlan(factsOf(document), analyzeGraph(document), {
      runState: { instance: '20261002-143012-a3f9' },
    })
    expect(plan).toContain('`workflow_lite`')
    expect(plan).toContain('`create_goal`')
    expect(plan).toContain('`subagent`')
    expect(plan).toContain('`send_message`')
    expect(plan).not.toContain(PORTABLE_STATE_FILE)
  })
})
