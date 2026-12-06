/**
 * 新建会话用的预设、模型、权限：读（认不出的当没写）、按项合并（卡片 → 工作流 → 默认）、存盘来回、导出剔除与标题格式。
 */

import { describe, expect, it } from 'vitest'
import { readDocument, writeDocument } from '../../src/shared/model.ts'
import { readOrigin } from '../../src/shared/runState.ts'
import {
  DEFAULT_CHOICE_KEEP,
  documentChoices,
  documentWithChoice,
  readModelChoice,
  readSessionAgent,
  readSessionChoice,
  resolveSessionChoice,
  sessionAgent,
} from '../../src/shared/sessionChoice.ts'
import { sessionTitle, TITLE_PART_MAX } from '../../src/shared/sessionTitle.ts'
import { DEFAULT_TRIGGER, readTriggerData } from '../../src/shared/trigger.ts'
import {
  NODE_TYPE,
  TRIGGER_TYPE,
  type TriggerData,
  type WorkflowDocument,
} from '../../src/shared/types.ts'

const MODEL = { provider: 'deepseek', model: 'deepseek-v4', effort: 'high' }

function trigger(launch: TriggerData['launch']): WorkflowDocument['nodes'][number] {
  return {
    id: 'tick',
    type: TRIGGER_TYPE,
    position: { x: 0, y: 0 },
    data: {
      source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } },
      ...(launch === undefined ? {} : { launch }),
    },
  }
}

