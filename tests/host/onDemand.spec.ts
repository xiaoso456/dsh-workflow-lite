/** 按需加载：会话加载过相关 skill 才看得到工具，插件发起执行时直接给；恢复、分叉靠会话记录认；加载不了 skill 的会话一直带着。 */
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createOnDemand,
  needsTool,
  type OnDemand,
  type SessionEventView,
} from '../../src/host/tool/onDemand.ts'

const user = (text: string) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
const inbox = (...inserted: unknown[]): SessionEventView => ({
  type: 'agent/inbox/spliced',
  data: { inserted },
})
const loads = (name: string): SessionEventView => ({
  type: 'tool/call',
  data: { name: 'skill', arguments: JSON.stringify({ name }) },
})
const TURN: SessionEventView = { type: 'turn/start', data: { turn: 1 } }

describe('needsTool', () => {
  it('加载了教用工具的 skill、调用过工具：直接调和 PTC 程序里调都算', () => {
    expect(needsTool(loads('workflow-authoring'))).toBe(true)
    expect(needsTool(loads('workflow-run-state'))).toBe(true)
    expect(needsTool(loads('workflow-trigger'))).toBe(true)
    const inner = (name: string, args: unknown) => ({
      type: 'tool/ptc-dispatch-start',
      data: { name, arguments: args },
    })
    expect(needsTool(inner('skill', { name: 'workflow-authoring' }))).toBe(true)
    expect(needsTool(inner('workflow_lite', { action: 'list' }))).toBe(true)
    expect(needsTool({ type: 'tool/call', data: { name: 'workflow_lite', arguments: '{}' } })).toBe(
      true,
    )
  })

  it('看板 skill、别的 skill、坏参数、别的工具不算', () => {
    expect(needsTool(loads('workflow-board'))).toBe(false)
    expect(needsTool(loads('pdf'))).toBe(false)
    expect(needsTool({ type: 'tool/call', data: { name: 'skill', arguments: '{"na' } })).toBe(false)
    expect(needsTool({ type: 'tool/call', data: { name: 'bash', arguments: '{}' } })).toBe(false)
  })

  it('用户用 /skill 名 加载（宿主展开的正文）算', () => {
    const from = (source: unknown) => ({ type: 'user/message', data: { source, content: [] } })
    expect(needsTool(from({ kind: 'skill-invocation', name: 'workflow-authoring' }))).toBe(true)
    expect(needsTool(from({ kind: 'skill-invocation', name: 'workflow-board' }))).toBe(false)
  })

  it('不看正文：提到工具名、skill 名都不算，谁发来的都一样', () => {
    const text = '/workflow-trigger 用 workflow_lite'
    expect(needsTool({ type: 'user/message', data: user(text) })).toBe(false)
    expect(needsTool(inbox(user(text)))).toBe(false)
    expect(needsTool(inbox({ ...user(text), source: { kind: 'agent-message' } }))).toBe(false)
  })
})

describe('createOnDemand', () => {
  interface FakeAgent {
    session: { id: string; readEvents: () => Promise<SessionEventView[]> }
  }
  interface Source {
    get: (name: string, scope?: object) => unknown
    getAll: (scope?: object) => unknown[]
  }

  const tool = { name: 'workflow_lite' } as unknown as ToolDefinition
  let ctx: Context
  let agents: Map<string, FakeAgent>
  let source: Source
  let onDemand: OnDemand
  let enabled: boolean
  let guided: boolean
  /** 预设里没有 skill 工具的会话。 */
  let bare: Set<object>

  const agent = (id: string, log: SessionEventView[] = []): FakeAgent => {
    const made = { session: { id, readEvents: async () => log } }
    agents.set(id, made)
    return made
  }
  const emit = (target: FakeAgent, event: SessionEventView): void => {
    ctx.emit('session/event', target.session as never, event as never)
  }
  const sees = (target?: FakeAgent): boolean => {
    const listed = source.getAll(target).length === 1
    expect(source.get('workflow_lite', target) !== undefined).toBe(listed)
    return listed
  }

  const mount = async (): Promise<void> => {
    const fiber = ctx.plugin({
      name: 'on-demand',
      inject: ['tools'],
      apply: (inner: Context) => {
        onDemand = createOnDemand(inner, { enabled: () => enabled, guided: () => guided })
        onDemand.mount(tool)
      },
    })
    await fiber.await()
  }

  beforeEach(() => {
    ctx = new Context()
    agents = new Map()
    enabled = true
    guided = true
    bare = new Set()
    const provide = (service: string, value: unknown): void => {
      ctx.provide(service as never)
      ctx.set(service as never, value as never)
    }
    provide('agents', { get: (id: string) => agents.get(id), list: () => [...agents.values()] })
    provide('tools', {
      include: (included: Source) => {
        source = included
        return () => {}
      },
      getRegistration: (_name: string, scope: object) => (bare.has(scope) ? undefined : {}),
    })
  })
  afterEach(() => {
    agents.clear()
  })

  it('平时看不到；用到了就一直看得到，只影响那一个会话；不带会话的查询总看得到', async () => {
    await mount()
    const [one, two] = [agent('one'), agent('two')]
    emit(one, TURN)
    emit(two, TURN)
    expect([sees(one), sees(two), sees()]).toEqual([false, false, true])
    emit(one, loads('workflow-authoring'))
    emit(one, TURN)
    expect([sees(one), sees(two)]).toEqual([true, false])
    expect(source.get('bash', one)).toBeUndefined()
  })

  it('恢复、分叉、压缩后重建：看一遍记录，用到过就带上', async () => {
    await mount()
    const used = agent('used', [TURN, loads('workflow-trigger'), TURN])
    const fresh = agent('fresh', [TURN, inbox(user('你好'))])
    for (const target of [used, fresh]) {
      await ctx.serial('agent/created', { agent: target, source: 'resume' } as never)
    }
    expect([sees(used), sees(fresh)]).toEqual([true, false])
  })

  it('插件要发消息：会话开着的马上给，没起来的起来时给，别的会话不受影响', async () => {
    await mount()
    const [live, other] = [agent('live'), agent('other')]
    onDemand.give('live')
    onDemand.give('later')
    const later = agent('later')
    await ctx.serial('agent/created', { agent: later, source: 'resume' } as never)
    expect([sees(live), sees(later), sees(other)]).toEqual([true, true, false])
  })

  it('插件后装上时，已经开着的会话也看一遍', async () => {
    const used = agent('used', [loads('workflow-authoring')])
    await mount()
    await expect.poll(() => sees(used)).toBe(true)
  })

  it('关掉设置：都带上；重新打开：用到过的留着，别的收回', async () => {
    await mount()
    const [used, idle] = [agent('used'), agent('idle')]
    enabled = false
    emit(used, loads('workflow-authoring'))
    expect([sees(used), sees(idle)]).toEqual([true, true])
    enabled = true
    expect([sees(used), sees(idle)]).toEqual([true, false])
  })

  it('没有 skill 可加载的会话一直带着：使用指南关了，或预设没有 skill 工具（换预设后重新看）', async () => {
    await mount()
    const one = agent('one')
    guided = false
    expect(sees(one)).toBe(true)
    guided = true
    bare.add(one)
    emit(one, TURN)
    expect(sees(one)).toBe(true)
    bare.delete(one)
    emit(one, TURN)
    expect(sees(one)).toBe(false)
  })
})
