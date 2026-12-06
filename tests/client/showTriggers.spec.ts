import { describe, expect, it } from 'vitest'
import { SHOW_GEO } from '../../src/client/model/showGeo.ts'
import { bandTriggers, planTriggers, triggerStackH } from '../../src/client/model/showTriggers.ts'

describe('触发卡摆法', () => {
  const flat = { top: 0, bottom: SHOW_GEO.stepH }
  const mid = SHOW_GEO.stepH / 2

  it('骨架矮时最多 4 张一列（围着中线），5 张起上顶带', () => {
    expect(planTriggers(4, flat, mid)).toEqual({ kind: 'side', top: mid - triggerStackH(4) / 2 })
    expect(planTriggers(5, flat, mid)).toEqual({ kind: 'band' })
  })

  it('骨架够高时按骨架高算，整列夹在上下沿之间', () => {
    const tall = { top: -200, bottom: SHOW_GEO.stepH }
    const h = triggerStackH(5)
    expect(planTriggers(5, tall, mid)).toEqual({ kind: 'side', top: tall.bottom - h })
    // 骨架只往上长：对着中线会冒出下沿，贴着下沿放
    expect(planTriggers(2, tall, mid)).toEqual({
      kind: 'side',
      top: tall.bottom - triggerStackH(2),
    })
    // 上下都有余地：对着中线
    const both = { top: -200, bottom: 240 }
    expect(planTriggers(2, both, mid)).toEqual({ kind: 'side', top: mid - triggerStackH(2) / 2 })
    expect(planTriggers(6, tall, mid)).toEqual({ kind: 'band' })
  })

  it('顶带至少两列，流程窄时也不排成一根', () => {
    const narrow = { x: 0, y: 0, w: 120, h: 40 }
    const { triggers, band } = bandTriggers(['a', 'b', 'c'], narrow, [-30, 20])
    expect(new Set(triggers.map((t) => t.x)).size).toBe(2)
    expect(band.box.y + band.box.h + SHOW_GEO.bandOff).toBe(narrow.y)
    expect(bandTriggers(['a', 'b', 'c'], narrow, undefined).band.feed).toBe('')
  })
})
