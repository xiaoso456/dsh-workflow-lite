/**
 * `src/client/model/hubSwitch.ts`：工作流中心切页调度与两层滑移过渡状态机。
 */
import { describe, expect, it } from 'vitest'
import {
  HUB_RAPID_DEFER_MS,
  HUB_RAPID_WINDOW_MS,
  type HubTransition,
  hubSwitchDeferMs,
  isKeptHubPage,
  type KeptHubPage,
  pageActiveOf,
  recordVisitedPage,
  shouldMountSecondary,
  slotPhaseOf,
} from '../../src/client/model/hubSwitch.ts'

describe('hubSwitch', () => {
  it('区分常驻主页面与按需次页面', () => {
    expect(isKeptHubPage('runs')).toBe(true)
    expect(isKeptHubPage('workflows')).toBe(true)
    expect(isKeptHubPage('triggers')).toBe(true)
    expect(isKeptHubPage('memories')).toBe(true)
    expect(isKeptHubPage('discover')).toBe(true)
    expect(isKeptHubPage('storage')).toBe(false)
    expect(isKeptHubPage('settings')).toBe(false)
  })

  it('单次点击零额外等待，快速连切短暂合并以跳过中间过渡', () => {
    expect(hubSwitchDeferMs({ now: 1000, lastPickAt: 0, visited: false })).toBe(0)
    expect(
      hubSwitchDeferMs({ now: 1000 + HUB_RAPID_WINDOW_MS, lastPickAt: 1000, visited: false }),
    ).toBe(0)
    expect(hubSwitchDeferMs({ now: 1050, lastPickAt: 1000, visited: false })).toBe(
      HUB_RAPID_DEFER_MS,
    )
    expect(hubSwitchDeferMs({ now: 1050, lastPickAt: 1000, visited: true })).toBe(
      HUB_RAPID_DEFER_MS,
    )
  })

  it('recordVisitedPage 仅在新增常驻页签时返回新集合', () => {
    const start = new Set<KeptHubPage>(['workflows'])
    expect(recordVisitedPage(start, 'workflows')).toBe(start)
    expect(recordVisitedPage(start, 'settings')).toBe(start)
    expect(recordVisitedPage(start, 'storage')).toBe(start)

    const next = recordVisitedPage(start, 'triggers')
    expect(next).not.toBe(start)
    expect([...next]).toEqual(['workflows', 'triggers'])
    expect(recordVisitedPage(next, 'triggers')).toBe(next)
  })

  it('slotPhaseOf 与 shouldMountSecondary 正确驱动四态交接与次页面退场卸载', () => {
    expect(slotPhaseOf('runs', 'runs', null)).toBe('active')
    expect(slotPhaseOf('triggers', 'runs', null)).toBe('hidden')

    const forward: HubTransition = {
      from: 'workflows',
      to: 'triggers',
      dir: 'forward',
      seq: 1,
      cold: true,
    }
    expect(slotPhaseOf('triggers', 'triggers', forward)).toBe('entering')
    expect(slotPhaseOf('workflows', 'triggers', forward)).toBe('leaving')
    expect(slotPhaseOf('runs', 'triggers', forward)).toBe('hidden')

    // 离开次页面时，退场期间仍保持挂载，退完后自动卸载。
    const leaveSettings: HubTransition = {
      from: 'settings',
      to: 'triggers',
      dir: 'backward',
      seq: 2,
      cold: false,
    }
    expect(shouldMountSecondary('settings', 'triggers', leaveSettings)).toBe(true)
    expect(slotPhaseOf('settings', 'triggers', leaveSettings)).toBe('leaving')
    expect(shouldMountSecondary('storage', 'triggers', leaveSettings)).toBe(false)
    expect(shouldMountSecondary('settings', 'triggers', null)).toBe(false)
  })

  it('pageActiveOf：冷页进场立刻激活，热页进场等过渡落定后再激活刷新', () => {
    expect(pageActiveOf('runs', 'runs', null)).toBe(true)
    expect(pageActiveOf('triggers', 'runs', null)).toBe(false)

    const coldEnter: HubTransition = {
      from: 'workflows',
      to: 'triggers',
      dir: 'forward',
      seq: 1,
      cold: true,
    }
    expect(pageActiveOf('triggers', 'triggers', coldEnter)).toBe(true)
    expect(pageActiveOf('workflows', 'triggers', coldEnter)).toBe(false)

    const warmEnter: HubTransition = {
      from: 'triggers',
      to: 'runs',
      dir: 'backward',
      seq: 2,
      cold: false,
    }
    expect(pageActiveOf('runs', 'runs', warmEnter)).toBe(false)
    expect(pageActiveOf('triggers', 'runs', warmEnter)).toBe(false)
    expect(pageActiveOf('runs', 'runs', null)).toBe(true)
  })
})
