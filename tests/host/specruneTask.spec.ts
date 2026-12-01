/**
 * `specruneTask`：订阅任务、建一次派生实例、每轮按 step/phase 推进状态（同 phase 内也推进）、
 * 实例只在内存里。
 */

import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { TaskFact } from '../../src/host/deriveGraph.ts'
import type { FollowTask } from '../../src/host/followTasks.ts'
import { DerivedRuns, derivedId } from '../../src/host/runs/derived.ts'
import {
  followPatch,
  registerSpecruneFollow,
  type SpecruneTaskServiceLike,
} from '../../src/host/specruneTask.ts'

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

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** 把一次任务变化喂给订阅者（`*` 通配，会话 id 一起给）。 */
const fire = (
  env: { service: { listeners: ((task: TaskFact | null, sessionId: string) => void)[] } },
  task: TaskFact | null,
  sessionId = 'session-a',
): void => {
  const listener = env.service.listeners[0]
  if (listener === undefined) throw new Error('没有订阅者')
  listener(task, sessionId)
}

/** 只取每个步骤的状态（round / 时间戳不参与断言）。 */
const nodesOf = (derived: DerivedRuns, workflow: string): Record<string, string> => {
  const view = derived.view(derivedId(workflow))
  const nodes = view?.state?.nodes ?? {}
  return Object.fromEntries(Object.entries(nodes).map(([id, node]) => [id, node.status]))
}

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
})

describe('registerSpecruneFollow', () => {
  const make = (options: { taskDir?: string; followTaskDir?: string } = {}) => {
    const derived = new DerivedRuns()
    const applySpy = vi.spyOn(derived, 'apply')
    const task = followTask(
      options.followTaskDir === undefined
        ? {}
        : { fact: taskFact({ taskDir: options.followTaskDir }) },
    )
    const port = {
      index: async () => ({ tasks: [task], byName: new Map([[task.name, task]]) }),
    }
    const warnings: string[] = []
    /** 每次 `readSession` 返回的 `--step`（可变：模拟同 phase 内推进）。 */
    let step: string | null = '1.1'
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
      sessionQuery: () => ({
        readSession: async () => {
          reads.push(1)
          if (step === null) return []
          return [
            {
              type: 'tool/call',
              data: {
                name: 'bash',
                arguments: `{"command":"specrune task start 12-01-demo"}`,
              },
            },
            {
              type: 'tool/call',
              data: {
                name: 'bash',
                arguments: `{"command":"specrune context --mode phase --step ${step}"}`,
              },
            },
          ]
        },
      }),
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
      service,
      port,
      warnings,
      reads,
      injectNames,
      effects,
      setStep: (next: string | null) => {
        step = next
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
    expect(env.applySpy).toHaveBeenCalledTimes(1)

    fire(env, taskFact())
    await flush()
    await flush()
    expect(env.applySpy).toHaveBeenCalledTimes(1)
    expect(env.reads.length).toBe(2)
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
    expect(nodes['1.0']).toBe('done')
    expect(nodes['1.1']).toBe('done')
    expect(nodes['1.2']).toBe('done')
    expect(nodes['2.1']).toBe('running')
    expect(env.applySpy).toHaveBeenCalledTimes(2)
  })

  it('阶段变化：整张图标 done', async () => {
    const env = make()
    fire(env, taskFact())
    await flush()
    await flush()
    env.setStep(null)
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
