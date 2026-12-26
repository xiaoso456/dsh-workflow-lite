/**
 * `src/shared/compile.ts`：派发计划、整卷版、步骤任务描述的编译契约单测。
 */

import { describe, expect, it } from 'vitest'
import {
  buildFullText,
  buildPlan,
  buildTaskTexts,
  type PlanOptions,
  planIdOf,
} from '../../src/shared/compile.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { isStep, makeEdgeId, outputSpecs } from '../../src/shared/model.ts'
import { outputResource } from '../../src/shared/resources.ts'
import {
  NODE_TYPE,
  type NodeData,
  type PlanFacts,
  RESOURCE_TYPE,
  type ResourceItem,
  type ValidationProblem,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '../../src/shared/types.ts'

function node(id: string, data: NodeData = {}): WorkflowNode {
  return { id, type: NODE_TYPE, position: { x: 0, y: 0 }, data }
}

function n(id: string, prompt: string, data: NodeData = {}): WorkflowNode {
  return node(id, { prompt, ...data })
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

function doc(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowDocument {
  const allNodes: WorkflowNode[] = nodes.map(
    (item) => ({ ...item, data: { ...item.data } }) as WorkflowNode,
  )
  const allEdges = [...edges]
  for (const item of allNodes.slice()) {
    if (item.type !== NODE_TYPE || item.data.output === undefined) continue
    const { output, ...data } = item.data
    item.data = data
    for (const spec of outputSpecs(output)) {
      const id = `file-${spec.path.split('/').pop()}`
      if (!allNodes.some((other) => other.id === id)) {
        allNodes.push({
          id,
          type: RESOURCE_TYPE,
          position: { x: 0, y: 0 },
          data: outputResource(spec),
        })
      }
      allEdges.push(edge(item.id, id))
    }
  }
  return { nodes: allNodes, edges: allEdges, viewport: { x: 0, y: 0, zoom: 1 } }
}

const PAYLOAD_ROOT = String.raw`C:\ws\.dispatch\demo\3f9a1c2e`
const GOLDEN_PAYLOAD_ROOT = String.raw`C:\Users\me\.dsh\workflow-lite\.dispatch\code-review\3f9a1c2e`

function factsOf(document: WorkflowDocument, over: Partial<PlanFacts> = {}): PlanFacts {
  const payloadPaths = new Map<string, string>()
  for (const item of document.nodes) {
    payloadPaths.set(item.id, `${PAYLOAD_ROOT}\\${item.id}.md`)
  }
  return { name: 'demo', document, payloadPaths, ...over }
}

function planFor(
  document: WorkflowDocument,
  over: Partial<PlanFacts> = {},
  options?: PlanOptions,
): string {
  return buildPlan(factsOf(document, over), analyzeGraph(document), options).plan
}

function tableFirstCells(plan: string): string[] {
  return plan
    .split('\n')
    .filter(
      (line) => line.startsWith('| ') && !line.startsWith('| 步骤 ') && !line.startsWith('|---'),
    )
    .map((line) => line.slice(2).split(' | ')[0] ?? '')
}

function tableRow(plan: string, id: string): string {
  return (
    plan.split('\n').find((line) => {
      if (!line.startsWith('| ') || line.startsWith('| 步骤 ') || line.startsWith('|---'))
        return false
      const first = line.slice(2).split(' | ')[0] ?? ''
      return first === id || first.endsWith(`（${id}）`)
    }) ?? ''
  )
}

function sectionHeadings(text: string): string[] {
  return text.split('\n').filter((line) => line.startsWith('## '))
}

function goldenDocument(): WorkflowDocument {
  return doc(
    [
      n('scan', '扫描仓库，产出机器可读的扫描结果。', { label: '扫描', output: 'scan.json' }),
      n('auth-review', '审查认证链路，给出通过 / 不通过的判定。', {
        label: '认证审查',
        output: 'auth-findings.md',
      }),
      n('fix-auth', '按审查结论修掉认证问题。', { label: '修复' }),
      n('report', '汇总审查与修复，产出报告。', { label: '报告', output: 'review-report.md' }),
    ],
    [
      edge('scan', 'auth-review'),
      edge('auth-review', 'fix-auth', 'fail'),
      edge('fix-auth', 'auth-review'),
      edge('auth-review', 'report', 'pass'),
      edge('file-scan.json', 'auth-review'),
      { ...edge('fix-auth', 'file-auth-findings.md'), data: { update: true } },
      edge('file-auth-findings.md', 'report'),
    ],
  )
}

function goldenFacts(): PlanFacts {
  const document = goldenDocument()
  const payloadPaths = new Map<string, string>()
  for (const item of document.nodes) {
    payloadPaths.set(item.id, `${GOLDEN_PAYLOAD_ROOT}\\${item.id}.md`)
  }
  return {
    name: 'code-review',
    document,
    goal: '把 code-review 这张图跑完',
    cwd: String.raw`D:\work\ws`,
    payloadPaths,
  }
}

describe('黄金结构与 Markdown 不变式', () => {
  it('派发版段序固定、不漏提示词正文，并正确渲染清单表/批次/分支/循环/资源总览', () => {
    const facts = goldenFacts()
    const result = buildPlan(facts, analyzeGraph(facts.document))
    expect(result.problems).toEqual([])
    const { plan } = result

    expect(sectionHeadings(plan)).toEqual([
      '## 概览',
      '## 本次执行',
      '## 开始之前',
      '## 怎么执行',
      '## 约定',
      '## 流程',
      '## 资源',
    ])
    expect(plan).not.toContain('## 注意事项')
    for (const item of facts.document.nodes.filter(isStep)) {
      expect(plan).not.toContain(item.data.prompt ?? '')
    }
    expect(tableFirstCells(plan)).toEqual([
      '扫描（scan）',
      '认证审查（auth-review）',
      '修复（fix-auth）',
      '报告（report）',
    ])
    expect(plan).toContain('1. `scan`\n2. `auth-review`\n3. `fix-auth`、`report`\n')
    expect(plan).toContain('`VERDICT: fail` → `fix-auth`；`VERDICT: pass` → `report`')
    expect(plan).toContain('`auth-review` → `fix-auth` → `auth-review`')
    expect(plan).toContain('`auth-review` 给出 `VERDICT: pass` 时走 `report`')
    expect(plan).toContain('- `file-auth-findings.md`：文件 `auth-findings.md`')
    expect(plan).toContain('- `file-scan.json`：文件 `scan.json`')
  })

  it('列表后紧跟的普通行必须隔着空行（防止 Markdown 并进最后一项）', () => {
    const withExceptions = goldenDocument()
    withExceptions.edges = withExceptions.edges.map((item) =>
      item.id === 'auth-review->fix-auth#fail'
        ? { ...item, data: { when: 'fail', handoff: { note: '逐条修复' } } }
        : item,
    )
    expect(planFor(withExceptions)).toContain('逐条修复')
    for (const document of [goldenDocument(), withExceptions]) {
      const lines = planFor(document).split('\n')
      const glued = lines.filter((line, index) => {
        const previous = lines[index - 1] ?? ''
        return line !== '' && !/^(\s|- )/u.test(line) && /^(\s+\S|- )/u.test(previous)
      })
      expect(glued).toEqual([])
    }
  })
})

describe('流程表、批次、分支与循环', () => {
  it('节点清单表：执行序、label（id）vs id、读写/更新标注、缺失 payload 填 —', () => {
    const ordered = planFor(
      doc(
        [n('b', 'B', { output: 'b.md' }), n('a', 'A', { label: '甲', output: 'a.md' })],
        [edge('a', 'b')],
      ),
    )
    expect(tableFirstCells(ordered)).toEqual(['甲（a）', 'b'])
    expect(tableRow(ordered, 'a')).toBe(
      `| 甲（a） | — | — | file-a.md | \`${PAYLOAD_ROOT}\\a.md\` |`,
    )
    expect(tableRow(ordered, 'b')).toBe(`| b | a | — | file-b.md | \`${PAYLOAD_ROOT}\\b.md\` |`)
    expect(
      tableFirstCells(planFor(doc([n('a', 'A', { label: '' }), n('b', 'B')], [edge('a', 'b')]))),
    ).toEqual(['a', 'b'])

    const rw = planFor(
      doc(
        [n('a', 'A', { output: 'x.md' }), n('b', 'B'), n('c', 'C')],
        [
          edge('a', 'b'),
          edge('b', 'c'),
          edge('file-x.md', 'b'),
          { ...edge('c', 'file-x.md'), data: { update: true } },
        ],
      ),
    )
    expect(tableRow(rw, 'a')).toContain('| — | — | file-x.md |')
    expect(tableRow(rw, 'b')).toContain('| a | file-x.md | — |')
    expect(tableRow(rw, 'c')).toContain('| b | — | file-x.md（更新） |')

    const missingPath = buildPlan(
      { name: 'demo', document: doc([n('a', 'A')], []), payloadPaths: new Map() },
      analyzeGraph(doc([n('a', 'A')], [])),
    ).plan
    expect(tableRow(missingPath, 'a')).toBe('| a | — | — | — | — |')
  })

  it('前置列：环外入边在前按码位序，回边在后并同时保留条件与循环标记', () => {
    const loopPlan = planFor(
      doc(
        [n('a', 'A'), n('b', 'B'), n('c', 'C'), n('d', 'D')],
        [edge('c', 'a'), edge('b', 'a'), edge('d', 'a'), edge('a', 'd')],
      ),
    )
    expect(tableRow(loopPlan, 'a')).toContain('| b；c；d（循环回来时） |')
    expect(tableRow(loopPlan, 'd')).toContain('| a |')

    const condBack = planFor(
      doc([n('a', 'A'), n('b', 'B')], [edge('a', 'b', 'go'), edge('b', 'a', 'back')]),
    )
    expect(tableRow(condBack, 'a')).toContain('| b（`VERDICT: back` 时，循环回来时） |')
    expect(tableRow(condBack, 'b')).toContain('| a（`VERDICT: go` 时） |')
  })

  it('并行扇出落入同一批次，不生成分支与 VERDICT', () => {
    const plan = planFor(
      doc(
        [n('a', 'A', { output: 'a.md' }), n('b', 'B'), n('c', 'C')],
        [edge('a', 'b'), edge('a', 'c')],
      ),
    )
    expect(plan).toContain('1. `a`\n2. `b`、`c`\n')
    expect(plan).not.toContain('**分支**')
    expect(plan).not.toContain('VERDICT')
  })

  it('分支：VERDICT 去重按码位序升序；混用时省略无条件边；单条条件出边也要求判定', () => {
    const dedup = planFor(
      doc(
        [n('a', 'A'), n('b', 'B'), n('c', 'C'), n('d', 'D')],
        [edge('a', 'b', 'zeta'), edge('a', 'c', 'alpha'), edge('a', 'd', 'zeta')],
      ),
    )
    expect(dedup).toContain('`VERDICT: alpha` 或 `VERDICT: zeta`')

    const mixed = planFor(
      doc([n('a', 'A'), n('b', 'B'), n('c', 'C')], [edge('a', 'b', 'pass'), edge('a', 'c')]),
    )
    expect(mixed).toContain('`VERDICT: pass` → `b`')
    expect(mixed).not.toContain('→ `c`')

    const single = planFor(doc([n('a', 'A'), n('b', 'B')], [edge('a', 'b', 'pass')]))
    expect(single).toContain('`VERDICT: pass` → `b`')
    expect(single).not.toContain(' 或 ')
  })

  it('自然语言条件：表标「满足条件时」、分支/出口用「…」、不编 VERDICT', () => {
    const long = '测试全部通过，且没有新增 lint 警告，并且 `CHANGELOG` 已更新'
    const plan = planFor(
      doc(
        [n('check', '检查'), n('ship', '发布'), n('rework', '返工', { output: 'rework.md' })],
        [edge('check', 'ship', long), edge('check', 'rework', 'fail'), edge('rework', 'check')],
      ),
    )
    expect(tableRow(plan, 'ship')).toContain('check（满足条件时）')
    expect(plan).toContain(`「${long}」 → \`ship\``)
    expect(plan).toContain('`VERDICT: fail` → `rework`')
    expect(plan).toContain('`VERDICT: fail`')
    expect(plan).not.toContain(`VERDICT: ${long}`)
    expect(plan).toContain(`直到 \`check\` 完成后「${long}」成立时走 \`ship\`，离开循环`)

    const single = planFor(doc([n('a', 'x'), n('b', 'y')], [edge('a', 'b', '用户确认了方案')]))
    expect(single).toContain('「用户确认了方案」')
    expect(single).toContain('`b`')
  })

  it('循环渲染：按批次序串联、自环、多出口、无出口警告与去重', () => {
    const batchOrdered = planFor(
      doc(
        [n('a', 'A'), n('m', 'M'), n('z', 'Z')],
        [edge('m', 'a'), edge('a', 'z'), edge('z', 'm')],
      ),
    )
    expect(batchOrdered).toContain('- `a` → `z` → `m` → `a`：')

    const selfLoop = planFor(
      doc([n('a', 'A'), n('b', 'B')], [edge('a', 'a'), edge('a', 'b', 'done')]),
    )
    expect(selfLoop).toContain('- `a` → `a`：')
    expect(selfLoop).toContain('`b`')

    const multiExit = planFor(
      doc(
        [n('a', 'A'), n('b', 'B'), n('out', 'OUT')],
        [edge('a', 'b'), edge('b', 'a'), edge('a', 'out', 'done'), edge('b', 'out', 'skip')],
      ),
    )
    expect(multiExit).toContain('`a` 给出 `VERDICT: done` 时走 `out`')
    expect(multiExit).toContain('`b` 给出 `VERDICT: skip` 时走 `out`')

    const exitlessDoc = doc([n('a', 'A'), n('b', 'B')], [edge('a', 'b'), edge('b', 'a')])
    const exitless = planFor(exitlessDoc)
    expect(exitless).toContain('**没有出口**')
    expect(exitless).not.toContain('离开循环')
    expect(exitless).toContain('## 注意事项')

    const callerProblems: ValidationProblem[] = [
      { level: 'warning', code: 'loop_without_exit', message: '循环没有出口（来自校验器）' },
    ]
    const deduped = planFor(exitlessDoc, {}, { problems: callerProblems })
    expect(deduped).toContain('- 循环没有出口（来自校验器）')
    expect(deduped).not.toContain('自环同理')
  })
})

describe('资源、交接、元数据与校验阻断', () => {
  it('资源总览、约定条件出现（产出/更新/只读）与空资源省略', () => {
    const multiDoc = doc(
      [
        n('scan', 'S', {
          output: [{ path: 'scan.md', rule: '列出可疑点' }, { path: 'risk.json' }],
        }),
        n('fix', 'F'),
      ],
      [edge('scan', 'fix'), { ...edge('fix', 'file-scan.md'), data: { update: true } }],
    )
    const multiPlan = planFor(multiDoc)
    expect(tableRow(multiPlan, 'scan')).toContain('file-scan.md、file-risk.json')
    expect(multiPlan).toContain('- `file-risk.json`：文件 `risk.json`')
    expect(multiPlan).toContain('- `file-scan.md`：文件 `scan.md`')
    expect(multiPlan).not.toContain('列出可疑点')
    expect(multiPlan).toContain('**产出**')
    expect(multiPlan).toContain('**更新**')

    const producedOnly = planFor(
      doc([n('a', 'A', { output: 'a.md' }), n('b', 'B')], [edge('a', 'b')]),
    )
    expect(producedOnly).toContain('**产出**')
    expect(producedOnly).not.toContain('**更新**')

    const sharedDoc = doc([n('a', 'A')], [])
    sharedDoc.nodes.push({
      id: 'ref',
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { items: [{ kind: 'file', value: 'ref.md' }] },
    })
    const readOnly = planFor(sharedDoc)
    expect(readOnly).toContain('- `ref`（交给所有步骤）：文件 `ref.md`')
    expect(readOnly).not.toContain('**产出**')
    expect(readOnly).not.toContain('**更新**')

    const emptyRes = doc([n('a', 'A')], [])
    emptyRes.nodes.push({
      id: 'file-x',
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { items: [] },
    })
    expect(planFor(emptyRes)).not.toContain('## 资源')
  })

  it('交接例外（note 与 false），普通/单步图不列「流程」交接清单', () => {
    const fix = edge('review', 'fix', 'fail')
    fix.data = { when: 'fail', handoff: { note: '逐条修复，\n修好的打钩' } }
    const silent = edge('fix', 'verify')
    silent.data = { handoff: false }
    const brief = edge('verify', 'ship')
    brief.data = { handoff: { note: '只看结论' } }
    const plan = planFor(
      doc(
        [n('review', 'R'), n('fix', 'F'), n('verify', 'V'), n('ship', 'S')],
        [fix, silent, brief, edge('fix', 'review')],
      ),
    )
    const flow = plan.slice(plan.indexOf('## 流程'))
    expect(flow).toContain('**交接**')
    expect(flow).toContain('  > 逐条修复，\n  > 修好的打钩')
    expect(flow).toContain('`fix` → `verify`：只管先后，不交执行结果')
    expect(flow).toContain('`verify` → `ship`：交执行结果，并附上交接说明：只看结论')

    const plain = planFor(doc([n('a', 'A'), n('b', 'B')], [edge('a', 'b')]))
    expect(plain.match(/\*\*交接\*\*/gu)).toHaveLength(1)
    expect(planFor(doc([n('a', 'A')], []))).not.toContain('**交接**')
  })

  it('goal / cwd / instance 渲染与缺省', () => {
    const missing = planFor(doc([n('a', 'A')], []))
    expect(missing).not.toContain('**目标**')
    expect(missing).toContain('未指定')
    expect(missing).toContain('## 开始之前')

    const given = planFor(doc([n('a', 'A')], []), {
      goal: '把活干完',
      cwd: String.raw`D:\work\ws`,
      instance: '20261002-143012-a3f9',
    })
    expect(given).toContain('- **目标**：把活干完')
    expect(given).toContain(`- **工作区**：\`${String.raw`D:\work\ws`}\``)
    expect(given).toContain('- **工作流实例**：`20261002-143012-a3f9`')
    expect(given).not.toContain('未指定')
  })

  it('注意事项仅收 warning 并去重（hint 排除），compile 问题阻塞派发版与整卷版', () => {
    const document = doc([n('a', 'A'), n('b', 'B')], [edge('a', 'b')])
    const dup: ValidationProblem = {
      level: 'warning',
      code: 'shared_output',
      message: '同一个产出被两处写',
    }
    const hint: ValidationProblem = { level: 'hint', code: 'resource_order', message: '仅提示' }
    const withWarn = planFor(document, {}, { problems: [hint, dup, dup] })
    expect(withWarn).toContain('## 注意事项')
    expect(withWarn).not.toContain('仅提示')
    expect(withWarn.split('- 同一个产出被两处写')).toHaveLength(2)
    expect(planFor(document, {}, { problems: [hint] })).not.toContain('## 注意事项')

    const missingPrompt = doc([n('a', 'A'), node('b')], [edge('a', 'b')])
    expect(buildPlan(factsOf(missingPrompt), analyzeGraph(missingPrompt))).toMatchObject({
      plan: '',
      problems: [{ level: 'compile', code: 'prompt_empty', node: 'b' }],
    })
    expect(buildFullText(factsOf(missingPrompt), analyzeGraph(missingPrompt))).toBe('')

    const empty = doc([], [])
    expect(buildPlan(factsOf(empty), analyzeGraph(empty))).toMatchObject({
      plan: '',
      problems: [{ level: 'compile', code: 'no_nodes' }],
    })

    const callerCompile = buildPlan(
      factsOf(doc([n('a', 'A')], [])),
      analyzeGraph(doc([n('a', 'A')], [])),
      {
        problems: [
          { level: 'compile', code: 'too_many_nodes', message: '超限' },
          { level: 'warning', code: 'shared_output', message: '忽略' },
        ],
      },
    )
    expect(callerCompile.plan).toBe('')
    expect(callerCompile.problems).toEqual([
      { level: 'compile', code: 'too_many_nodes', message: '超限' },
    ])
  })
})

describe('确定性、整卷版与设置开关', () => {
  it('确定性与 planId：与数组输入顺序无关，内容与设置变化均改变 8 位十六进制 planId', () => {
    const forward = doc([n('a', 'A'), n('b', 'B'), n('c', 'C')], [edge('a', 'b'), edge('b', 'c')])
    const reversed = doc([n('c', 'C'), n('b', 'B'), n('a', 'A')], [edge('b', 'c'), edge('a', 'b')])
    expect(planFor(reversed)).toBe(planFor(forward))

    const g = goldenDocument()
    const changed = doc(
      g.nodes.map((item) => (item.id === 'scan' ? n('scan', '换过的正文') : item)),
      g.edges,
    )
    expect(planIdOf(g)).toMatch(/^[0-9a-f]{8}$/)
    expect(planIdOf(g)).toBe(planIdOf(goldenDocument()))
    expect(planIdOf(g)).not.toBe(planIdOf(changed))
    expect(planIdOf(forward)).not.toBe(planIdOf({ ...forward, settings: { mode: 'team' } }))
    expect(planIdOf(forward)).not.toBe(planIdOf({ ...forward, settings: { reuse: 'fresh' } }))
  })

  it('整卷版 vs 派发版：末尾追加按执行序的「步骤正文」，去掉任务描述列与 .dispatch 路径', () => {
    const facts = goldenFacts()
    const analysis = analyzeGraph(facts.document)
    const dispatch = buildPlan(facts, analysis).plan
    const full = buildFullText(facts, analysis)

    expect(sectionHeadings(full)).toEqual([...sectionHeadings(dispatch), '## 步骤正文'])
    expect(full.endsWith('\n') && !full.endsWith('\n\n')).toBe(true)
    expect(dispatch).toContain('.dispatch')
    expect(full).not.toContain('.dispatch')
    expect(full).toContain('| 步骤 | 前置 | 读取 | 写入 |\n')
    expect(full).not.toContain('任务描述 |')
    for (const item of facts.document.nodes.filter(isStep))
      expect(full).toContain(item.data.prompt ?? '')
    expect(full.indexOf('### 扫描（scan）')).toBeLessThan(
      full.indexOf('### 认证审查（auth-review）'),
    )
    expect(full.indexOf('### 认证审查（auth-review）')).toBeLessThan(
      full.indexOf('### 修复（fix-auth）'),
    )
  })

  it('outputRoot：相对、Windows 绝对路径规范化与未配置默认值', () => {
    const nodes = [
      n('scan', '扫', {
        output: [{ path: 'scan.md', rule: '列出可疑点' }, { path: './data/risk.json' }],
      }),
      n('fix', '修', { output: 'fix.md' }),
    ]
    const rel = planFor({
      ...doc(nodes, [edge('scan', 'fix')]),
      settings: { outputRoot: 'artifacts/run' },
    })
    expect(rel).toContain('`artifacts/run`')
    expect(rel).toContain('`artifacts/run/scan.md`')
    expect(rel).toContain('`artifacts/run/data/risk.json`')

    const abs = planFor({
      ...doc(nodes, [edge('scan', 'fix')]),
      settings: { outputRoot: 'D:\\work\\out\\\\' },
    })
    expect(abs).toContain('`D:/work/out`')
    expect(abs).toContain('`D:/work/out/fix.md`')
    expect(abs).not.toMatch(/out\/\/|out[^/]fix/u)

    const plain = planFor(doc(nodes, [edge('scan', 'fix')]))
    expect(plain).not.toContain('产出根目录')
    expect(plain).toContain('`data/risk.json`')
  })

  it('mode / reuse / setGoal 行为开关', () => {
    const base = doc([n('a', 'x'), n('b', 'y')], [edge('a', 'b')])
    expect(planFor({ ...base, settings: { mode: 'subagent' } })).toContain('`subagent`')
    const team = planFor({ ...base, settings: { mode: 'team' } })
    for (const tool of ['`subagent`', '`wait_agent`', '`team_task_create`'])
      expect(team).toContain(tool)
    expect(team).toContain('智能体团队协作')
    // DSH 0.4 没有 workflow 工具了，「自动」不能再叫模型用它。
    expect(planFor(base)).toContain('不限定')
    expect(planFor(base)).not.toContain('workflow 工具')

    expect(planFor({ ...base, settings: { mode: 'subagent' } })).not.toContain('复用执行者')
    expect(planFor({ ...base, settings: { mode: 'subagent', reuse: 'reuse' } })).toContain(
      '`send_message`',
    )
    expect(planFor({ ...base, settings: { reuse: 'reuse' } })).toContain('复用执行者')
    expect(planFor({ ...base, settings: { mode: 'serial', reuse: 'reuse' } })).not.toContain(
      '复用执行者',
    )
    expect(planFor({ ...base, settings: { mode: 'team', reuse: 'fresh' } })).toContain('每次新建')

    const noGoal = planFor({ ...base, settings: { setGoal: false } }, { cwd: 'D:/ws' })
    expect(noGoal).not.toContain('create_goal')
    expect(noGoal).not.toContain('## 开始之前')
  })
})

describe('任务描述（buildTaskTexts）', () => {
  function tasksFor(document: WorkflowDocument): Map<string, string> {
    return buildTaskTexts(factsOf(document), analyzeGraph(document))
  }

  function resource(id: string, items: ResourceItem[], label?: string): WorkflowNode {
    return {
      id,
      type: RESOURCE_TYPE,
      position: { x: 0, y: 0 },
      data: { ...(label === undefined ? {} : { label }), items },
    }
  }

  it('标题、前置/之后（含条件与回边）与仅在判定步骤末尾附回复要求', () => {
    const tasks = tasksFor(
      doc([n('a', '做 A\n', { label: '甲' }), n('b', '做 B')], [edge('a', 'b')]),
    )
    expect(tasks.get('a')).toContain('# 甲（a）')
    expect(tasks.get('a')).toContain('做 A')
    expect(tasks.get('a')).not.toContain('---')
    expect(tasks.get('a')).not.toContain('## 回复')

    const goldenTasks = tasksFor(goldenDocument())
    const auth = goldenTasks.get('auth-review') ?? ''
    expect(auth).toContain('`scan`、`fix-auth`（循环回来时）')
    expect(auth).toContain('`fix-auth`（`VERDICT: fail` 时）、`report`（`VERDICT: pass` 时）')
    expect(auth).toContain('\n## 回复\n回复的最后一行写 `VERDICT: fail` 或 `VERDICT: pass`。\n')
    expect(goldenTasks.get('fix-auth')).toContain('`auth-review`（回到循环开头）')
    expect(goldenTasks.get('scan')).not.toContain('## 回复')
  })

  it('通用约定与这一步的资源（按产出→更新→读取排列、outputRoot、多行引用说明）', () => {
    const note = '§0 现状：就地改写\n§1 记录：每轮一行'
    const document = doc(
      [n('judge', '验收这一轮。\n'), n('report', '写报告')],
      [
        edge('judge', 'report'),
        edge('judge', 'out'),
        { ...edge('judge', 'ledger'), data: { update: true } },
        edge('spec', 'judge'),
      ],
    )
    document.nodes.push(
      resource('out', [{ kind: 'file', value: 'judge.md', note: '≤ 80 行' }]),
      resource('ledger', [{ kind: 'file', value: 'docs/LEDGER.md', note }], '台账'),
      resource('spec', [{ kind: 'url', value: 'https://example.com/spec' }]),
      resource('rules', [{ kind: 'text', value: '禁止 sleep\n只用落盘文件交接' }], '纪律'),
    )
    document.settings = { outputRoot: 'runs/7/out' }

    const judge = tasksFor(document).get('judge') ?? ''
    expect(judge).toContain('## 通用约定')
    expect(judge).toContain('### `rules`（纪律）\n\n> 禁止 sleep\n> 只用落盘文件交接')
    expect(judge).toContain('### 产出 `out`\n\n文件：`runs/7/out/judge.md`。说明：≤ 80 行')
    expect(judge).toContain(
      '### 更新 `ledger`（台账）\n\n文件：`runs/7/out/docs/LEDGER.md`。说明：\n\n> §0 现状：就地改写\n> §1 记录：每轮一行',
    )
    expect(judge).toContain('### 读取 `spec`\n\n网址：https://example.com/spec')
    expect(judge.indexOf('### 产出 `out`')).toBeLessThan(judge.indexOf('### 更新 `ledger`'))
    expect(judge.indexOf('### 更新 `ledger`')).toBeLessThan(judge.indexOf('### 读取 `spec`'))

    const report = tasksFor(document).get('report') ?? ''
    expect(report).toContain('### `rules`（纪律）')
    expect(report).not.toContain('**产出**')
    expect(report).not.toContain('**更新**')

    expect(planFor(document)).not.toContain('§0 现状')
    expect(buildFullText(factsOf(document), analyzeGraph(document))).toContain(
      '  > §0 现状：就地改写\n  > §1 记录：每轮一行',
    )
  })

  it('循环后置写者与分支可选写者的只读提醒（必经上游与环外下游不提示）', () => {
    const loopDoc = doc(
      [n('collect', '采集'), n('draft', '写草稿'), n('judge', '验收'), n('html', '出页面')],
      [
        edge('collect', 'draft'),
        edge('draft', 'judge'),
        edge('judge', 'draft', 'fail'),
        edge('judge', 'html', 'pass'),
        edge('judge', 'verify'),
        edge('verify', 'draft'),
        edge('verify', 'html'),
        edge('collect', 'commits'),
        edge('commits', 'draft'),
      ],
    )
    loopDoc.nodes.push(
      resource('verify', [{ kind: 'file', value: 'verify.md' }]),
      resource('commits', [{ kind: 'file', value: 'commits.md' }]),
    )
    const loopTasks = tasksFor(loopDoc)
    expect(loopTasks.get('draft')).toContain(
      '### 读取 `verify`\n\n写它的 `judge` 在循环里排在这一步之后',
    )
    expect(loopTasks.get('draft')).not.toContain('### 读取 `commits`\n\n写它的')
    expect(loopTasks.get('html')).toContain('### 读取 `verify`\n\n文件：')

    const branchDoc = doc(
      [n('run', '跑'), n('fix', '修'), n('report', '报告')],
      [
        edge('run', 'report', 'pass'),
        edge('run', 'fix', 'fail'),
        edge('fix', 'report'),
        edge('fix', 'fixed'),
        edge('run', 'ran'),
        edge('fixed', 'report'),
        edge('ran', 'report'),
      ],
    )
    branchDoc.nodes.push(
      resource('fixed', [{ kind: 'file', value: 'fix.md' }]),
      resource('ran', [{ kind: 'file', value: 'run.md' }]),
    )
    const report = tasksFor(branchDoc).get('report') ?? ''
    expect(report).toContain('### 读取 `fixed`\n\n写它的 `fix` 只在部分分支上执行')
    expect(report).toContain('### 读取 `ran`\n\n文件：')
  })

  it('外部文件夹产出与更新安全提示（outputRoot 内文件夹与普通文件不附）', () => {
    const outDoc = doc(
      [n('fetch', '抓档案'), n('write', '写报告')],
      [edge('fetch', 'write'), edge('fetch', 'archive'), edge('write', 'report')],
    )
    outDoc.nodes.push(
      resource('archive', [{ kind: 'folder', value: 'D:/repo/docs/issue' }]),
      resource('report', [{ kind: 'file', value: 'report.md' }]),
    )
    expect(tasksFor(outDoc).get('fetch')).toContain('**产出到文件夹**')
    expect(tasksFor(outDoc).get('write')).not.toContain('**产出到文件夹**')
    expect(planFor(outDoc)).toContain('**产出到文件夹**')

    const inside = doc([n('shoot', '截图')], [edge('shoot', 'shots')])
    inside.nodes.push(resource('shots', [{ kind: 'folder', value: 'screenshots/' }]))
    inside.settings = { outputRoot: 'runs/7/out' }
    expect(tasksFor(inside).get('shoot')).not.toContain('**产出到文件夹**')
    expect(planFor(inside)).not.toContain('**产出到文件夹**')

    const updDoc = doc(
      [n('publish', '落库'), n('log', '记账')],
      [
        edge('publish', 'log'),
        { ...edge('publish', 'notes'), data: { update: true } },
        { ...edge('log', 'ledger'), data: { update: true } },
      ],
    )
    updDoc.nodes.push(
      resource('notes', [{ kind: 'folder', value: 'D:/repo/docs/release-notes' }]),
      resource('ledger', [{ kind: 'file', value: 'LEDGER.md' }]),
    )
    expect(tasksFor(updDoc).get('publish')).toContain('**更新文件夹**')
    expect(tasksFor(updDoc).get('log')).not.toContain('**更新文件夹**')
    expect(planFor(updDoc)).toContain('**更新文件夹**')
  })
})
