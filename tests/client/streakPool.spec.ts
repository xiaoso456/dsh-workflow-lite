import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acquireStreakSlot,
  configureStreakSlot,
  MAX_STREAKS,
  prewarmStreakPool,
  releaseStreakSlot,
} from '../../src/client/ui/faces/streakPool.ts'

interface FakeEl {
  tagName: string
  className: string
  parentNode: FakeEl | null
  isConnected: boolean
  children: FakeEl[]
  attrs: Map<string, string>
  styles: Map<string, string>
  appendChild: (child: FakeEl) => FakeEl
  setAttribute: (k: string, v: string) => void
  removeAttribute: (k: string) => void
  getAttribute: (k: string) => string | null
  style: { setProperty: (k: string, v: string) => void }
}

function makeEl(tagName: string): FakeEl {
  const attrs = new Map<string, string>()
  const styles = new Map<string, string>()
  const el: FakeEl = {
    tagName,
    className: '',
    parentNode: null,
    isConnected: true,
    children: [],
    attrs,
    styles,
    appendChild(child: FakeEl) {
      child.parentNode = el
      el.children.push(child)
      return child
    },
    setAttribute(k: string, v: string) {
      attrs.set(k, v)
    },
    removeAttribute(k: string) {
      attrs.delete(k)
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null
    },
    style: {
      setProperty(k: string, v: string) {
        styles.set(k, v)
      },
    },
  }
  return el
}

describe('streakPool — 光带 DOM 槽位复用池', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => makeEl(tag),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('归还后再次借用复用同一个 DOM 节点，不再触发 appendChild，且交替入场相位', () => {
    const layer = makeEl('div')
    const slot1 = acquireStreakSlot(layer as unknown as HTMLElement)
    expect(layer.children).toHaveLength(1)
    expect(slot1.spans).toHaveLength(MAX_STREAKS)
    const phase1 = (slot1.root as unknown as FakeEl).getAttribute('data-enter')
    expect(phase1 === 'a' || phase1 === 'b').toBe(true)

    configureStreakSlot(slot1, 'var(--wl-line-flow)', 10, 1)
    expect((slot1.spans[0] as unknown as FakeEl).getAttribute('data-testid')).toBe('wl-flow-streak')
    expect((slot1.spans[1] as unknown as FakeEl).getAttribute('data-testid')).toBeNull()

    // 归还：不摘 DOM，只标记 data-idle 并清掉 data-testid。
    releaseStreakSlot(layer as unknown as HTMLElement, slot1)
    expect(layer.children).toHaveLength(1)
    expect((slot1.root as unknown as FakeEl).getAttribute('data-idle')).toBe('true')
    expect((slot1.spans[0] as unknown as FakeEl).getAttribute('data-testid')).toBeNull()

    // 再借：拿回同一个槽位，不增加 DOM，相位翻转以重放淡入关键帧。
    const slot2 = acquireStreakSlot(layer as unknown as HTMLElement)
    expect(slot2).toBe(slot1)
    expect(layer.children).toHaveLength(1)
    expect((slot2.root as unknown as FakeEl).getAttribute('data-idle')).toBeNull()
    expect((slot2.root as unknown as FakeEl).getAttribute('data-enter')).not.toBe(phase1)
  })

  it('prewarmStreakPool 一次预热空闲槽位且幂等，后续借用零 DOM 插入', () => {
    const layer = makeEl('div')
    prewarmStreakPool(layer as unknown as HTMLElement, 4)
    expect(layer.children).toHaveLength(4)
    for (const child of layer.children) {
      expect(child.getAttribute('data-idle')).toBe('true')
    }
    // 重复预热同一个标签层不重复追加
    prewarmStreakPool(layer as unknown as HTMLElement, 4)
    expect(layer.children).toHaveLength(4)

    const borrowed = acquireStreakSlot(layer as unknown as HTMLElement)
    expect(layer.children).toHaveLength(4)
    expect((borrowed.root as unknown as FakeEl).getAttribute('data-idle')).toBeNull()
  })
})
