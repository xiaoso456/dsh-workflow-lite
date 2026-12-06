/**
 * `specruneTask`：订阅任务、建一次派生实例、每轮按 step/phase 推进状态（同 phase 内也推进）、
 * 实例只在内存里。
 */

import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskFact } from '../../src/host/deriveGraph.ts'
import type { FollowTask } from '../../src/host/followTasks.ts'
import { DerivedRuns, derivedId } from '../../src/host/runs/derived.ts'
import {
  ensureDerived,
  followPatch,
  registerSpecruneFollow,
  type SpecruneTaskServiceLike,
} from '../../src/host/specruneTask.ts'
import type { WorkflowStep } from '../../src/host/workflowSteps.ts'
import { clearSessionCache } from '../../src/host/workflowSteps.ts'
import { isStep } from '../../src/shared/model.ts'
import type { StepNode } from '../../src/shared/types.ts'

const taskFact = (overrides: Partial<TaskFact> = {}): TaskFact => ({
  taskRef: '.specrune/tasks/12-01-demo',
  taskDir: '/repo/.specrune/tasks/12-01-demo',
  repoRoot: '/repo',
  title: '演示任务',
  status: 'in_progress',
  phase: 'execute',
  stale: false,
  ...overrides,
})

const followTask = (overrides: Partial<FollowTask> = {}): FollowTask => ({
  name: '演示任务',
  fact: taskFact(),
  steps: [
    { id: '1.0', title: 'Create task' },
    { id: '1.1', title: '需求' },
    { id: '1.2', title: '研究' },
    { id: '2.1', title: '实施' },
  ],
  nodeCount: 4,
  updatedAt: 0,
  archived: false,
  workspace: '/repo',
  ...overrides,
})

/** 真实的 14 个 SpecRune 步骤（`.specrune/workflow.md` 的顺序）。 */
const SPECRUNE_STEPS: FollowTask['steps'] = [
  { id: '1.0', title: 'Create task' },
  { id: '1.1', title: 'Requirement exploration' },
  { id: '1.2', title: 'Research' },
  { id: '1.3', title: 'Configure context' },
  { id: '1.4', title: 'Activate task' },
  { id: '1.5', title: 'Completion criteria' },
  { id: '2.1', title: 'Implement' },
  { id: '2.2', title: 'Review — fresh check' },
  { id: '2.3', title: 'Fix findings and re-review' },
  { id: '2.4', title: 'Rollback' },
  { id: '3.1', title: 'Debug retrospective' },
  { id: '3.2', title: 'Spec update' },
  { id: '3.3', title: 'Commit changes' },
  { id: '3.4', title: 'Wrap-up reminder' },
]

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** 把一次任务变化喂给订阅者（`*` 通配，会话 id 一起给）。 */
const fire = (
  env: { service: { listeners: ((task: TaskFact | null, sessionId: string) => void)[] } },
  task: TaskFact | null,
  sessionId = 'session-a',
  options: { keepCache?: boolean } = {},
): void => {
  const listener = env.service.listeners[0]
  if (listener === undefined) throw new Error('没有订阅者')
  // 测试的 mock 每次 fire 换新事件：清会话缓存，模拟「下一轮读到新日志」。
  // `keepCache` 保留缓存——TTL 类用例要它，否则清缓存会让任何 TTL 都「重读」，变异锁不住。
  if (options.keepCache !== true) clearSessionCache()
  listener(task, sessionId)
}

/** 只取每个步骤的状态（round / 时间戳不参与断言）。 */
const nodesOf = (derived: DerivedRuns, workflow: string): Record<string, string> => {
  const view = derived.view(derivedId(workflow))
  const nodes = view?.state?.nodes ?? {}
  return Object.fromEntries(Object.entries(nodes).map(([id, node]) => [id, node.status]))
}

beforeEach(() => {
  clearSessionCache()
})

/**
 * 不变量：派生实例的时间序列必须满足这五条（见 `.specrune/spec/plugins/workflow-lite-bridge.md` 的
 * 「派生实例的时间契约」）。它们描述的是**类**的性质——新增一种病态输入只需调一次这个助手，
 * 不用重写断言。失败信息带上是哪条、哪一步。
 */
const expectInvariants = (
  nodes: Record<string, { at?: number; from?: number } | undefined>,
  ids: readonly string[],
  input: {
    label: string
    /** 输入里**有效**的事件时间范围（乱序/倒回的那些值不算）。 */
    min?: number
    max?: number
  },
): void => {
  const { label, min, max } = input
  let prevAt: number | undefined
  let checked = 0
  for (const [index, id] of ids.entries()) {
    const node = nodes[id]
    if (node?.at === undefined) continue
    checked += 1
    const at = node.at
    const from = node.from ?? at
    // 3. 区间非负：永远不会画出负宽度的条。
    expect(at - from, `${label} · 第 ${index} 步 ${id} 违反「区间非负」`).toBeGreaterThanOrEqual(0)
    // 4. 有界：只落在输入里**有效**的事件时间范围内（串错的值不许出现在输出里）。
    if (min !== undefined) {
      expect(from, `${label} · 第 ${index} 步 ${id} 违反「有界（下界）」`).toBeGreaterThanOrEqual(
        min,
      )
    }
    if (max !== undefined) {
      expect(at, `${label} · 第 ${index} 步 ${id} 违反「有界（上界）」`).toBeLessThanOrEqual(max)
    }
    if (prevAt !== undefined) {
      // 1. 单调：at 不减。
      expect(at, `${label} · 第 ${index} 步 ${id} 违反「单调」`).toBeGreaterThanOrEqual(prevAt)
      // 2. 不倒回 + 首尾相接：这一步的起点**就是**上一步的终点（区间不重叠也不留空）。
      //    只断言 `>=` 会漏掉「起点改回自己终点」的退化（`from = at` 时 `>=` 仍成立）。
      expect(from, `${label} · 第 ${index} 步 ${id} 违反「首尾相接」`).toBe(prevAt)
    }
    prevAt = at
  }
  // 5. 不丢时间：输入里只要有有效事件时间，**每一步都要有** at（没时间的步骤由前一步兜底成零宽）。
  //    少了任何一步的 at，`apply` 会回退 `now`——实例的「建立」又变成打开 app 的时刻。
  expect(checked, `${label} · 有的步骤丢了时间（应零宽兜底，不是缺 at）`).toBe(ids.length)
}

