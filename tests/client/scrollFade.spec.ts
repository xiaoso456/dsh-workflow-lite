/**
 * `src/client/ui/kit/scrollFade.ts`：单容器挂载、遮罩写到容器自身（不写到子元素）、没变不重写、到头拿掉，以及卸载清理。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachScrollFade } from '../../src/client/ui/kit/scrollFade.ts'

/** 只记写进去的遮罩。 */
const recorder = (into: string[]): object => ({
  set maskImage(value: string) {
    into.push(value)
  },
})
const mask = (top: number, bottom: number): string =>
  `linear-gradient(to bottom, transparent 0, #000 ${top}px, #000 calc(100% - ${bottom}px), transparent 100%)`

describe('attachScrollFade', () => {
  const originalRaf = globalThis.requestAnimationFrame
  const originalCancel = globalThis.cancelAnimationFrame
  const originalRo = globalThis.ResizeObserver
  const originalMo = globalThis.MutationObserver

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRaf
    globalThis.cancelAnimationFrame = originalCancel
    globalThis.ResizeObserver = originalRo
    globalThis.MutationObserver = originalMo
  })

  it('只在滚动容器自身写入遮罩，ResizeObserver 触发时不污染子元素并正确清理', () => {
    let roCallback: ResizeObserverCallback | undefined
    const observed: Element[] = []
    const roDisconnect = vi.fn()
    const moDisconnect = vi.fn()
    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextId = 1

    globalThis.requestAnimationFrame = (cb) => {
      const id = nextId++
      rafQueue.set(id, cb)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id)
    }
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb
      }
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {
        roDisconnect()
      }
    } as unknown as typeof ResizeObserver
    globalThis.MutationObserver = class {
      observe() {}
      disconnect() {
        moDisconnect()
      }
      takeRecords() {
        return []
      }
    } as unknown as typeof MutationObserver

    const styles: string[] = []
    const childStyles: string[] = []
    const listeners = new Map<string, EventListenerOrEventListenerObject>()
    const child = {
      style: recorder(childStyles),
    } as unknown as Element
    const element = {
      isConnected: true,
      scrollTop: 10,
      scrollHeight: 200,
      clientHeight: 100,
      firstElementChild: child,
      style: recorder(styles),
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as HTMLElement

    const detach = attachScrollFade(element)
    // 挂载当下（React 提交期）不读 scrollTop / scrollHeight，等 ResizeObserver 在排版后、画前写入。
    expect(styles).toEqual([])
    expect(observed).toEqual([element, child])

    // 首次 ResizeObserver 回调：写入容器自身的遮罩，子元素样式不被污染。
    ;(roCallback as ResizeObserverCallback | undefined)?.(
      [{ target: element } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    )
    expect(styles).toEqual([mask(10, 24)])
    expect(childStyles).toEqual([])

    // 模拟子元素触发 ResizeObserver：遮罩应更新在容器 element 上，子元素样式不被写入。
    ;(element as unknown as { scrollTop: number }).scrollTop = 90
    ;(roCallback as ResizeObserverCallback | undefined)?.(
      [{ target: child } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    )

    expect(styles).toEqual([mask(10, 24), mask(24, 10)])
    expect(childStyles).toEqual([])

    // 两头都到底（内容放得下）：拿掉遮罩；再报一次同样的大小不重写。
    Object.assign(element, { scrollTop: 0, scrollHeight: 100 })
    for (let i = 0; i < 2; i += 1) {
      ;(roCallback as ResizeObserverCallback | undefined)?.([], {} as ResizeObserver)
    }
    expect(styles).toEqual([mask(10, 24), mask(24, 10), 'none'])

    // 再排一帧后立即卸载：应取消未执行的 rAF 并断开监听与观察器。
    ;(listeners.get('scroll') as EventListener)(new Event('scroll'))
    expect(rafQueue.size).toBe(1)
    detach()
    expect(rafQueue.size).toBe(0)
    expect(listeners.size).toBe(0)
    expect(roDisconnect).toHaveBeenCalledTimes(1)
    expect(moDisconnect).toHaveBeenCalledTimes(1)
  })
})
