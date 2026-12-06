import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  expectCanvasMove,
  holdCanvasMove,
  isCanvasMoving,
  isPointerPanning,
  isProgrammaticFlight,
  onPointerPanningChange,
  resetCanvasMoving,
  setCanvasMoving,
  setPointerPanning,
  whenStill,
} from '../../src/client/ui/motion/canvasMoving.ts'

describe('canvasMoving — 视口移动与滚轮连贯保持', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetCanvasMoving()
  })
  afterEach(() => {
    resetCanvasMoving()
    vi.useRealTimers()
  })

  it('holdCanvasMove 把连续滚轮合并成一次停稳回调，不在两次滚轮间隙提前触发 whenStill', () => {
    const settled = vi.fn()
    holdCanvasMove(280)
    setCanvasMoving(true)
    whenStill(settled)
    expect(isCanvasMoving()).toBe(true)

    // 第一次动画 150ms 后停下，但保持期还没过：不触发 whenStill。
    vi.advanceTimersByTime(150)
    setCanvasMoving(false)
    expect(isCanvasMoving()).toBe(true)
    expect(settled).not.toHaveBeenCalled()

    // 70ms 后又来一格滚轮，刷新保持窗口。
    vi.advanceTimersByTime(70)
    holdCanvasMove(280)
    setCanvasMoving(true)
    vi.advanceTimersByTime(150)
    setCanvasMoving(false)
    expect(settled).not.toHaveBeenCalled()

    // 等保持窗口走完：只触发一次 whenStill。
    vi.advanceTimersByTime(130)
    expect(isCanvasMoving()).toBe(false)
    expect(settled).toHaveBeenCalledTimes(1)
  })

  it('resetCanvasMoving 立刻结束保持态并放行排队的收尾任务，定时器不再二次触发', () => {
    const settled = vi.fn()
    holdCanvasMove(280)
    whenStill(settled)
    expect(isCanvasMoving()).toBe(true)
    expect(settled).not.toHaveBeenCalled()

    resetCanvasMoving()
    expect(isCanvasMoving()).toBe(false)
    expect(settled).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    expect(settled).toHaveBeenCalledTimes(1)
  })

  it('程序飞行态与手动拖拽态相互独立：程序平移不触发 pointerPanning，停稳后两者均归零', () => {
    const pointerChanges = vi.fn()
    const unsub = onPointerPanningChange(pointerChanges)
    try {
      expectCanvasMove(500, { flight: true })
      expect(isCanvasMoving()).toBe(true)
      expect(isProgrammaticFlight()).toBe(true)
      expect(isPointerPanning()).toBe(false)
      expect(pointerChanges).not.toHaveBeenCalled()

      setCanvasMoving(false)
      expect(isCanvasMoving()).toBe(false)
      expect(isProgrammaticFlight()).toBe(false)

      setPointerPanning(true)
      setCanvasMoving(true)
      expect(isPointerPanning()).toBe(true)
      expect(pointerChanges).toHaveBeenCalledTimes(1)

      setCanvasMoving(false)
      expect(isPointerPanning()).toBe(false)
      expect(pointerChanges).toHaveBeenCalledTimes(2)
    } finally {
      unsub()
    }
  })
})