describe('followPatch 的时间不变量', () => {
  const make = (id: string, at?: number): WorkflowStep & { at?: number } => ({
    id,
    title: id,
    ...(at === undefined ? {} : { at }),
  })

  const cases: {
    label: string
    steps: (WorkflowStep & { at?: number })[]
    /** 输入里**有效**的事件时间范围（串错的那些值不算）。 */
    min: number
    max: number
  }[] = [
    // 7000 晚于后面的 3000：串错的值，不算有效范围。
    {
      label: '乱序（at 晚于后面）',
      steps: [make('1.0', 1000), make('1.1', 7000), make('1.3', 3000)],
      min: 1000,
      max: 3000,
    },
    // 3.1 的 3000 早于前面的 5000：倒回。
    {
      label: '倒回（at 早于前面）',
      steps: [
        make('1.0', 1000),
        make('2.2', 5000),
        make('2.4', 6000),
        make('3.1', 3000),
        make('3.3', 9000),
      ],
      min: 1000,
      max: 9000,
    },
    // 中间两步没有 at。
    {
      label: '缺时间（中间步骤没有 at）',
      steps: [make('1.0', 1000), make('1.5'), make('2.1'), make('3.3', 4000)],
      min: 1000,
      max: 4000,
    },
    {
      label: '同刻（多步 at 相同）',
      steps: [make('1.0', 1000), make('1.3', 1000), make('1.4', 1000)],
      min: 1000,
      max: 1000,
    },
    // 第一步就串错了（7000 晚于后面的 3000）：第一步没有「前一步」可退，必须退到后面最近的。
    {
      label: '首步串错（第一步 at 晚于后面）',
      steps: [make('1.0', 7000), make('1.3', 3000)],
      min: 3000,
      max: 3000,
    },
    {
      label: '回环（2.3 晚于 2.1）',
      steps: [make('2.1', 1000), make('2.2', 2000), make('2.3', 5000)],
      min: 1000,
      max: 5000,
    },
    { label: '单步', steps: [make('1.0', 1000)], min: 1000, max: 1000 },
  ]

  it.each(cases)(
    '$label：满足不变量（单调 / 不倒回 / 区间非负 / 有界）',
    ({ label, steps, min, max }) => {
      const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
      if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
      expectInvariants(
        patch.nodes,
        steps.map((step) => step.id),
        { label, min, max },
      )
    },
  )

  it('全空（一个 at 都没有）：patch 不带 at，交给 apply 回退（不在这里编时间）', () => {
    const steps = [make('1.0'), make('2.1')]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    for (const id of ['1.0', '2.1']) {
      expect(patch.nodes[id]?.at, `${id} 全空时不该带 at`).toBeUndefined()
    }
  })
})

