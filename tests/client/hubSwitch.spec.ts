/**
 * `src/client/model/hubSwitch.ts`：工作流中心切页调度（常驻判断、冷页连切合并窗口、已访问集合维护）。
 */
import { describe, expect, it } from 'vitest'
import {
  HUB_RAPID_DEFER_MS,
  HUB_RAPID_WINDOW_MS,
  hubSwitchDeferMs,
  isKeptHubPage,
  type KeptHubPage,
  recordVisitedPage,
} from '../../src/client/model/hubSwitch.ts'

describe('hubSwitch', () => {
  it('区分常驻主页面与按需次页面', () => {
    expect(isKeptHubPage('runs')).toBe(true)
    expect(isKeptHubPage('workflows')).toBe(true)
    expect(isKeptHubPage('triggers')).toBe(true)
    expect(isKeptHubPage('memories')).toBe(true)
    expect(isKeptHubPage('storage')).toBe(false)
    expect(isKeptHubPage('settings')).toBe(false)
  })

  it('单次点击和切回已常驻页签零额外等待，连切冷页签在窗口内合并', () => {
    expect(hubSwitchDeferMs({ now: 1000, lastPickAt: 0, visited: false })).toBe(0)
    expect(
      hubSwitchDeferMs({ now: 1000 + HUB_RAPID_WINDOW_MS, lastPickAt: 1000, visited: false }),
    ).toBe(0)
    expect(hubSwitchDeferMs({ now: 1050, lastPickAt: 1000, visited: false })).toBe(
      HUB_RAPID_DEFER_MS,
    )
    // 已经常驻的页签只需要翻可见态，就算连点也不多等。
    expect(hubSwitchDeferMs({ now: 1050, lastPickAt: 1000, visited: true })).toBe(0)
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
})
