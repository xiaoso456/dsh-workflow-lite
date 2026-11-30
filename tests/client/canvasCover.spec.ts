/**
 * `src/client/ui/motion/canvasCover.ts`：切换时只取消自己登记的 renderer 淡入，不重新枚举动画。
 */

import { describe, expect, it, vi } from 'vitest'
import { RendererFadeRegistry } from '../../src/client/ui/motion/canvasCover.ts'

function deferred(): {
  finished: Promise<void>
  resolve: () => void
  reject: (reason: unknown) => void
} {
  let resolve: () => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const finished = new Promise<void>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { finished, resolve, reject }
}

describe('RendererFadeRegistry', () => {
  it('取消登记过的淡入一次后忘记句柄', () => {
    const renderer = {}
    const pending = deferred()
    const cancel = vi.fn()
    const registry = new RendererFadeRegistry()

    registry.track(renderer, { cancel, finished: pending.finished })
    registry.cancel(renderer)
    registry.cancel(renderer)

    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('旧淡入结束不会清掉后来登记的淡入', async () => {
    const renderer = {}
    const previous = deferred()
    const current = deferred()
    const cancelPrevious = vi.fn()
    const cancelCurrent = vi.fn()
    const registry = new RendererFadeRegistry()

    registry.track(renderer, { cancel: cancelPrevious, finished: previous.finished })
    registry.track(renderer, { cancel: cancelCurrent, finished: current.finished })
    previous.resolve()
    await previous.finished
    registry.cancel(renderer)

    expect(cancelPrevious).toHaveBeenCalledTimes(1)
    expect(cancelCurrent).toHaveBeenCalledTimes(1)
  })

  it.each(['fulfilled', 'rejected'] as const)('淡入 %s 后清理句柄', async (outcome) => {
    const renderer = {}
    const pending = deferred()
    const cancel = vi.fn()
    const registry = new RendererFadeRegistry()

    registry.track(renderer, { cancel, finished: pending.finished })
    if (outcome === 'fulfilled') pending.resolve()
    else pending.reject(new Error('canceled'))
    await pending.finished.catch(() => {})
    await Promise.resolve()
    registry.cancel(renderer)

    expect(cancel).not.toHaveBeenCalled()
  })
})