function doc(extra: Partial<WorkflowDocument> = {}): WorkflowDocument {
  return {
    nodes: [{ id: 'write', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: '写' } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    ...extra,
  }
}

describe('sessionChoice 读与存盘往返', () => {
  it('读入校验：去空白、限长、非对象/缺项丢弃，无效 effort 降级', () => {
    expect(readModelChoice(MODEL)).toEqual(MODEL)
    expect(readModelChoice({ provider: ' deepseek ', model: 'v4' })).toEqual({
      provider: 'deepseek',
      model: 'v4',
    })
    expect(readModelChoice({ provider: 'deepseek' })).toBeUndefined()
    expect(readModelChoice({ provider: '', model: 'v4' })).toBeUndefined()
    expect(readModelChoice({ provider: 'p', model: 'x'.repeat(201) })).toBeUndefined()
    expect(readModelChoice({ provider: 'p', model: 'm', effort: 3 })).toEqual({
      provider: 'p',
      model: 'm',
    })
    expect(readModelChoice('deepseek/v4')).toBeUndefined()
    expect(readSessionChoice({ preset: '  ', model: null })).toEqual({})
    expect(readSessionChoice({ preset: 'ptc', model: MODEL })).toEqual({
      preset: 'ptc',
      model: MODEL,
    })
  })

  it('工作流设置与触发卡片存盘往返不丢，DEFAULT_TRIGGER 权限默认完全权限', () => {
    expect(DEFAULT_TRIGGER.launch).toEqual({ permission: 'danger-full-access' })
    expect(readTriggerData(DEFAULT_TRIGGER).launch).toEqual({ permission: 'danger-full-access' })

    const document = doc({
      nodes: [
        trigger({
          preset: 'minimal',
          model: { provider: 'p', model: 'm' },
          permission: 'read-only',
        }),
      ],
      settings: { preset: 'ptc', model: MODEL, permission: 'workspace-write' },
    })
    const back = readDocument(writeDocument(document)).document
    if (back === null) throw new Error('读不回来')
    expect(back.settings).toEqual({ preset: 'ptc', model: MODEL, permission: 'workspace-write' })
    expect(readTriggerData(back.nodes[0]?.data).launch).toEqual({
      preset: 'minimal',
      model: { provider: 'p', model: 'm' },
      permission: 'read-only',
    })
  })
})

describe('合并、导出与会话记录', () => {
  it('resolveSessionChoice：卡片优先于工作流，未写项不兜底', () => {
    expect(resolveSessionChoice(undefined, undefined)).toEqual({})
    expect(
      resolveSessionChoice({}, { preset: 'ptc', model: MODEL, permission: 'read-only' }),
    ).toEqual({
      preset: 'ptc',
      model: MODEL,
      permission: 'read-only',
    })
    expect(
      resolveSessionChoice(
        { model: { provider: 'p', model: 'cheap' }, permission: 'workspace-write' },
        { preset: 'ptc', model: MODEL, permission: 'read-only' },
      ),
    ).toEqual({
      preset: 'ptc',
      model: { provider: 'p', model: 'cheap' },
      permission: 'workspace-write',
    })
    expect(resolveSessionChoice({ preset: 'minimal' }, undefined)).toEqual({ preset: 'minimal' })
  })

  it('documentWithChoice / documentChoices：按开关剔除、全开原样返回、列举工作流与卡片', () => {
    const plain = doc({ nodes: [trigger({ session: 'last' })], settings: { runState: true } })
    expect(documentChoices(plain)).toEqual([])
    expect(documentWithChoice(plain, { workflow: DEFAULT_CHOICE_KEEP })).toBe(plain)

    const chosen = doc({
      nodes: [
        trigger({ session: 'last', model: MODEL }),
        trigger({ preset: 'ptc', permission: 'read-only' }),
      ],
      settings: { runState: true, preset: 'ptc', model: MODEL, permission: 'x' },
    })
    expect(
      documentWithChoice(chosen, { workflow: { model: true, preset: true, permission: true } }),
    ).toBe(chosen)

    const kept = documentWithChoice(chosen, { workflow: DEFAULT_CHOICE_KEEP })
    expect(kept.settings).toEqual({ runState: true, permission: 'x' })
    expect(kept.nodes.map((n) => (n.data as TriggerData).launch)).toEqual([
      { session: 'last' },
      { permission: 'read-only' },
    ])

    const none = documentWithChoice(chosen, {
      workflow: { model: false, preset: false, permission: false },
    })
    expect(none.settings).toEqual({ runState: true })
    expect(documentChoices(none)).toEqual([])
    expect(
      documentWithChoice(doc({ settings: { model: MODEL } }), { workflow: DEFAULT_CHOICE_KEEP })
        .settings,
    ).toBeUndefined()

    const spots = documentChoices(
      doc({
        nodes: [trigger({ model: MODEL }), trigger({ session: 'last' })],
        settings: { preset: 'ptc' },
      }),
    )
    expect(spots.map((s) => s.choice)).toEqual([{ preset: 'ptc' }, { model: MODEL }])
    expect(spots[0]?.node).toBeUndefined()
    expect(spots[1]?.node).toBeDefined()
  })

  it('sessionAgent / readSessionAgent / readOrigin：过滤非法回退项并随来源读回', () => {
    expect(sessionAgent({}, [])).toBeUndefined()
    expect(sessionAgent({ preset: 'ptc' }, [{ kind: 'preset', preset: 'ptc' }])).toEqual({
      preset: 'ptc',
      fallbacks: [{ kind: 'preset', preset: 'ptc' }],
    })
    expect(sessionAgent({ model: MODEL }, [])).toEqual({ model: MODEL })

    const agent = readSessionAgent({
      model: MODEL,
      permission: 'read-only',
      fallbacks: [
        { kind: 'unsupported' },
        { kind: 'model', provider: 'deepseek', model: 'v4' },
        { kind: 'permission', permission: 'read-only' },
        { kind: 'permissionUnsupported', permission: 'read-only' },
        { kind: 'permission' },
        { kind: 'whatever' },
        { kind: 'preset' },
        'x',
      ],
    })
    expect(agent).toEqual({
      model: MODEL,
      permission: 'read-only',
      fallbacks: [
        { kind: 'unsupported' },
        { kind: 'model', provider: 'deepseek', model: 'v4' },
        { kind: 'permission', permission: 'read-only' },
        { kind: 'permissionUnsupported', permission: 'read-only' },
      ],
    })
    expect(readSessionAgent({ fallbacks: [] })).toBeUndefined()
    expect(readOrigin({ channel: 'manual', agent })).toEqual({ channel: 'manual', agent })
    expect(readOrigin({ channel: 'manual', agent: 'ptc' })).toEqual({ channel: 'manual' })
  })

  it('sessionTitle：三段分钟级格式，前两段超长截断加省略号', () => {
    expect(sessionTitle('日报汇总', '工作日夜巡', new Date(2026, 10, 19, 2, 30))).toBe(
      '日报汇总 · 工作日夜巡 · 11-19 02:30',
    )
    const long = '一'.repeat(TITLE_PART_MAX + 5)
    const [workflow, via, time] = sessionTitle(long, long, new Date(2026, 10, 19, 9, 0)).split(
      ' · ',
    )
    expect([...(workflow ?? '')]).toHaveLength(TITLE_PART_MAX)
    expect(workflow?.endsWith('…')).toBe(true)
    expect([...(via ?? '')]).toHaveLength(TITLE_PART_MAX)
    expect(time).toBe('11-19 09:00')
  })
})
