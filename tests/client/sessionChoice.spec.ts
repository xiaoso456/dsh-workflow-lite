/**
 * 新建会话的预设、模型、权限选择与发起会话 RPC 编排（仅测结构与行为，不锁死具体中英文案）。
 */

import { describe, expect, it } from 'vitest'
import { openChosenSession } from '../../src/client/app/agents.ts'
import { zh } from '../../src/client/i18n.ts'
import {
  choiceIssues,
  effortOptions,
  FOLLOW,
  modelKey,
  modelOptions,
  permissionOptions,
  pickModel,
  presetOptions,
  readModelKey,
  withEffort,
} from '../../src/client/model/sessionChoice.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { HostAgentsResponse } from '../../src/shared/wire/host.ts'

const t = (key: keyof typeof zh): string => zh[key]

const CATALOG: HostAgentsResponse = {
  presets: [
    { id: 'standard', isDefault: true },
    { id: 'ptc', isDefault: false },
    { id: 'mine', name: '我的组合', description: '自己配的', isDefault: false },
    { id: 'bad', isDefault: false, broken: '缺工具' },
  ],
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek 账号',
      models: [
        {
          id: 'v4',
          name: 'DeepSeek V4',
          efforts: [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
          ],
          defaultEffort: 'low',
        },
        { id: 'v4-flash', name: 'DeepSeek V4 Flash', efforts: [] },
      ],
    },
  ],
  failures: [{ id: 'moon', name: 'Moonshot', message: 'timeout' }],
  defaultModel: { provider: 'deepseek', model: 'v4-flash' },
  modelSelectable: true,
  permissions: {
    options: [
      { id: 'workspace-write', name: 'workspace-write' },
      { id: 'danger-full-access', name: 'danger-full-access' },
      { id: 'team', name: '团队只读', description: '只看不改' },
    ],
    defaultId: 'workspace-write',
  },
}

describe('选项构造与键解析', () => {
  it('modelKey/readModelKey 保留模型 id 里的斜杠；effortOptions / pickModel / withEffort', () => {
    expect(readModelKey(modelKey({ provider: 'or', model: 'qwen/qwen3' }))).toEqual({
      provider: 'or',
      model: 'qwen/qwen3',
    })
    expect(readModelKey(FOLLOW)).toBeUndefined()
    expect(readModelKey('/x')).toBeUndefined()

    const v4 = { provider: 'deepseek', model: 'v4', effort: 'high' }
    expect(effortOptions(t, CATALOG, v4).map((o) => o.value)).toEqual([FOLLOW, 'low', 'high'])
    expect(effortOptions(t, CATALOG, { provider: 'deepseek', model: 'v4-flash' })).toEqual([])
    expect(withEffort(v4, FOLLOW)).toEqual({ provider: 'deepseek', model: 'v4' })
    expect(pickModel(CATALOG, 'deepseek/v4-flash', v4)).toEqual({
      provider: 'deepseek',
      model: 'v4-flash',
    })
    expect(pickModel(CATALOG, 'deepseek/v4', { ...v4, model: 'other' })).toEqual(v4)
    expect(pickModel(CATALOG, FOLLOW, v4)).toBeUndefined()
  })

  it('presetOptions / modelOptions / permissionOptions：过滤坏预设、补入缺失当前项、无清单兜底', () => {
    expect(presetOptions(t, CATALOG, 'gone', 'default', undefined).map((o) => o.value)).toEqual([
      FOLLOW,
      'standard',
      'ptc',
      'mine',
      'gone',
    ])
    expect(presetOptions(t, CATALOG, undefined, 'workflow', 'ptc')[0]?.value).toBe(FOLLOW)

    const current = { provider: 'moon', model: 'kimi' }
    expect(modelOptions(t, CATALOG, current, 'default', undefined).map((o) => o.value)).toEqual([
      FOLLOW,
      'deepseek/v4',
      'deepseek/v4-flash',
      'moon/kimi',
    ])
    expect(modelOptions(t, null, current, 'default', undefined).map((o) => o.value)).toEqual([
      FOLLOW,
      'moon/kimi',
    ])

    expect(permissionOptions(t, CATALOG, 'gone', 'default', undefined).map((o) => o.value)).toEqual(
      [FOLLOW, 'workspace-write', 'danger-full-access', 'team', 'gone'],
    )
    expect(
      permissionOptions(t, CATALOG, undefined, 'workflow', 'danger-full-access')[0]?.value,
    ).toBe(FOLLOW)
  })
})

