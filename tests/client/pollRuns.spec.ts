/**
 * `pollRuns`：运行实例页的定时刷新——按间隔调、页面不可见时跳过、stop 后不再调。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { pollRuns } from '../../src/client/ui/hub/runs/pollRuns.ts'

describe('pollRuns', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('按间隔调用 load；stop 之后不再调', () => {
    vi.useFakeTimers()
    const load = vi.fn()
    const stop = pollRuns(load, { ms: 1000, visible: () => true })
    vi.advanceTimersByTime(3000)
    expect(load).toHaveBeenCalledTimes(3)
    stop()
    vi.advanceTimersByTime(3000)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('页面不可见时跳过，恢复可见后继续', () => {
    vi.useFakeTimers()
    const load = vi.fn()
    let visible = false
    const stop = pollRuns(load, { ms: 1000, visible: () => visible })
    vi.advanceTimersByTime(2000)
    expect(load).not.toHaveBeenCalled()
    visible = true
    vi.advanceTimersByTime(1000)
    expect(load).toHaveBeenCalledTimes(1)
    stop()
  })

  it('默认间隔是 RUN_POLL_MS（5 秒）', () => {
    vi.useFakeTimers()
    const load = vi.fn()
    const stop = pollRuns(load, { visible: () => true })
    vi.advanceTimersByTime(4999)
    expect(load).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(load).toHaveBeenCalledTimes(1)
    stop()
  })
})
