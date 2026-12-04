/**
 * 步骤级微停（`pauseAfter`）：模型只存开着的 `true`、两套口径各有一套说法、
 * 右上角检查报两条冲突告警、运行状态里 `waiting` 不算结束。
 *
 * 六条要求见 Issue #4：闲着的开关不写盘（老文件逐字节不变）、与「设定目标」和
 * 「上次执行未结束时 跳过 / 排队」的触发卡片冲突、导出成 skill 时绝不点名 DSH 的工具。
 */

import { describe, expect, it } from 'vitest'
import { buildPlan, buildTaskTexts, type PlanOptions } from '../../src/shared/compile.ts'
import { DSH_ONLY_TERMS } from '../../src/shared/dialect.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { makeEdgeId, readNodeData, sameNodeData, writeDocument } from '../../src/shared/model.ts'
import { graphFacts, initialRunState, validateRunState } from '../../src/shared/runState.ts'
import { FINISHED_STATUSES } from '../../src/shared/trigger.ts'
import {
  NODE_TYPE,
  type NodeData,
  type PlanFacts,
  TRIGGER_TYPE,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

// ─────────────────────────────────────────────────────────────
// fixture
// ─────────────────────────────────────────────────────────────

function step(id: string, data: NodeData = {}): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: `做 ${id}`, ...data } }
}

function edge(source: string, target: string): WorkflowEdge {
  return {
    id: makeEdgeId(source, target),
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
  }
}

