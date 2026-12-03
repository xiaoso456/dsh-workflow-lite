import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import { triggerCardNow } from '../../src/client/model/triggerCardNow.ts'
import { triggerCard } from '../../src/client/ui/show/ShowTriggerCard.tsx'
import { TriggerContext, type TriggerEnv } from '../../src/client/ui/trigger/triggerEnv.ts'
import type { TriggerData, TriggerNode } from '../../src/shared/types.ts'
import type { TriggerView } from '../../src/shared/wire/trigger.ts'

const t = (key: LocaleKey): string => zh[key]
const NOW = new Date(2026, 11, 3, 14, 0).getTime()
const at = (hours: number, minutes = 0): number => new Date(2026, 11, 3, hours, minutes).getTime()
const view = (over: Partial<TriggerView>): TriggerView => ({
  node: 'n',
  enabled: true,
  state: 'waiting',
  ...over,
})

describe('触发卡短卡的「当前状态」', () => {
  it('还没读到现场不显示；关着一句话；出问题给原因', () => {
    expect(triggerCardNow(t, undefined, 'schedule', NOW)).toEqual({ kind: 'none' })
    expect(triggerCardNow(t, view({ state: 'off', enabled: false }), 'schedule', NOW)).toEqual({
      kind: 'off',
      text: '已关闭，不会触发。',
    })
    expect(
      triggerCardNow(t, view({ state: 'stopped', problem: '连续 3 次失败' }), 'listen', NOW),
    ).toEqual({ kind: 'problem', text: '连续 3 次失败' })
  })

  it('按触发源给字段', () => {
    expect(triggerCardNow(t, view({ next: at(16, 30) }), 'schedule', NOW)).toEqual({
      kind: 'rows',
      rows: [{ label: '下次触发', value: '今天 16:30' }],
    })
    expect(
      triggerCardNow(
        t,
        view({ checked: { at: at(13), met: false }, next: at(14, 30) }),
        'check',
        NOW,
      ),
    ).toEqual({
      kind: 'rows',
      rows: [
        { label: '上次检查', value: '今天 13:00 · 未满足' },
        { label: '下次检查', value: '今天 14:30' },
      ],
    })
    expect(
      triggerCardNow(
        t,
        view({ state: 'listening', since: at(9), line: { at: at(13), text: 'ERROR db' } }),
        'listen',
        NOW,
      ),
    ).toEqual({
      kind: 'rows',
      rows: [
        { label: '运行自', value: '今天 09:00' },
        { label: '最新输出', value: 'ERROR db', mono: true },
      ],
    })
    expect(
      triggerCardNow(
        t,
        view({ upstreamWorkflow: '夜巡', upstream: { id: 'r1', status: 'running', at: at(13) } }),
        'after',
        NOW,
      ),
    ).toEqual({
      kind: 'rows',
      rows: [{ label: '上游', value: '夜巡', upstream: { id: 'r1', status: 'running' } }],
    })
    expect(triggerCardNow(t, view({ state: 'listening', queued: 3 }), 'http', NOW)).toEqual({
      kind: 'rows',
      rows: [{ label: '排队', value: '3 个' }],
    })
    expect(triggerCardNow(t, view({ state: 'listening' }), 'http', NOW)).toEqual({ kind: 'none' })
  })
})

describe('触发卡短卡', () => {
  const node = (data: Partial<TriggerData>): TriggerNode => ({
    id: 'n',
    type: 'wfTrigger',
    position: { x: 0, y: 0 },
    data: {
      enabled: true,
      label: '日志报错',
      source: { kind: 'listen', command: 'tail -F app.log' },
      ...data,
    } as TriggerData,
  })
  const render = (
    trigger: TriggerNode,
    live: TriggerView | undefined,
    origin?: { channel: 'listen'; trigger: { id: string; name: string }; firedAt: number },
  ): string => {
    const env =
      live === undefined
        ? null
        : ({ workflow: 'w', triggers: { view: () => live } } as unknown as TriggerEnv)
    const [, body] = triggerCard({ t, workflows: undefined, runOrigin: origin }, trigger)
    return renderToStaticMarkup(createElement(TriggerContext.Provider, { value: env }, body))
  }

  it('模板视图：触发方式带命令，最近一条没看过的失败铺底，卡底去工作流中心', () => {
    const html = render(
      node({}),
      view({
        state: 'listening',
        since: at(9),
        lastFailure: at(13),
        last: {
          id: 'f',
          workflow: 'w',
          node: 'n',
          name: '日志报错',
          at: at(13),
          outcome: 'failed',
          reason: '会话被占用',
          channel: 'listen',
        },
      }),
    )
    expect(html).toContain('tail -F app.log')
    expect(html).toContain('失败 · 会话被占用')
    expect(html).toMatch(/data-outcome="failed" data-new="true"/)
    expect(html).toContain('wl-show-trigger-card-hub')
    expect(html).not.toContain('查看实例')
  })

  it('模板视图：没有记录写「暂无触发记录」', () => {
    expect(render(node({}), view({ state: 'listening' }))).toContain('暂无触发记录')
  })

  it('实例视图：只说本实例是不是它触发的，没有最近触发和卡底', () => {
    const mine = render(node({}), undefined, {
      channel: 'listen',
      trigger: { id: 'n', name: '日志报错' },
      firedAt: at(9),
    })
    expect(mine).toContain('本实例由此触发器于')
    expect(mine).not.toContain('最近触发')
    expect(mine).not.toContain('wl-show-trigger-card-hub')
    const other = render(node({}), undefined, {
      channel: 'listen',
      trigger: { id: 'x', name: '别的' },
      firedAt: at(9),
    })
    expect(other).not.toContain('当前状态')
  })
})