describe('followPatch', () => {
  it('有 step：之前的 done、当前 running', () => {
    const patch = followPatch(followTask(), { phase: 'execute' }, '1.2')
    expect(patch).toEqual({
      status: 'running',
      nodes: { '1.0': { status: 'done' }, '1.1': { status: 'done' }, '1.2': { status: 'running' } },
    })
  })

  it('没有 step：按 phase 落到该阶段第一个步骤；plan 跳过 1.0', () => {
    const execute = followPatch(followTask(), { phase: 'execute' }, null)
    expect(execute?.nodes?.['2.1']).toEqual({ status: 'running' })
    const plan = followPatch(followTask(), { phase: 'plan' }, null)
    expect(plan?.nodes?.['1.0']).toEqual({ status: 'done' })
    expect(plan?.nodes?.['1.1']).toEqual({ status: 'running' })
  })

  it('step 不在步骤表里时退回 phase', () => {
    const patch = followPatch(followTask(), { phase: 'execute' }, '9.9')
    expect(patch?.nodes?.['2.1']).toEqual({ status: 'running' })
  })

  it('任务完成：整张图 done + 整体 done', () => {
    const patch = followPatch(followTask(), { phase: 'finish' }, '2.1')
    expect(patch).toEqual({
      status: 'done',
      nodes: {
        '1.0': { status: 'done' },
        '1.1': { status: 'done' },
        '1.2': { status: 'done' },
        '2.1': { status: 'done' },
      },
    })
  })

  it('没有步骤时：完成回 done，否则不标（null）', () => {
    expect(followPatch(followTask({ steps: [] }), { phase: 'execute' }, null)).toBeNull()
    expect(followPatch(followTask({ steps: [] }), { phase: 'finish' }, null)).toEqual({
      status: 'done',
    })
  })

  it('推断步骤（1.5）用前一步的时刻（零宽），不被摊出一段假区间', () => {
    const steps = [
      { id: '1.4', title: '激活', at: 1000 },
      { id: '1.5', title: '推断', inferred: true as const },
      { id: '2.1', title: '实现', at: 5000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 1.5 从没真跑过：时间 = 前一步（1.4 的 1000），零宽——不是 1.4→2.1 那段 4 秒的假区间。
    expect(nodes['1.5']).toMatchObject({ status: 'done', at: 1000, from: 1000 })
    // 2.1 自己的 at 不受影响。
    expect(nodes['2.1']).toMatchObject({ status: 'done', at: 5000, from: 1000 })
  })

  it('中间步骤没有 at：用前一步的时刻（零宽），不夹出假区间（R1-1/R1-2）', () => {
    const steps = [
      { id: '1.0', title: '创建', at: 1000 },
      { id: '1.5', title: '推断' },
      { id: '2.1', title: '实现', at: 3000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 1.5 没有 at：用前一步（1000），零宽——不再拿后面最近的 3000 夹出 2000ms 的假区间。
    expect(nodes['1.5']).toMatchObject({ status: 'done', at: 1000, from: 1000 })
    // 2.1 有自己的 at：from 用前一个**有时间的**步骤（1.0 的 1000，不是 1.5 的空）。
    expect(nodes['2.1']).toMatchObject({ status: 'done', at: 3000, from: 1000 })
    // 1.0 首步：from = at（零宽，design 内）。
    expect(nodes['1.0']).toMatchObject({ status: 'done', at: 1000, from: 1000 })
  })

  it('第一步没有有效时间：退到后面最近的（零宽），不是空（R1-2）', () => {
    // 1.0 的 7000 晚于后面的 1.3（3000）→ 无效。第一步没有 cursor 可退，退到 nextOwn（3000）。
    const steps = [
      { id: '1.0', title: '创建', at: 7000 },
      { id: '1.3', title: '上下文', at: 3000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 退到 3000（零宽）。返回 `{}` 会让 `apply` 回退 `now`，实例的「建立」又显示成打开 app 的时刻。
    expect(nodes['1.0']).toMatchObject({ at: 3000, from: 3000 })
    expect(nodes['1.3']).toMatchObject({ at: 3000, from: 3000 })
  })

  it('own 早于前一步的有效时间：被 cursor 挡住（不是 nextOwn），零宽（R1-1）', () => {
    // 3.1 的 3000 **早于**前面 2.4 的有效时间 5000，但**晚于**链尾 3.3 的 9000——
    // 只有 cursor 校验能挡住它（单靠 nextOwn 会放行成倒序）。
    const steps = [
      { id: '1.0', title: '创建', at: 1000 },
      { id: '2.2', title: '审查', at: 5000 },
      { id: '2.4', title: '回滚', at: 6000 },
      { id: '3.1', title: '更新规范', at: 3000 },
      { id: '3.3', title: '提交', at: 9000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 2.2 有效（1000→5000）；2.4 的 6000 晚于后面的 3.1（3000）→ 无效，停在 5000。
    expect(nodes['2.2']).toMatchObject({ at: 5000, from: 1000 })
    expect(nodes['2.4']).toMatchObject({ at: 5000, from: 5000 })
    // 3.1 的 3000 < cursor(5000) → 无效，停在 5000（不是 3000，那会倒序）。
    expect(nodes['3.1']).toMatchObject({ at: 5000, from: 5000 })
    // 3.3 的 9000 有效。
    expect(nodes['3.3']).toMatchObject({ at: 9000, from: 5000 })
    // 位置从不倒回。
    const list = ['1.0', '2.2', '2.4', '3.1', '3.3'].map((id) => nodes[id]?.at ?? 0)
    expect(list).toEqual([1000, 5000, 5000, 5000, 9000])
  })

  it('步骤时间按顺序预计算：位置不倒回，也不拿另一个无效步骤的时间（R1）', () => {
    // 历史任务的 at 三处来源互相矛盾：2.2 的时间晚于后面的 3.3，2.3 无时间。
    const steps = [
      { id: '1.3', title: '上下文', at: 1000 },
      { id: '2.2', title: '审查', at: 5000 },
      { id: '2.3', title: '修复' },
      { id: '3.3', title: '提交', at: 2000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 1.3 有效（1000）。
    expect(nodes['1.3']).toMatchObject({ at: 1000, from: 1000 })
    // 2.2 的 5000 晚于后面的 3.3（2000）→ 无效，零宽并停在前一步 1000（不是 5000）。
    expect(nodes['2.2']).toMatchObject({ at: 1000, from: 1000 })
    // 2.3 无时间 → 零宽在 1000（不是拿 2.2 的 5000）。
    expect(nodes['2.3']).toMatchObject({ at: 1000, from: 1000 })
    // 3.3 的 2000 有效 → 从 1000 到 2000。
    expect(nodes['3.3']).toMatchObject({ at: 2000, from: 1000 })
    // 位置从不倒回：每步的 at 不早于前一步。
    const list = ['1.3', '2.2', '2.3', '3.3'].map((id) => nodes[id]?.at ?? 0)
    expect(list).toEqual([1000, 1000, 1000, 2000])
  })

  it('at 晚于后面步骤（别的任务串进来的事件）：当它没有时间，零宽（R1）', () => {
    // 1.1 的事件时间（7000）晚于它后面的 1.3（3000）：那不是本任务的事件。
    const steps = [
      { id: '1.0', title: '创建', at: 1000 },
      { id: '1.1', title: '需求', at: 7000 },
      { id: '1.3', title: '上下文', at: 3000 },
    ]
    const patch = followPatch({ steps }, { phase: 'finish' }, null, true)
    if (patch?.nodes === undefined) throw new Error('应该有 patch.nodes')
    const nodes = patch.nodes
    // 1.1 零宽（用前一步 1000），不是 1000→7000 的 6 秒假区间。
    expect(nodes['1.1']).toMatchObject({ status: 'done', at: 1000, from: 1000 })
    expect(nodes['1.3']).toMatchObject({ status: 'done', at: 3000, from: 1000 })
  })

  it('按 follow.steps 顺序带事件时间：首步 from = at，次步 from = 上一步的 at', () => {
    const steps = [
      { id: '1.0', title: 'Create task', at: 1_000 },
      { id: '1.1', title: '需求', at: 2_000 },
      { id: '2.1', title: '实施', at: 3_000 },
    ]
    const patch = followPatch({ ...followTask(), steps }, { phase: 'execute' }, '1.1')
    expect(patch?.nodes).toEqual({
      '1.0': { status: 'done', at: 1_000, from: 1_000 },
      '1.1': { status: 'running', at: 2_000, from: 1_000 },
    })
  })

  it('任务完成（finish 分支）也按序带事件时间', () => {
    const steps = [
      { id: '1.0', title: 'Create task', at: 1_000 },
      { id: '2.1', title: '实施', at: 2_000 },
    ]
    const patch = followPatch({ ...followTask(), steps }, { phase: 'finish' }, '2.1')
    expect(patch).toEqual({
      status: 'done',
      nodes: {
        '1.0': { status: 'done', at: 1_000, from: 1_000 },
        '2.1': { status: 'done', at: 2_000, from: 1_000 },
      },
    })
  })
})

describe('registerSpecruneFollow', () => {
  const make = (
    options: {
      taskDir?: string
      followTaskDir?: string
      fired?: string[]
      steps?: FollowTask['steps']
      /** `task start` 插在哪个步骤之后（默认插在 1.4 之前；没有 1.4 时插在最前）。 */
      startAfter?: string
      /** 子代理会话：会话 id → 它跑过的 `--step`（`traceSession` 把它们报成 descendants）。 */
      children?: Record<string, string[]>
      /** 子代理最近的工具调用时间（epoch 毫秒）：窗口内 = 子代理活跃。 */
      activity?: Record<string, number>
      /** 子代理写的文件路径（`write` 工具）：用来测文件证据的时序（R1-6）。 */
      childWrites?: Record<string, string[]>
      /** 主会话派发的子代理工具名（插在 `task start` 之后）。 */
      dispatches?: string[]
      /** 投影缓存目录：给了才写投影（TTL 覆盖用例用）。 */
      dataDir?: string
    } = {},
  ) => {
    const derived = new DerivedRuns()
    const applySpy = vi.spyOn(derived, 'apply')
    const ensureSpy = vi.spyOn(derived, 'ensure')
    const task = followTask({
      ...(options.steps === undefined ? {} : { steps: options.steps }),
      ...(options.followTaskDir === undefined
        ? {}
        : { fact: taskFact({ taskDir: options.followTaskDir }) }),
    })
    let currentTask = task
    const port = {
      index: async () => ({
        tasks: [currentTask],
        byName: new Map([[currentTask.name, currentTask]]),
      }),
    }
    const warnings: string[] = []
    /** 会话里已经触发过的步骤（追加式：模拟同 phase 内推进）。 */
    const fired: string[] = [...(options.fired ?? ['1.1'])]
    /** 主会话事件缓存：`setStep` 会清空它，模拟「下一轮读到新事件」。 */
    let mainEvents: unknown[] | null = null
    const reads: number[] = []
    let injectNames: string[] = []
    let handler: ((inner: Context) => void) | undefined
    const ctx = {
      inject: (names: string[], cb: (inner: Context) => void) => {
        injectNames = names
        handler = cb
      },
    } as unknown as Context
    const effects: (() => void)[] = []
    type Listener = (task: TaskFact | null, sessionId: string) => void
    const listeners: Listener[] = []
    const service: SpecruneTaskServiceLike & { listeners: Listener[] } = {
      listeners,
      currentTask: async () => null,
      onTaskChange: (_sessionId: string, cb: Listener) => {
        listeners.push(cb)
        return () => {
          const at = listeners.indexOf(cb)
          if (at >= 0) listeners.splice(at, 1)
        }
      },
    }
    registerSpecruneFollow(ctx, {
      derived,
      follow: port,
      ...(options.dataDir === undefined ? {} : { dataDir: () => options.dataDir as string }),
      sessionQuery: () => {
        // 事件时间递增：P0-3 的「证据新旧」判定需要 at。
        let clock = 1000
        /** 主会话的事件只生成一次：多次 readSession 必须读到同一份（时间不能变）。 */
        const nextTime = (): number => {
          clock += 1000
          return clock
        }
        const call = (command: string): unknown => ({
          type: 'tool/call',
          time: nextTime(),
          data: { name: 'bash', arguments: JSON.stringify({ command }) },
        })
        return {
          readSession: async (id: string) => {
            reads.push(1)
            const childSteps = options.children?.[id]
            const activeAt = options.activity?.[id]
            const writes = options.childWrites?.[id]
            if (childSteps !== undefined || activeAt !== undefined || writes !== undefined) {
              const events: unknown[] = (childSteps ?? []).map((step) =>
                call(`specrune context --mode phase --step ${step}`),
              )
              for (const path of writes ?? []) {
                events.push({
                  type: 'tool/call',
                  time: Date.now() - 1000,
                  data: { name: 'write', arguments: JSON.stringify({ file_path: path }) },
                })
              }
              // 子代理干的活：窗口内有这条 tool/call 就算活跃。
              if (activeAt !== undefined) {
                events.push({
                  type: 'tool/call',
                  time: activeAt,
                  data: { name: 'bash', arguments: '{"command":"ls"}' },
                })
              }
              return events
            }
            // 真实工作流顺序（R1-1）：1.0 task create → 1.1/1.3 → 1.4 task start → 1.4/2.1 的 --step。
            // 没触发 1.4 时，执行阶段的步骤都在 task start 之后（task start 紧跟在 create 后面）。
            const at =
              options.startAfter === undefined
                ? fired.indexOf('1.4')
                : fired.indexOf(options.startAfter) + 1
            const before = at < 0 ? [] : fired.slice(0, at)
            const after = at < 0 ? fired : fired.slice(at)
            if (mainEvents !== null) return mainEvents
            mainEvents = [
              call('specrune task create --title 演示任务'),
              ...before.map((step) => call(`specrune context --mode phase --step ${step}`)),
              call('specrune task start 12-01-demo'),
              ...after.map((step) => call(`specrune context --mode phase --step ${step}`)),
              ...(options.dispatches ?? []).map((tool) => ({
                type: 'tool/call',
                time: nextTime(),
                data: { name: tool, arguments: JSON.stringify({ name: 'agent', prompt: '干活' }) },
              })),
            ]
            return mainEvents
          },
          traceSession: async () => ({
            descendants: [
              ...new Set([
                ...Object.keys(options.children ?? {}),
                ...Object.keys(options.activity ?? {}),
                ...Object.keys(options.childWrites ?? {}),
              ]),
            ].map((id) => ({
              session: { header: { id } },
              descendants: [],
            })),
          }),
        }
      },
      warn: (message) => warnings.push(message),
    })
    handler?.({
      get: (name: string) => (name === 'specrune-task' ? service : undefined),
      effect: (fn: () => () => void) => {
        effects.push(fn())
      },
    } as unknown as Context)
    return {
      derived,
      applySpy,
      ensureSpy,
      service,
      port,
      warnings,
      reads,
      injectNames,
      effects,
      setStep: (next: string | null) => {
        if (next === null) return
        fired.push(next)
        // 会话新增事件：下次 readSession 生成新的事件列表（TTL 用例要它）。
        mainEvents = null
      },
      setFollowTask: (next: FollowTask) => {
        currentTask = next
      },
    }
  }

  it('订阅 `*`（所有会话），只 inject 可选依赖', () => {
    const env = make()
    expect(env.injectNames).toEqual(['specrune-task'])
    expect(env.effects).toHaveLength(1)
  })

  it('任务出现：建一次内存实例并推进到当前步骤', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(true)
    expect(nodesOf(env.derived, '演示任务')['1.1']).toBe('running')
    // 每轮 apply 一次（`DerivedRuns.apply` 幂等：状态没变不推进 updatedAt / 不重复写流水）。
    expect(env.applySpy).toHaveBeenCalledTimes(1)

    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.applySpy).toHaveBeenCalledTimes(2)
    // 会话日志有 1 秒缓存：两轮各读一次（触发集合/当前步骤/子代理活跃共享同一份），
    // 不再每轮三次。
    expect(env.reads.length).toBe(2)
  })

  it('图只画已触发的步骤：触发集合变化时更新 document，实例复用', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    const before = env.derived.view(derivedId('演示任务'))
    // task create → 1.0 是命令信号：图里一并出现；1.4 不在夹具的步骤表里，被过滤掉。
    expect(before?.document.nodes.map((node) => node.id)).toEqual(['1.0', '1.1'])
    expect(env.ensureSpy).toHaveBeenCalledTimes(1)

    env.setStep('2.1')
    fire(env, taskFact())
    await flush()
    await flush()
    const after = env.derived.view(derivedId('演示任务'))
    expect(after?.document.nodes.map((node) => node.id)).toEqual(['1.0', '1.1', '2.1'])
    // 同一个实例：id 与创建时间都不变（只换 document）。
    expect(after?.summary.id).toBe(before?.summary.id)
    expect(after?.summary.createdAt).toBe(before?.summary.createdAt)
    expect(env.ensureSpy).toHaveBeenCalledTimes(2)
  })

  it('只触发 1.1/1.3/1.4/2.1 时只画这 4 步；触发 2.2 后实时出现（验收 1）', async () => {
    const env = make({
      fired: ['1.1', '1.3', '1.4', '2.1'],
      steps: [
        { id: '1.1', title: 'Requirement exploration' },
        { id: '1.3', title: 'Configure context' },
        { id: '1.4', title: 'Activate task' },
        { id: '2.1', title: 'Implement' },
        { id: '2.2', title: 'Review — fresh check' },
      ],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const shown = (): string[] =>
      (env.derived.view(derivedId('演示任务'))?.document.nodes ?? [])
        .filter(isStep)
        .map((node) => node.id)
    expect(shown()).toEqual(['1.1', '1.3', '1.4', '2.1'])

    env.setStep('2.2')
    fire(env, taskFact())
    await flush()
    await flush()
    expect(shown()).toEqual(['1.1', '1.3', '1.4', '2.1', '2.2'])
  })

  it('重复触发同一步：高亮最后一次 --step（2.2 → 2.3 → 2.2）（R2-1）', async () => {
    const env = make({
      fired: ['2.1', '2.2', '2.3', '2.2'],
      steps: [
        { id: '2.1', title: 'Implement' },
        { id: '2.2', title: 'Review — fresh check' },
        { id: '2.3', title: 'Fix findings and re-review' },
      ],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    expect(nodes['2.1']).toBe('done')
    expect(nodes['2.2']).toBe('running')
    // 2.3 排在 2.2 之后：不是当前步骤，保持 pending。
    expect(nodes['2.3']).toBe('pending')
  })

  it('激活窗口（--step 1.4 在 task start 之前，之后没有 step）：高亮 1.4，不是 1.1（R3-1）', async () => {
    const env = make({
      fired: ['1.1', '1.3', '1.4'],
      startAfter: '1.4',
      steps: [
        { id: '1.1', title: 'Requirement exploration' },
        { id: '1.3', title: 'Configure context' },
        { id: '1.4', title: 'Activate task' },
      ],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    expect(nodes['1.1']).toBe('done')
    expect(nodes['1.3']).toBe('done')
    // 不是 1.1 running：当前步骤读到最后一次 --step（1.4），不靠已触发子集的 phase 回退。
    expect(nodes['1.4']).toBe('running')
  })

  it('2.3→2.1 回环：高亮回到 2.1（R2-1）', async () => {
    const env = make({
      fired: ['2.1', '2.2', '2.3', '2.1'],
      steps: [
        { id: '2.1', title: 'Implement' },
        { id: '2.2', title: 'Review — fresh check' },
        { id: '2.3', title: 'Fix findings and re-review' },
      ],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    expect(nodes['2.1']).toBe('running')
    expect(nodes['2.2']).toBe('pending')
    expect(nodes['2.3']).toBe('pending')
  })

  it('图没变时不重写实例 document（重复通知只推进状态）', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.ensureSpy).toHaveBeenCalledTimes(1)
    // 第二轮也 apply（幂等，不重复写状态）。
    expect(env.applySpy).toHaveBeenCalledTimes(2)
  })

  it('会话里没有 --step：只画命令信号（task create → 1.0），不补全（req 7）', async () => {
    const execute = make({ fired: [] })
    fire(execute, taskFact())
    await flush()
    await flush()
    const running = execute.derived.view(derivedId('演示任务'))
    expect(running?.document.nodes.map((node) => node.id)).toEqual(['1.0'])
    // 图里只有 1.0（task create 已完成）：触发集合都是做过的步骤 → done。
    expect(running?.state?.nodes['1.0']?.status).toBe('done')

    const plan = make({ fired: [] })
    fire(plan, taskFact({ phase: 'plan', status: 'planning' }))
    await flush()
    await flush()
    const planning = plan.derived.view(derivedId('演示任务'))
    expect(planning?.document.nodes.map((node) => node.id)).toEqual(['1.0'])
  })

  it('任务完成 + 全部步骤有证据：14 步都画，整张图 done', async () => {
    const env = make({
      fired: SPECRUNE_STEPS.map((step) => step.id),
      steps: SPECRUNE_STEPS,
    })
    fire(env, taskFact({ phase: 'finish', status: 'completed' }))
    await flush()
    await flush()
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.document.nodes.filter(isStep).map((node) => node.id)).toEqual(
      SPECRUNE_STEPS.map((step) => step.id),
    )
    expect(view?.state?.status).toBe('done')
    expect(Object.values(view?.state?.nodes ?? {}).every((node) => node.status === 'done')).toBe(
      true,
    )
  })

  it('子代理跑的步骤也进图：主会话只跑 2.1，图里也有子代理的 2.2（验收 5）', async () => {
    const env = make({
      fired: ['2.1'],
      steps: SPECRUNE_STEPS.slice(0, 8),
      children: { 'session-child': ['2.2'] },
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.document.nodes.filter(isStep).map((node) => node.id)).toEqual([
      '1.0',
      '1.4',
      '2.1',
      '2.2',
    ])
    // 子代理的 2.2 比主会话最后 --step（2.1）更晚：触发过的步骤都算做过（P0-3）。
    expect(view?.state?.nodes['2.1']?.status).toBe('done')
    expect(view?.state?.nodes['2.2']?.status).toBe('done')
  })

  /** 图里某一步的 `data`（不存在回 undefined）。 */
  const dataOf = (env: { derived: DerivedRuns }, id: string): StepNode['data'] | undefined => {
    const node = env.derived
      .view(derivedId('演示任务'))
      ?.document.nodes.find((candidate) => candidate.id === id)
    return node !== undefined && isStep(node) ? node.data : undefined
  }

  it('主会话 --step 2.1 之后子代理写 review.md（无派发）：2.2 done、2.1 done（R1-6）', async () => {
    const env = make({
      fired: ['2.1'],
      steps: SPECRUNE_STEPS,
      childWrites: { 'session-child': [`/repo/.specrune/tasks/12-01-demo/review.md`] },
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    // 文件证据（via subagent）带时间：比主会话 --step 2.1 晚 → 触发过的步骤都算做过。
    expect(nodes['2.1']).toBe('done')
    expect(nodes['2.2']).toBe('done')
  })

  it('主会话 --step 2.1 之后子代理完成 2.2：2.2 done、2.1 不再执行中（P0-3）', async () => {
    const env = make({
      fired: ['2.1'],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_check'],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    // 最后一条 --step 是 2.1，但更晚的证据是 check（2.2）：触发过的步骤都算做过。
    expect(nodes['2.1']).toBe('done')
    expect(nodes['2.2']).toBe('done')
  })

  it('子代理活跃：当前步骤（phase 推断）带「[子代理]」标记与 via（不依赖它跑 --step）', async () => {
    // 没有 --step：图里只有 task create 的 1.0，当前步骤落到它，子代理在干活。
    const env = make({ fired: [], activity: { 'session-child': Date.now() - 1000 } })
    fire(env, taskFact())
    await flush()
    await flush()
    const data = dataOf(env, '1.0')
    expect(data?.via).toBe('subagent')
    expect(data?.description).toMatch(/^\[子代理\] /)
    expect(data?.description).toMatch(/（执行中）$/)
  })

  it('子代理不活跃（窗口外）：当前步骤不标', async () => {
    const env = make({
      fired: [],
      activity: { 'session-child': Date.now() - 11 * 60 * 1000 },
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const data = dataOf(env, '1.0')
    expect(data?.via).toBeUndefined()
    expect(data?.description ?? '').not.toMatch(/^\[子代理\] /)
  })

  it('主会话自己执行（没有子代理）：不误标', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(dataOf(env, '1.1')?.via).toBeUndefined()
  })

  it('子代理活跃但当前步骤是主会话 --step：不误标（R1-2）', async () => {
    // 主会话自己跑到 1.1，随后派 research 子代理做 1.2：1.1 不能标成子代理。
    const env = make({
      fired: ['1.1'],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_research'],
      activity: { 'session-child': Date.now() - 1000 },
    })
    fire(env, taskFact())
    await flush()
    await flush()
    expect(dataOf(env, '1.1')?.via).toBeUndefined()
    expect(dataOf(env, '1.1')?.description ?? '').not.toMatch(/^\[子代理\] /)
    // 1.2 的派发比主会话 --step 1.1 更晚：触发过的步骤都算做过（P0-3）。
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.state?.nodes['1.1']?.status).toBe('done')
  })

  it('派发 specrune_check：图上出现 2.2 审查节点（验收 4）；来源常驻「[子代理] 」标记', async () => {
    const env = make({
      fired: ['1.1'],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_check'],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.document.nodes.filter(isStep).map((node) => node.id)).toEqual([
      '1.0',
      '1.1',
      '1.4',
      '2.2',
    ])
    // 历史来源：常驻「[子代理] 」前缀（req 2/3），子代理结束后也看得见。
    const review = dataOf(env, '2.2')
    expect(review?.via).toBe('subagent')
    expect(review?.description ?? '').toMatch(/^\[子代理\] /)
    // 不是当前步骤：不带「（执行中）」。
    expect(review?.description ?? '').not.toMatch(/（执行中）$/)
    // 当前步骤（1.1）不是子代理在跑：不带标记。
    expect(dataOf(env, '1.1')?.via).toBeUndefined()
    // check 比主会话最后 --step（1.1）更晚：触发过的步骤都算做过（P0-3）。
    expect(view?.state?.nodes['1.1']?.status).toBe('done')
    expect(view?.state?.nodes['2.2']?.status).toBe('done')
  })

  it('派发 check + 子代理活跃 + 无 --step：当前步骤是派发推断的 2.2，带标记且 running', async () => {
    const env = make({
      fired: [],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_check'],
      activity: { 'session-child': Date.now() - 1000 },
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const review = dataOf(env, '2.2')
    expect(review?.via).toBe('subagent')
    expect(review?.description).toMatch(/^\[子代理\] /)
    expect(review?.description).toMatch(/（执行中）$/)
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.state?.nodes['2.2']?.status).toBe('running')
    expect(view?.state?.nodes['1.4']?.status).toBe('done')
  })

  it('派发 specrune_implement → 2.1、specrune_research → 1.2 也进图', async () => {
    const implement = make({
      fired: ['1.1'],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_implement'],
    })
    fire(implement, taskFact())
    await flush()
    await flush()
    expect(dataOf(implement, '2.1')?.via).toBe('subagent')

    const research = make({
      fired: ['1.1'],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_research'],
    })
    fire(research, taskFact())
    await flush()
    await flush()
    expect(dataOf(research, '1.2')?.via).toBe('subagent')
  })

  it('审查之后再派 implement：图上出现 2.3（修复）', async () => {
    const env = make({
      fired: [],
      steps: SPECRUNE_STEPS,
      dispatches: ['specrune_implement', 'specrune_check', 'specrune_implement'],
    })
    fire(env, taskFact())
    await flush()
    await flush()
    const ids = env.derived
      .view(derivedId('演示任务'))
      ?.document.nodes.filter(isStep)
      .map((node) => node.id)
    expect(ids).toContain('2.3')
    expect(dataOf(env, '2.3')?.via).toBe('subagent')
  })

  it('同 phase 内步骤推进也跟上（R1-1）', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(nodesOf(env.derived, '演示任务')['1.1']).toBe('running')

    env.setStep('2.1')
    fire(env, taskFact())
    await flush()
    await flush()
    const nodes = nodesOf(env.derived, '演示任务')
    expect(nodes['1.1']).toBe('done')
    expect(nodes['2.1']).toBe('running')
    // 1.0 是 task create 的命令信号，进了图也就有状态。
    expect(nodes['1.0']).toBe('done')
    // 没触发过的步骤不生成节点，也就没有状态。
    expect(nodes['1.2']).toBeUndefined()
    expect(env.applySpy).toHaveBeenCalledTimes(2)
  })

  it('阶段变化：整张图标 done', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    fire(env, taskFact({ phase: 'finish', status: 'completed' }))
    await flush()
    await flush()
    const view = env.derived.view(derivedId('演示任务'))
    expect(view?.state?.status).toBe('done')
    expect(Object.values(view?.state?.nodes ?? {}).every((node) => node.status === 'done')).toBe(
      true,
    )
  })

  it('stale 不建实例', async () => {
    const env = make()
    fire(env, taskFact({ stale: true }))
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(false)
    expect(env.applySpy).not.toHaveBeenCalled()
  })

  it('任务消失（null）：清理该会话的派生实例（R2-2）', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(true)
    fire(env, null)
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(false)
    expect(env.warnings).toEqual([])
  })

  it('实例被回收后重建：旧签名不挡新实例的首次写入（R1-5）', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(nodesOf(env.derived, '演示任务')['1.1']).toBe('running')

    // 实例被回收（内存回收 / 任务切换后重建）：同图名的新实例从全 pending 开始。
    env.derived.remove('演示任务')
    expect(env.derived.has(derivedId('演示任务'))).toBe(false)

    fire(env, taskFact())
    await flush()
    await flush()
    // 旧签名已清，首次 apply 生效；否则新实例停在全 pending。
    expect(nodesOf(env.derived, '演示任务')['1.1']).toBe('running')
  })

  it('ensure 传 ENSURE_CACHE_MS（3 秒）：间隔 4 秒会重读会话（R1-1）', async () => {
    const env = make({ fired: ['2.1'], steps: SPECRUNE_STEPS })
    const base = 1_800_000_000_000
    const now = vi.spyOn(Date, 'now').mockReturnValue(base)
    try {
      // `keepCache`：不清缓存，让 TTL 真正起作用（否则清缓存后任何 TTL 都会重读，变异锁不住）。
      fire(env, taskFact(), 'session-a', { keepCache: true })
      await flush()
      await flush()
      const first = env.reads.length
      // 推进 4 秒：>3 秒（ensure 的 TTL）、<5 分钟（默认 TTL）——只有 ensure 真的传了 3 秒，
      // 第二次才会重新 `readSession`（去掉全部透传 → 5 分钟缓存命中 → 不重读 → 红）。
      now.mockReturnValue(base + 4_000)
      fire(env, taskFact(), 'session-a', { keepCache: true })
      await flush()
      await flush()
      expect(env.reads.length).toBeGreaterThan(first)
    } finally {
      now.mockRestore()
    }
  })

  it('ensure 的 TTL 覆盖新事件：4 秒后新增步骤必须进 document（R1-1 单点覆盖）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-ensure-ttl-'))
    try {
      const env = make({ fired: ['1.1'], dataDir: dir })
      const base = 1_800_000_000_000
      const now = vi.spyOn(Date, 'now').mockReturnValue(base)
      try {
        // 第一次：cursor 写进投影（1.1）。
        fire(env, taskFact(), 'session-a', { keepCache: true })
        // `ensureDerived` 末尾 `await saveProjection(...)` 写盘 + `runSerial` 排队：
        // 用 `waitFor` 等它落定，别用固定次数的 flush（会间歇性读太早，R1-1）。
        await vi.waitFor(() => {
          expect(env.derived.view(derivedId('演示任务'))?.document.nodes.length).toBeGreaterThan(0)
        })
        // 推进 4 秒（>3 秒 ensure TTL、<5 分钟默认 TTL），会话新增 2.1。
        now.mockReturnValue(base + 4_000)
        env.setStep('2.1')
        fire(env, taskFact(), 'session-a', { keepCache: true })
        // 任一处透传回退成默认 5 分钟，新事件都读不到 → 2.1 缺失 → 红。
        await vi.waitFor(() => {
          const view = env.derived.view(derivedId('演示任务'))
          expect(view?.document.nodes.map((node) => node.id)).toContain('2.1')
        })
      } finally {
        now.mockRestore()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('ensureDerived 的 3 秒 TTL：4 秒后新增步骤必须进 document（杀单点回退，R1-1）', async () => {
    // 直接调 `ensureDerived`（不走 `make` 的 fire）：投影 + 游标 + 触发集合三条读取路径
    // 都必须用 `ENSURE_CACHE_MS`，任一处回退成默认 5 分钟，第二次就拿不到新步骤。
    const dir = await mkdtemp(join(tmpdir(), 'wl-ensure-ttl-direct-'))
    try {
      const task = taskFact()
      const steps = ['1.0', '1.1', '1.4', '2.1'].map((id) => ({ id, title: id }))
      const one = followTask({ steps })
      const follow = {
        index: async () => ({ tasks: [one], byName: new Map([[one.name, one]]) }),
      }
      let fired = ['1.1']
      let events: unknown[] | null = null
      const query = {
        readSession: async () => {
          if (events !== null) return events
          events = [
            {
              type: 'tool/call',
              time: 1000,
              data: {
                name: 'bash',
                arguments: JSON.stringify({ command: 'specrune task create --title 演示任务' }),
              },
            },
            ...fired.map((step, index) => ({
              type: 'tool/call',
              time: 2000 + index,
              data: {
                name: 'bash',
                arguments: JSON.stringify({
                  command: `specrune context --mode phase --step ${step}`,
                }),
              },
            })),
          ]
          return events
        },
        traceSession: async () => ({ descendants: [] }),
      }
      const deps = {
        follow,
        derived: new DerivedRuns(),
        sessionQuery: () => query,
        dataDir: () => dir,
      }
      const base = 1_800_000_000_000
      const now = vi.spyOn(Date, 'now').mockReturnValue(base)
      try {
        await ensureDerived(deps as never, task, 'session-a', { owner: true })
        // 推进 4 秒（>3 秒 ensure TTL、<5 分钟默认 TTL），会话新增 2.1。
        now.mockReturnValue(base + 4_000)
        fired = ['1.1', '2.1']
        events = null
        const second = await ensureDerived(deps as never, task, 'session-a', { owner: true })
        expect(second?.document.nodes.map((node) => node.id)).toContain('2.1')
      } finally {
        now.mockRestore()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('任务切换：清理这个会话之前跟的旧实例（P1-5 / R1-4）', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(true)

    // 同一会话切到另一个任务：旧图的实例不该留在运行实例列表里。
    const next = followTask({
      name: '下一个任务',
      fact: taskFact({
        taskRef: '.specrune/tasks/12-01-next',
        taskDir: '/repo/.specrune/tasks/12-01-next',
        title: '下一个任务',
      }),
    })
    env.setFollowTask(next)
    fire(env, next.fact)
    await flush()
    await flush()
    expect(env.derived.has(derivedId('演示任务'))).toBe(false)
    expect(env.derived.has(derivedId('下一个任务'))).toBe(true)
  })

  it('符号链接工作区：taskDir 与扫描结果 realpath 不同也能认领（R2-4）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wl-follow-link-'))
    const link = join(root, 'link')
    await symlink(root, link)
    await mkdir(join(root, 'task'), { recursive: true })
    try {
      const env = make({ taskDir: join(link, 'task'), followTaskDir: join(root, 'task') })
      fire(env, taskFact({ taskDir: join(link, 'task') }))
      await flush()
      await flush()
      expect(env.derived.has(derivedId('演示任务'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
