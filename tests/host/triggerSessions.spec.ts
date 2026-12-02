import type { Context } from '@deepseek-ai/cordis'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { createSessionPort } from '../../src/host/triggers/sessions.ts'

function fakeDsh(options: {
  select?: boolean
  throws?: boolean
  presets?: { id: string; isDefault: boolean; broken?: string }[]
  permissions?: boolean
}) {
  const created: Record<string, unknown>[] = []
  const selected: unknown[] = []
  const permitted: { session: unknown; name: string }[] = []
  const renamed: { sessionId: string; title: string }[] = []
  const sent: UserMessage[] = []
  const warnings: string[] = []
  const session = { id: 's1' }
  const permissionPresets = {
    catalog: () => ({
      options: [
        { value: 'workspace-write', name: 'workspace-write' },
        { value: 'danger-full-access', name: 'danger-full-access' },
        { value: 'auto', name: 'Auto' },
      ],
      defaultOptions: [
        { value: 'read-only', name: '只读', description: '只能看' },
        { value: 'workspace-write', name: 'workspace-write' },
        { value: 'danger-full-access', name: 'danger-full-access' },
      ],
      defaultPreset: 'workspace-write',
    }),
    set: (target: unknown, name: string) => {
      permitted.push({ session: target, name })
    },
  }
  const agent = {
    followup: (message: UserMessage) => sent.push(message),
    session,
    ...(options.select === true
      ? {
          model: {
            select(selection: unknown) {
              if (options.throws === true) throw new Error('炸了')
              selected.push(selection)
            },
          },
        }
      : {}),
  }
  const ctx = {
    get: (name: string) =>
      ({
        workspaceRegistry: { create: async () => ({ id: 'w1' }) },
        ...(options.permissions === true ? { permissionPresets } : {}),
        agentPresets: {
          remoteExportList: async () => ({
            presets: options.presets ?? [
              { id: 'standard', isDefault: true },
              { id: 'minimal', isDefault: false },
              { id: 'bad', isDefault: false, broken: '组不起来' },
            ],
          }),
        },
        sessionController: {
          create: async (input: Record<string, unknown>) => {
            created.push(input)
            return { sessionId: 's1' }
          },
          rename: async (input: { sessionId: string; title: string }) => {
            renamed.push(input)
          },
          resolveAgent: async () => ({ agent }),
          modelCatalog: async () => ({
            default: { provider: 'acme', model: 'small' },
            groups: [
              {
                id: 'acme',
                name: 'Acme',
                models: [
                  { id: 'small', name: 'Small' },
                  {
                    id: 'big',
                    name: 'Big',
                    reasoning: {
                      efforts: [
                        { id: 'low', name: '低' },
                        { id: 'high', name: '高' },
                      ],
                      defaultEffort: 'low',
                    },
                  },
                ],
              },
            ],
            failures: [],
          }),
        },
      })[name],
    logger: { warn: (message: string) => warnings.push(message) },
  } as unknown as Context
  return {
    port: createSessionPort(ctx),
    created,
    selected,
    permitted,
    renamed,
    sent,
    session,
    warnings,
  }
}

describe('SessionPort', () => {
  const open = { cwd: '/w', title: 't' }

  it('send 按用户消息投递；prepare 重命名与设置权限；catalog 列出预设、模型与权限', async () => {
    const dsh = fakeDsh({ select: true, permissions: true })
    await dsh.port.send('s1', '执行工作流')
    expect(dsh.sent[0]).toMatchObject({
      source: { kind: 'user' },
      content: [{ type: 'text', text: '执行工作流' }],
    })

    expect(
      await dsh.port.prepare('s9', { title: '日报', permission: 'danger-full-access' }),
    ).toEqual([])
    expect(dsh.renamed).toEqual([{ sessionId: 's9', title: '日报' }])
    expect(dsh.permitted[0]?.name).toBe('danger-full-access')

    const catalog = await dsh.port.catalog('s1')
    expect(catalog.modelSelectable).toBe(true)
    expect(catalog.presets.map((p) => p.id)).toEqual(['standard', 'minimal', 'bad'])
    expect(catalog.providers[0]?.models[1]).toMatchObject({
      id: 'big',
      defaultEffort: 'low',
    })
    expect(catalog.permissions?.defaultId).toBe('workspace-write')
  })

  it('设了有效预设、模型档位与权限时正确应用且无回退告警', async () => {
    const dsh = fakeDsh({ select: true, permissions: true })
    expect(await dsh.port.open({ ...open, choice: {} })).toEqual({ session: 's1', fallbacks: [] })
    const res = await dsh.port.open({
      ...open,
      choice: {
        preset: 'minimal',
        model: { provider: 'acme', model: 'big', effort: 'high' },
        permission: 'read-only',
      },
    })
    expect(res.fallbacks).toEqual([])
    expect(dsh.created.at(-1)).toEqual({ workspaceId: 'w1', agentPreset: 'minimal' })
    expect(dsh.selected).toEqual([{ provider: 'acme', model: 'big', reasoningEffort: 'high' }])
    expect(dsh.permitted).toEqual([{ session: dsh.session, name: 'read-only' }])
  })

  it('预设/模型/档位/权限不存在、不可用或 select 抛错时安全降级并记录精确 fallback', async () => {
    for (const [choice, expected] of [
      [{ preset: 'gone' }, [{ kind: 'preset', preset: 'gone' }]],
      [{ preset: 'bad' }, [{ kind: 'preset', preset: 'bad' }]],
      [
        { model: { provider: 'other', model: 'x' } },
        [{ kind: 'model', provider: 'other', model: 'x' }],
      ],
      [
        { model: { provider: 'acme', model: 'big', effort: 'max' } },
        [{ kind: 'effort', model: 'big', effort: 'max' }],
      ],
      [{ permission: 'auto' }, [{ kind: 'permission', permission: 'auto' }]],
    ] as const) {
      const dsh = fakeDsh({ select: true, permissions: true })
      const res = await dsh.port.open({ ...open, choice: choice as never })
      expect(res.fallbacks).toEqual(expected)
    }

    const thrown = fakeDsh({ select: true, throws: true })
    expect(
      (await thrown.port.open({ ...open, choice: { model: { provider: 'acme', model: 'big' } } }))
        .fallbacks,
    ).toEqual([{ kind: 'failed', message: '炸了' }])
  })

  it('旧版 DSH 缺 model.select / permissionPresets 时照常建会话且同类告警仅记一次', async () => {
    const dsh = fakeDsh({})
    const choice = {
      model: { provider: 'acme', model: 'big' },
      permission: 'danger-full-access',
    }
    const first = await dsh.port.open({ ...open, choice })
    const second = await dsh.port.open({ ...open, choice })
    expect(first.fallbacks).toEqual([
      { kind: 'unsupported' },
      { kind: 'permissionUnsupported', permission: 'danger-full-access' },
    ])
    expect(second.fallbacks).toEqual(first.fallbacks)
    expect(dsh.warnings).toHaveLength(2)
    expect((await dsh.port.catalog()).permissions).toBeUndefined()
  })
})
