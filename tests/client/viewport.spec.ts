import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recallViewport, rememberViewport } from '../../src/client/app/viewport.ts'
import { resolveTargetViewport } from '../../src/client/ui/canvas/hooks/useCanvasGeometry.ts'
import { publishZoom } from '../../src/client/ui/canvas/hooks/useWheelZoom.ts'
import { bigGraph } from '../perf/bigGraph.ts'

describe('视口记在浏览器里', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('按图名各记各的，读得回来', () => {
    rememberViewport('a', { x: 10, y: -20, zoom: 0.8 })
    rememberViewport('b', { x: 1, y: 2, zoom: 1.5 })
    expect(recallViewport('a')).toEqual({ x: 10, y: -20, zoom: 0.8 })
    expect(recallViewport('b')).toEqual({ x: 1, y: 2, zoom: 1.5 })
    expect(recallViewport('c')).toBeNull()
  })

  it('记坏了、存储不可用都当没记过', () => {
    store.set('workflow-lite.viewport.bad', '{"x":1,"y":"2","zoom":1}')
    store.set('workflow-lite.viewport.junk', 'not json')
    expect(recallViewport('bad')).toBeNull()
    expect(recallViewport('junk')).toBeNull()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('denied')
        },
        setItem: () => {
          throw new Error('denied')
        },
      },
    })
    expect(recallViewport('a')).toBeNull()
    expect(() => rememberViewport('a', { x: 0, y: 0, zoom: 1 })).not.toThrow()
  })
})

describe('resolveTargetViewport 与 publishZoom', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('resolveTargetViewport 优先使用显式/记忆/文档视口，否则按标称尺寸预估首帧全图视口', () => {
    const doc = bigGraph(1)
    const containerSize = { width: 1200, height: 800 }
    const insets = { left: 0, right: 0 }

    const explicit = { x: 10, y: 20, zoom: 1.2 }
    expect(
      resolveTargetViewport({
        doc,
        sizes: new Map(),
        viewKey: undefined,
        insets,
        containerSize,
        explicitViewport: explicit,
      }),
    ).toEqual({ viewport: explicit, exact: true })

    const saved = { x: 120, y: -40, zoom: 0.9 }
    expect(
      resolveTargetViewport({
        doc: { ...doc, viewport: saved },
        sizes: new Map(),
        viewKey: undefined,
        insets,
        containerSize,
      }),
    ).toEqual({ viewport: saved, exact: true })

    const recalled = { x: 50, y: 60, zoom: 1.1 }
    rememberViewport('wf-demo', recalled)
    expect(
      resolveTargetViewport({
        doc: { ...doc, viewport: { x: 0, y: 0, zoom: 1 } },
        sizes: new Map(),
        viewKey: 'wf-demo',
        insets,
        containerSize,
      }),
    ).toEqual({ viewport: recalled, exact: true })

    const fitted = resolveTargetViewport({
      doc: { ...doc, viewport: { x: 0, y: 0, zoom: 1 } },
      sizes: new Map(),
      viewKey: 'wf-fresh',
      insets,
      containerSize,
    })
    expect(fitted).not.toBeNull()
    expect(fitted?.exact).toBe(false)
    expect(fitted?.viewport.zoom).toBeGreaterThan(0)
    expect(fitted?.viewport.zoom).toBeLessThanOrEqual(1)

    expect(
      resolveTargetViewport({
        doc: { ...doc, nodes: [], edges: [] },
        sizes: new Map(),
        viewKey: undefined,
        insets,
        containerSize,
      }),
    ).toBeNull()
  })

  it('publishZoom 量化并夹在 [0.4, 1.75]，值不变时不重复写样式', () => {
    class FakeElement {
      current = ''
      writes: string[] = []
      style = {
        getPropertyValue: () => this.current,
        setProperty: (_k: string, v: string) => {
          this.current = v
          this.writes.push(v)
        },
      }
    }
    vi.stubGlobal('HTMLElement', FakeElement)
    vi.stubGlobal('SVGElement', class {})
    const el = new FakeElement()

    publishZoom(el as unknown as HTMLElement, 0.15)
    publishZoom(el as unknown as HTMLElement, 0.25) // 都被夹在 0.4，第二次不重复写
    publishZoom(el as unknown as HTMLElement, 1.01) // 量化到 1
    publishZoom(el as unknown as HTMLElement, 1.02) // 同样量化到 1，不重复写
    publishZoom(el as unknown as HTMLElement, 2.5) // 夹在 1.75
    expect(el.writes).toEqual(['0.4', '1', '1.75'])
  })
})
