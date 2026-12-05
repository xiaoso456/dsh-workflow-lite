/**
 * `src/client/ui/motion/canvasSession.tsx`：`CanvasSession` 的多实例隔离、缩放读数快照稳定性与切图清理。
 */

import { describe, expect, it, vi } from 'vitest'
import { CanvasSession } from '../../src/client/ui/motion/canvasSession.tsx'

describe('CanvasSession', () => {
  it('缩放读数初始化未落定，落定后引用稳定，lockZoom/unmountCanvas 按生命周期锁解并多实例隔离', () => {
    const a = new CanvasSession()
    const b = new CanvasSession()
    const idA = Symbol('a')
    const idB = Symbol('b')
    const listener = vi.fn()
    a.subscribeZoom(listener)

    const initial = a.getZoomReadout()
    expect(initial).toEqual({ settled: false, zoom: null })
    a.mountCanvas(idA)
    b.mountCanvas(idB)
    expect(a.getZoomReadout()).toBe(initial)
    expect(listener).not.toHaveBeenCalled()

    a.reportPlaced(idA, true, 0.8)
    b.reportPlaced(idB, true, 0.5)
    expect(listener).toHaveBeenCalledTimes(1)
    const settled = a.getZoomReadout()
    expect(settled).toEqual({ settled: true, zoom: null })

    a.reportPlaced(idA, true, 1.25)
    expect(a.getZoomReadout()).toBe(settled)
    expect(listener).toHaveBeenCalledTimes(1)

    a.lockZoom()
    expect(a.getZoomReadout()).toEqual({ settled: false, zoom: 1.25 })
    expect(b.getZoomReadout().settled).toBe(true)

    a.reportPlaced(idA, true, 1.25)
    expect(a.getZoomReadout().settled).toBe(true)

    a.lockZoom()
    a.unmountCanvas(idA)
    expect(a.getZoomReadout()).toEqual({ settled: false, zoom: 1.25 })
    a.dispose()
    expect(b.getZoomReadout().settled).toBe(true)
  })

  it('zoom bridge：按百分比取整变化才通知，主画布切换忽略旧上报并在卸载时回退', () => {
    const session = new CanvasSession()
    const edit = Symbol('edit')
    const show = Symbol('show')
    const editZoomIn = vi.fn()
    const editZoomOut = vi.fn()
    const showZoomIn = vi.fn()
    const showZoomOut = vi.fn()
    const listener = vi.fn()
    session.subscribeLiveZoom(listener)

    session.registerZoomControl(edit, { zoomIn: editZoomIn, zoomOut: editZoomOut })
    session.setPrimaryCanvas(edit)
    session.reportLiveZoom(edit, 1)
    session.reportLiveZoom(edit, 1.004)
    expect(listener).toHaveBeenCalledTimes(1)

    session.zoomIn()
    expect(editZoomIn).toHaveBeenCalledTimes(1)

    session.registerZoomControl(show, { zoomIn: showZoomIn, zoomOut: showZoomOut })
    session.setPrimaryCanvas(show)
    session.reportLiveZoom(edit, 0.5)
    expect(session.getLiveZoom()).toBe(1)

    session.reportLiveZoom(show, 0.8)
    expect(session.getLiveZoom()).toBe(0.8)
    expect(listener).toHaveBeenCalledTimes(2)

    session.zoomIn()
    expect(showZoomIn).toHaveBeenCalledTimes(1)

    session.unregisterZoomControl(show)
    session.zoomOut()
    expect(editZoomOut).toHaveBeenCalledTimes(1)

    session.dispose()
    expect(session.getLiveZoom()).toBeNull()
  })
})
