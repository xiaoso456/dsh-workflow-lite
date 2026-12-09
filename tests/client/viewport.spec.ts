import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { easeOutCubic, PAN_TRANSITION, revealNode } from '../../src/client/app/reveal.ts'
import { recallViewport, rememberViewport } from '../../src/client/app/viewport.ts'
import { resolveTargetViewport } from '../../src/client/ui/canvas/hooks/useCanvasGeometry.ts'
import { publishZoom } from '../../src/client/ui/canvas/hooks/useWheelZoom.ts'
import { isProgrammaticFlight, resetCanvasMoving } from '../../src/client/ui/motion/canvasMoving.ts'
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

describe('revealNode — 线性缓出平移与纯几何避让计算', () => {
  beforeEach(() => resetCanvasMoving())
  afterEach(() => resetCanvasMoving())

  it('提供 nodeRect 与 container 时纯算术计算避让偏移，零 DOM 读取并使用 linear 过渡与飞行态', () => {
    const setViewport = vi.fn().mockResolvedValue(true)
    const flow = {
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      setViewport,
    }
    // 容器 1440×900，右栏 360，gap 12 → 右界限 = 1440 - 360 - 24 = 1056
    // 卡片 [1000, 300, 216, 100] → 右缘 1216，溢出 160，左余量 1000 - (228 + 12) = 760 → dx = 160 + 12 = 172
    revealNode({
      flow,
      root: null,
      id: 'step-a',
      narrow: false,
      panelW: 360,
      leftInset: 228,
      gap: 12,
      nodeRect: { x: 1000, y: 300, w: 216, h: 100 },
      container: { width: 1440, height: 900 },
    })
    expect(setViewport).toHaveBeenCalledTimes(1)
    expect(setViewport).toHaveBeenCalledWith(
      { x: -172, y: 0, zoom: 1 },
      { duration: 280, ...PAN_TRANSITION },
    )
    expect(PAN_TRANSITION.interpolate).toBe('linear')
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875)
    expect(easeOutCubic(1)).toBe(1)
    expect(isProgrammaticFlight()).toBe(true)
  })

  it('卡片完全未被右栏遮挡时不触发 setViewport', () => {
    const setViewport = vi.fn().mockResolvedValue(true)
    revealNode({
      flow: { getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport },
      root: null,
      id: 'step-mid',
      narrow: false,
      panelW: 360,
      leftInset: 228,
      gap: 12,
      nodeRect: { x: 400, y: 300, w: 216, h: 100 },
      container: { width: 1440, height: 900 },
    })
    expect(setViewport).not.toHaveBeenCalled()
    expect(isProgrammaticFlight()).toBe(false)
  })
})