describe('choiceIssues', () => {
  it('统一识别坏/缺失预设、缺失模型/档位、版本不支持模型或权限、拉取失败服务商放行、空清单放行', () => {
    expect(choiceIssues(CATALOG, { preset: 'ptc', permission: 'team' })).toEqual([])
    expect(choiceIssues(CATALOG, { preset: 'bad' })).toEqual([{ kind: 'preset', preset: 'bad' }])
    expect(choiceIssues(CATALOG, { model: { provider: 'deepseek', model: 'gpt' } })).toMatchObject([
      { kind: 'model' },
    ])
    expect(
      choiceIssues(CATALOG, { model: { provider: 'deepseek', model: 'v4', effort: 'max' } }),
    ).toMatchObject([{ kind: 'effort' }])
    expect(choiceIssues(CATALOG, { model: { provider: 'moon', model: 'kimi' } })).toEqual([])
    expect(
      choiceIssues(
        { ...CATALOG, modelSelectable: false },
        { model: { provider: 'deepseek', model: 'v4' } },
      ),
    ).toEqual([{ kind: 'unsupported' }])
    expect(choiceIssues(CATALOG, { permission: 'gone' })).toEqual([
      { kind: 'permission', permission: 'gone' },
    ])
    const { permissions: _drop, ...old } = CATALOG
    expect(choiceIssues(old, { permission: 'read-only' })).toEqual([
      { kind: 'permissionUnsupported' },
    ])
    expect(choiceIssues(null, { preset: 'gone', permission: 'gone' })).toEqual([])
  })
})

describe('openChosenSession', () => {
  function fakeRpc(catalog: HostAgentsResponse, prepare: () => Promise<{ fallbacks: [] }>) {
    const calls: string[] = []
    const rpc = {
      call: async (endpoint: string, args: unknown) => {
        calls.push(`${endpoint} ${JSON.stringify(args)}`)
        if (endpoint === 'host/agents') return catalog
        if (endpoint === 'host/prepareSession') return prepare()
        throw new Error(`unexpected ${endpoint}`)
      },
    } as WorkflowLiteRpc
    return { rpc, calls }
  }

  it('带选择建会话并调 prepareSession；全空且无标题时不调 RPC；仅设标题不读清单', async () => {
    const { rpc, calls } = fakeRpc(CATALOG, async () => ({ fallbacks: [] }))
    const created: (string | undefined)[] = []
    const opened = await openChosenSession(
      rpc,
      'here-1',
      { preset: 'ptc', model: { provider: 'deepseek', model: 'v4' }, permission: 'team' },
      async (preset) => {
        created.push(preset)
        return 'new-1'
      },
    )
    expect(opened).toMatchObject({ session: 'new-1', fallbacks: [] })
    expect(created).toEqual(['ptc'])
    expect(calls).toEqual([
      'host/agents {"session":"here-1"}',
      'host/prepareSession {"session":"new-1","model":{"provider":"deepseek","model":"v4"},"permission":"team"}',
    ])

    const quiet = fakeRpc(CATALOG, async () => ({ fallbacks: [] }))
    expect((await openChosenSession(quiet.rpc, 'here-2', {}, async () => 'new-2')).session).toBe(
      'new-2',
    )
    expect(quiet.calls).toEqual([])

    const titled = fakeRpc(CATALOG, async () => ({ fallbacks: [] }))
    await openChosenSession(titled.rpc, 'here-6', {}, async () => 'new-6', { title: '标题' })
    expect(titled.calls).toEqual(['host/prepareSession {"session":"new-6","title":"标题"}'])

    const teamed = fakeRpc(CATALOG, async () => ({ fallbacks: [] }))
    await openChosenSession(teamed.rpc, 'here-8', {}, async () => 'new-8', { team: true })
    expect(teamed.calls).toEqual(['host/prepareSession {"session":"new-8","team":true}'])
  })

  it('坏预设回退默认并记 fallback；prepareSession 失败记模型/权限回退，纯标题失败不记回退', async () => {
    const { rpc } = fakeRpc(CATALOG, () => Promise.reject(new Error('连接断了')))
    const created: (string | undefined)[] = []
    const opened = await openChosenSession(
      rpc,
      'here-3',
      { preset: 'bad', model: { provider: 'deepseek', model: 'v4' } },
      async (preset) => {
        created.push(preset)
        return 'new-3'
      },
    )
    expect(created).toEqual([undefined])
    expect(opened.fallbacks).toEqual([
      { kind: 'preset', preset: 'bad' },
      { kind: 'failed', message: '连接断了' },
    ])

    const permBroken = fakeRpc(CATALOG, () => Promise.reject(new Error('连接断了')))
    expect(
      (
        await openChosenSession(
          permBroken.rpc,
          'here-5',
          { permission: 'team' },
          async () => 'new-5',
        )
      ).fallbacks,
    ).toEqual([{ kind: 'permission', permission: 'team' }])

    const titleBroken = fakeRpc(CATALOG, () => Promise.reject(new Error('连接断了')))
    expect(
      (await openChosenSession(titleBroken.rpc, 'here-7', {}, async () => 'new-7', { title: 't' }))
        .fallbacks,
    ).toEqual([])
  })
})
