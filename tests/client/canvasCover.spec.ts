/**
 * `src/client/ui/motion/canvasSession.tsx`：`CanvasSession` 的多实例隔离、缩放读数快照稳定性与切图清理。
 */

import { describe, expect, it, vi } from 'vitest'
import { CanvasSession } from '../../src/client/ui/motion/canvasSession.tsx'

describe('CanvasSession', () => {
  it('初始态为未落定，挂上并摆好后才落定且快照引用保持稳定', () => {
    const session = new CanvasSession()
    const canvasId = Symbol('canvas')
    const listener = vi.fn()
    session.subscribeZoom(listener)

    const initial = session.getZoomReadout()
    expect(initial).toEqual({ settled: false, zoom: null })

    session.mountCanvas(canvasId)
    // 仍然未摆好且 zoom 仍为 null：快照对象不换引用也不重复通知。
    expect(session.getZoomReadout()).toBe(initial)
    expect(listener).not.toHaveBeenCalled()

    session.reportPlaced(canvasId, true, 0.75)
    expect(listener).toHaveBeenCalledTimes(1)
    const settled = session.getZoomReadout()
    expect(settled).toEqual({ settled: true, zoom: null })

    // 正常平移缩放不断上报 settled: true，引用稳定且不触发订阅重渲染。
    session.reportPlaced(canvasId, true, 1.25)
    expect(session.getZoomReadout()).toBe(settled)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('lockZoom 后即便新图是空图或缩放值未变，reportPlaced 也能解冻缩放读数', () => {
    const session = new CanvasSession()
    const showCanvas = Symbol('show')
    session.mountCanvas(showCanvas)
    session.reportPlaced(showCanvas, true, 0.8)
    expect(session.getZoomReadout().settled).toBe(true)

    // 切图开始：锁定缩放读数并沿用最后一次缩放值 0.8。
    session.lockZoom()
    expect(session.getZoomReadout()).toEqual({ settled: false, zoom: 0.8 })

    // 切到新图（例如空图没有调用 setViewport）后由 place() 显式上报落定。
    session.reportPlaced(showCanvas, true, 0.8)
    expect(session.getZoomReadout().settled).toBe(true)
  })

  it('两个视图的 CanvasSession 互不干扰', () => {
    const a = new CanvasSession()
    const b = new CanvasSession()
    const idA = Symbol('a')
    const idB = Symbol('b')

    a.mountCanvas(idA)
    b.mountCanvas(idB)
    a.reportPlaced(idA, true, 1)
    b.reportPlaced(idB, true, 0.5)

    a.lockZoom()
    expect(a.getZoomReadout()).toEqual({ settled: false, zoom: 1 })
    expect(b.getZoomReadout().settled).toBe(true)

    a.dispose()
    expect(b.getZoomReadout().settled).toBe(true)
  })

  it('unmountCanvas 清光全部画布后回到未落定并解除遗留锁', () => {
    const session = new CanvasSession()
    const id = Symbol('c')
    session.mountCanvas(id)
    session.reportPlaced(id, true, 1.5)
    session.lockZoom()

    session.unmountCanvas(id)
    expect(session.getZoomReadout()).toEqual({ settled: false, zoom: 1.5 })
  })

  it('zoom bridge：按百分比取整变化才通知，主画布切换与卸载时回退干净', () => {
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
    expect(session.getLiveZoom()).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)

    // 微小浮点抖动（四舍五入仍为 100%）：不重复通知。
    session.reportLiveZoom(edit, 1.004)
    expect(session.getLiveZoom()).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)

    session.zoomIn()
    session.zoomOut()
    expect(editZoomIn).toHaveBeenCalledTimes(1)
    expect(editZoomOut).toHaveBeenCalledTimes(1)

    // 交接期切主画布到 show：忽略旧 edit 的迟到上报。
    session.registerZoomControl(show, { zoomIn: showZoomIn, zoomOut: showZoomOut })
    session.setPrimaryCanvas(show)
    session.reportLiveZoom(edit, 0.5)
    expect(session.getLiveZoom()).toBe(1)

    session.reportLiveZoom(show, 0.8)
    expect(session.getLiveZoom()).toBe(0.8)
    expect(listener).toHaveBeenCalledTimes(2)

    session.zoomIn()
    expect(showZoomIn).toHaveBeenCalledTimes(1)
    expect(editZoomIn).toHaveBeenCalledTimes(1)

    // 卸载 show 后主画布回退到仍在的 edit，dispose 清空状态。
    session.unregisterZoomControl(show)
    session.zoomOut()
    expect(editZoomOut).toHaveBeenCalledTimes(2)

    session.dispose()
    expect(session.getLiveZoom()).toBeNull()
  })
})
