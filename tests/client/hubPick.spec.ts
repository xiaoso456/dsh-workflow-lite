/**
 * `src/client/model/hubPick.ts`：工作流中心左栏点选的连点合并与目标解析。
 */
import { describe, expect, it } from 'vitest'
import {
  HUB_PICK_DEFER_MS,
  HUB_PICK_RAPID_WINDOW_MS,
  hubPickDeferMs,
  resolveHubPick,
} from '../../src/client/model/hubPick.ts'

describe('hubPick', () => {
  it('空闲单点零合并等待，快速连点或冷预读在途时并入短窗口', () => {
    expect(hubPickDeferMs({ now: 1000, lastPickAt: 0, priming: false })).toBe(0)
    expect(
      hubPickDeferMs({ now: 1000 + HUB_PICK_RAPID_WINDOW_MS, lastPickAt: 1000, priming: false }),
    ).toBe(0)
    expect(hubPickDeferMs({ now: 1080, lastPickAt: 1000, priming: false })).toBe(HUB_PICK_DEFER_MS)
    expect(hubPickDeferMs({ now: 2000, lastPickAt: 1000, priming: true })).toBe(HUB_PICK_DEFER_MS)
  })

  it('resolveHubPick 分离左栏高亮与右栏已落定项，条目消失时平滑回退', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const keyOf = (item: { id: string }) => item.id

    // 冷加载途中：左栏已高亮新项 c，右栏仍展示已落定的 a。
    expect(resolveHubPick({ items, keyOf, highlighted: 'c', committed: 'a' })).toEqual({
      highlighted: { id: 'c' },
      committed: { id: 'a' },
    })

    // 高亮项被筛选掉时回退到已落定项；两者都不在时回退到第一项。
    expect(resolveHubPick({ items, keyOf, highlighted: 'gone', committed: 'b' })).toEqual({
      highlighted: { id: 'b' },
      committed: { id: 'b' },
    })
    expect(resolveHubPick({ items, keyOf, highlighted: 'gone', committed: 'also-gone' })).toEqual({
      highlighted: { id: 'a' },
      committed: { id: 'a' },
    })
    expect(resolveHubPick({ items: [], keyOf, highlighted: 'a', committed: 'a' })).toEqual({
      highlighted: undefined,
      committed: undefined,
    })
  })
})
