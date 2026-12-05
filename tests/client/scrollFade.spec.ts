/**
 * `src/client/ui/kit/scrollFade.ts`：单容器挂载、变量写到容器自身（不写到子元素）及卸载清理。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachScrollFade } from '../../src/client/ui/kit/scrollFade.ts'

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

  it('只在滚动容器自身写入渐隐变量，ResizeObserver 触发时不污染子元素并正确清理', () => {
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

    const styles = new Map<string, string>()
    const childStyles = new Map<string, string>()
    const listeners = new Map<string, EventListenerOrEventListenerObject>()
    const child = {
      style: { setProperty: (k: string, v: string) => childStyles.set(k, v) },
    } as unknown as Element
    const element = {
      isConnected: true,
      scrollTop: 10,
      scrollHeight: 200,
      clientHeight: 100,
      firstElementChild: child,
      style: { setProperty: (k: string, v: string) => styles.set(k, v) },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as HTMLElement

    const detach = attachScrollFade(element)
    expect(styles.get('--wl-fade-top')).toBe('10px')
    expect(styles.get('--wl-fade-bottom')).toBe('24px')
    expect(observed).toEqual([element, child])

    // 模拟子元素触发 ResizeObserver：变量应更新在容器 element 上，子元素样式不被写入。
    ;(element as unknown as { scrollTop: number }).scrollTop = 90
    ;(roCallback as ResizeObserverCallback | undefined)?.(
      [{ target: child } as ResizeObserverEntry],
      {} as ResizeObserver,
    )
    for (const cb of rafQueue.values()) cb(0)
    rafQueue.clear()

    expect(styles.get('--wl-fade-top')).toBe('24px')
    expect(styles.get('--wl-fade-bottom')).toBe('10px')
    expect(childStyles.size).toBe(0)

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