/** `a` → `b`，`a` 是微停检查点。 */
function linear(pause = true): WorkflowDocument {
  return {
    nodes: [step('a', pause ? { pauseAfter: true } : {}), step('b')],
    edges: [edge('a', 'b')],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

/** 一张监听触发卡；`overlap` 不给就是缺省（跳过）。 */
function triggerNode(overlap?: 'skip' | 'queue' | 'parallel'): WorkflowNode {
  return {
    id: 'tick',
    type: TRIGGER_TYPE,
    position: { x: 0, y: 0 },
    data: {
      source: { kind: 'listen', command: 'echo hi' },
      ...(overlap === undefined ? {} : { launch: { overlap } }),
    },
  }
}

function warnings(document: WorkflowDocument): string[] {
  return validateDocument(document, { workflowName: 'w', maxNodes: 50 }).warning.map(
    (item) => item.code,
  )
}

function factsOf(document: WorkflowDocument): PlanFacts {
  const payloadPaths = new Map([
    ['a', '{skill}/steps/a.md'],
    ['b', '{skill}/steps/b.md'],
  ])
  return { name: 'pause', document, payloadPaths }
}

function planFor(document: WorkflowDocument, options?: PlanOptions): string {
  return buildPlan(factsOf(document), analyzeGraph(document), options).plan
}

function taskFor(document: WorkflowDocument, id: string, options?: PlanOptions): string {
  return buildTaskTexts(factsOf(document), analyzeGraph(document), options).get(id) ?? ''
}

const SKILL = { bundled: new Set<string>(), needs: [], absolute: [] }

// ─────────────────────────────────────────────────────────────
// 模型
// ─────────────────────────────────────────────────────────────

describe('微停的 data：只存开着的 true', () => {
  it('读进来只认 true，false 与别的值都当不停', () => {
    expect(readNodeData({ prompt: 'x', pauseAfter: true })).toEqual({
      prompt: 'x',
      pauseAfter: true,
    })
    expect(readNodeData({ prompt: 'x', pauseAfter: false })).toEqual({ prompt: 'x' })
    expect(readNodeData({ prompt: 'x', pauseAfter: 'yes' })).toEqual({ prompt: 'x' })
  })

  it('写盘时只在开着时多一个键：没开的图逐字节不变', () => {
    expect(writeDocument(linear(true))).toContain('"pauseAfter": true')
    expect(writeDocument(linear(false))).not.toContain('pauseAfter')
  })

  it('sameNodeData 把开与不开当不同（false 与没写算一样）', () => {
    expect(sameNodeData({ prompt: 'x', pauseAfter: true }, { prompt: 'x' })).toBe(false)
    expect(sameNodeData({ prompt: 'x', pauseAfter: false }, { prompt: 'x' })).toBe(true)
    expect(sameNodeData({ prompt: 'x' }, { prompt: 'x' })).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────
// 右上角检查
// ─────────────────────────────────────────────────────────────

describe('右上角检查：两条冲突告警', () => {
  it('开着「设定目标」时报冲突（缺省就是开着的）', () => {
    expect(warnings(linear())).toContain('pause_after_goal_conflict')
  })

  it('关掉「设定目标」就不报了', () => {
    const document = { ...linear(), settings: { setGoal: false as const } }
    expect(warnings(document)).not.toContain('pause_after_goal_conflict')
  })

  it('触发卡缺省（跳过）与排队都报，改成「同时运行」就不报', () => {
    for (const overlap of ['skip', 'queue'] as const) {
      const document = { ...linear(), nodes: [...linear().nodes, triggerNode(overlap)] }
      expect(warnings(document)).toContain('pause_after_trigger_overlap')
    }
    const parallel = {
      ...linear(),
      nodes: [...linear().nodes, triggerNode('parallel')],
    }
    expect(warnings(parallel)).not.toContain('pause_after_trigger_overlap')
  })

  it('没有微停步骤的图两条都不报', () => {
    const document = { ...linear(false), nodes: [...linear(false).nodes, triggerNode()] }
    expect(warnings(document)).not.toContain('pause_after_goal_conflict')
    expect(warnings(document)).not.toContain('pause_after_trigger_overlap')
  })
})

// ─────────────────────────────────────────────────────────────
// 编译：两套口径
// ─────────────────────────────────────────────────────────────

/** 开着「记录运行状态」、关掉「设定目标」的图（微停不冲突）。 */
function tracked(): WorkflowDocument {
  return { ...linear(), settings: { runState: true as const, setGoal: false as const } }
}

describe('编译：插件里执行与导出成 skill 各一套说法', () => {
  const RUN: PlanOptions = { runState: { instance: 'i1' } }

  it('DSH 口径：「流程」末尾的检查点交代主 agent 用 state 停下、确认后接着做', () => {
    const plan = planFor(tracked(), RUN)
    expect(plan).toContain('**微停检查点**：`a`（做完先停下，等用户确认再往下走）')
    expect(plan).toContain('产出核对过之后**先停下**，不再派新的步骤')
    expect(plan).toContain(
      '用 `workflow_lite` 的 `state` 动作一次把整体 `status` 和这一步都改成 `waiting`',
    )
    expect(plan).toContain('等待期间这次执行不算结束（结束只认 `done` / `failed` / `cancelled`）')
  })

  it('派给子代理、队员时交代停下和问用户归主 agent；串行时不提他们', () => {
    const delegated = planFor(
      { ...tracked(), settings: { ...tracked().settings, mode: 'team' as const } },
      RUN,
    )
    expect(delegated).toContain('- **谁来停**：子代理、队员照常只把结论报给你')
    expect(delegated).toContain('问用户的这一次不算最终答复，派出去的执行者先留着')
    expect(delegated).toContain('把用户的意见交回给做这一步的执行者改，改完再停一次')
    const solo = planFor(
      { ...tracked(), settings: { ...tracked().settings, mode: 'serial' as const } },
      RUN,
    )
    expect(solo).not.toContain('**谁来停**')
    expect(solo).toContain('这一步做完、产出核对过之后**先停下**，不再开始新的步骤。')
    expect(solo).not.toContain('派出去')
    expect(solo).toContain('照用户的意思改这一步的产出，改完再停一次')
  })

  it('任务描述只让执行者做完就停、列出要确认的事，不碰运行状态', () => {
    for (const options of [RUN, { skill: SKILL, ...RUN }]) {
      const paused = taskFor(tracked(), 'a', options)
      expect(paused).toContain('## 本步完成后微停')
      expect(paused).toContain('不要接着做下游的步骤')
      // 派给子代理时也是这一份：停下、记状态归主 agent。
      expect(paused).not.toContain('state')
      expect(paused).not.toContain('waiting')
    }
    // 不是检查点的步骤没有这一段。
    expect(taskFor(tracked(), 'b', RUN)).not.toContain('## 本步完成后微停')
  })

  it('这次不记运行状态（实例没开记录）时改成把产出列给用户，不提置 waiting', () => {
    // 图上开着「记录运行状态」也一样：以这次计划里有没有「运行状态」段为准。
    for (const document of [linear(), tracked()]) {
      const plan = planFor(document)
      expect(plan).toContain('**微停检查点**：`a`')
      expect(plan).toContain('把产出路径列给用户')
      expect(plan).not.toContain('`waiting`')
    }
  })

  it('通用口径（导出成 skill）：同样交代微停，但不点名任何 DSH 工具', () => {
    const options: PlanOptions = { skill: SKILL, ...RUN }
    const plan = planFor(tracked(), options)
    expect(plan).toContain('**微停检查点**')
    expect(plan).toContain('照「运行状态」一次把整体 `status` 和这一步都改成 `waiting`')
    for (const term of DSH_ONLY_TERMS) {
      expect(plan).not.toContain(term)
      expect(taskFor(tracked(), 'a', options)).not.toContain(term)
    }
  })
})

// ─────────────────────────────────────────────────────────────
// 运行状态
// ─────────────────────────────────────────────────────────────

describe('运行状态：整体 waiting 不算结束', () => {
  const document = tracked()
  const facts = graphFacts(document)
  const base = initialRunState({
    instance: '20261203-100000-abcd',
    workflow: 'pause',
    plan: 'plan-1',
    graph: 'graph-1',
    mode: 'serial',
    now: '2026-12-03T10:00:00+08:00',
    steps: ['a', 'b'],
  })

  it('微停时这一步和整体都 waiting 是合法状态', () => {
    const waiting = {
      ...base,
      status: 'waiting' as const,
      note: '等用户看过 a 的产出',
      nodes: {
        a: { status: 'waiting' as const, round: 1, startedAt: '2026-12-03T10:00:00+08:00' },
        b: { status: 'pending' as const },
      },
    }
    expect(validateRunState(waiting, facts).issues).toEqual([])
  })

  it('用户确认后这一步 done、整体改回 running 也合法', () => {
    const resumed = {
      ...base,
      status: 'running' as const,
      nodes: {
        a: {
          status: 'done' as const,
          round: 1,
          startedAt: '2026-12-03T10:00:00+08:00',
          finishedAt: '2026-12-03T10:05:00+08:00',
          summary: '看过了',
        },
        b: { status: 'pending' as const },
      },
    }
    expect(validateRunState(resumed, facts).issues).toEqual([])
  })

  it('整体改 done 时还等着的那一步得先收尾，且 waiting 不在结束状态里', () => {
    const bad = {
      ...base,
      status: 'done' as const,
      nodes: {
        a: { status: 'waiting' as const, round: 1, startedAt: '2026-12-03T10:00:00+08:00' },
        b: { status: 'pending' as const },
      },
    }
    expect(validateRunState(bad, facts).issues.map((item) => item.path)).toContain('nodes.a.status')
    expect(FINISHED_STATUSES.has('waiting')).toBe(false)
    expect(FINISHED_STATUSES.has('done')).toBe(true)
  })
})
