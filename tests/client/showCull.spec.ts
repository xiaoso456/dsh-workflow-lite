import { describe, expect, it } from 'vitest'
import type { Viewbox } from '../../src/client/model/cull.ts'
import { cullShowLayout } from '../../src/client/model/showCull.ts'
import { showLayout } from '../../src/client/model/showLayout.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { bigGraph } from '../perf/bigGraph.ts'

describe('cullShowLayout — 展示画布视口裁剪', () => {
  const doc = bigGraph(4) // 100 张卡
  const analysis = analyzeGraph(doc)
  const layout = showLayout(
    doc,
    analysis,
    { types: ['resource', 'board', 'input', 'memory', 'trigger'], desc: false, split: true },
    () => 120,
    { w: 1280, h: 720 },
  )

  it('region 为 null 或包住整张图时走 O(1) 快速通道，原样返回同一对象', () => {
    expect(cullShowLayout(layout, null)).toBe(layout)
    const b = layout.bounds
    const whole: Viewbox = { x: b.x - 10, y: b.y - 10, w: b.w + 20, h: b.h + 20, zoom: 0.3 }
    expect(cullShowLayout(layout, whole)).toBe(layout)
  })

  it('放大到局部区域时只保留视口附近的步骤、停靠条与连线', () => {
    const first = layout.steps[0]
    expect(first).toBeDefined()
    if (first === undefined) return
    const local: Viewbox = { x: first.x - 50, y: first.y - 50, w: 400, h: 300, zoom: 1.5 }
    const culled = cullShowLayout(layout, local)
    expect(culled).not.toBe(layout)
    expect(culled.steps.length).toBeGreaterThan(0)
    expect(culled.steps.length).toBeLessThan(layout.steps.length)
    expect(culled.steps.some((step) => step.id === first.id)).toBe(true)
    // 入口圆点只跟挂着的步骤走。
    const stepIds = new Set(culled.steps.map((step) => step.id))
    for (const entry of culled.entries) expect(stepIds.has(entry.step)).toBe(true)
    // 全图边界、顺序和悬停虚线列表保持不变。
    expect(culled.bounds).toBe(layout.bounds)
    expect(culled.order).toBe(layout.order)
    expect(culled.links).toBe(layout.links)
  })

  it('通过 pins 钉住屏外的步骤、停靠条、看板和连线时不会被裁掉', () => {
    const farStep = layout.steps[layout.steps.length - 1]
    const farDock = layout.docks[layout.docks.length - 1]
    const farLine = layout.lines[layout.lines.length - 1]
    expect(farStep).toBeDefined()
    if (farStep === undefined) return
    const tiny: Viewbox = { x: -10_000, y: -10_000, w: 100, h: 100, zoom: 2 }
    const culled = cullShowLayout(layout, tiny, {
      steps: new Set([farStep.id]),
      docks: farDock === undefined ? undefined : new Set([farDock.id]),
      lines: farLine === undefined ? undefined : new Set([farLine.id]),
    })
    expect(culled.steps.map((s) => s.id)).toEqual([farStep.id])
    if (farDock !== undefined) expect(culled.docks.map((d) => d.id)).toEqual([farDock.id])
    if (farLine !== undefined) expect(culled.lines.some((l) => l.id === farLine.id)).toBe(true)
  })
})
