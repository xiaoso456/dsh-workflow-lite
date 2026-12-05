import { describe, expect, it } from 'vitest'
import {
  EMPTY_ORDER,
  type HistoryOrder,
  type HistorySide,
  reconcileOrder,
  redoStep,
  type SideHistory,
  undoStep,
} from '../../src/client/model/runHistory.ts'

const side = (past: number, future: number, seq: number): SideHistory => ({ past, future, seq })
const both = (graph: SideHistory, state: SideHistory): Record<HistorySide, SideHistory> => ({
  graph,
  state,
})

describe('撤销排成一条：图和状态', () => {
  it('按真实发生顺序记录，撤销与重做交替指向最新一侧，空栈返回 null', () => {
    const none = both(side(0, 0, 0), side(0, 0, 0))
    expect(undoStep(EMPTY_ORDER, none)).toBeNull()
    expect(redoStep(EMPTY_ORDER, none)).toBeNull()

    let order: HistoryOrder = EMPTY_ORDER
    let now = none
    const step = (next: Record<HistorySide, SideHistory>) => {
      const result = reconcileOrder(order, now, next)
      order = result.order
      now = next
    }
    step(both(side(1, 0, 1), side(0, 0, 0)))
    step(both(side(1, 0, 1), side(1, 0, 1)))
    step(both(side(2, 0, 2), side(1, 0, 1)))
    expect(order.past).toEqual(['graph', 'state', 'graph'])

    const undone = undoStep(order, now)
    expect(undone?.side).toBe('graph')
    order = undone?.order ?? order
    now = both(side(1, 1, 2), side(1, 0, 1))
    expect(reconcileOrder(order, now, now).order).toBe(order)
    expect(undoStep(order, now)?.side).toBe('state')
    expect(redoStep(order, now)?.side).toBe('graph')
  })

  it('撤销后另一边新增改动时作废重做并通知丢弃重做栈', () => {
    const order: HistoryOrder = { past: ['state'], future: ['graph'] }
    const result = reconcileOrder(
      order,
      both(side(0, 1, 1), side(1, 0, 1)),
      both(side(0, 1, 1), side(2, 0, 2)),
    )
    expect(result.order).toEqual({ past: ['state', 'state'], future: [] })
    expect(result.dropFuture).toEqual(['graph'])
  })

  it('单侧清空时剔除对应步数；满上限继续压入时挤掉最早步', () => {
    const cleared = reconcileOrder(
      { past: ['graph', 'state', 'graph'], future: ['state'] },
      both(side(2, 0, 5), side(1, 1, 3)),
      both(side(0, 0, 5), side(1, 1, 3)),
    )
    expect(cleared.order).toEqual({ past: ['state'], future: ['state'] })

    const capped = reconcileOrder(
      { past: ['graph', 'state', 'graph'], future: [] },
      both(side(2, 0, 7), side(1, 0, 1)),
      both(side(2, 0, 8), side(1, 0, 1)),
    )
    expect(capped.order.past).toEqual(['state', 'graph', 'graph'])
  })

  it('顺序之外压入的基线恢复改动补到最前面', () => {
    const result = reconcileOrder(
      { past: ['state'], future: [] },
      both(side(0, 0, 0), side(1, 0, 1)),
      both(side(1, 0, 0), side(1, 0, 1)),
    )
    expect(result.order.past).toEqual(['graph', 'state'])
  })
})
