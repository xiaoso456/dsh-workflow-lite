import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InspectorSlot } from '../../src/client/ui/chrome/InspectorSlot.tsx'
import { useInspectorActive, useInspectorResident } from '../../src/client/ui/kit/inspectorSlot.ts'

function Probe() {
  const active = useInspectorActive()
  const resident = useInspectorResident()
  return createElement('aside', {
    'data-testid': active ? 'wl-inspector' : undefined,
    'data-resident': String(resident),
    'data-active': String(active),
  })
}

describe('InspectorSlot — 常驻右栏槽位上下文与可访问性状态', () => {
  it('默认不在槽位内时为非常驻且激活，保留 wl-inspector 标识', () => {
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('data-testid="wl-inspector"')
    expect(html).toContain('data-resident="false"')
    expect(html).toContain('data-active="true"')
  })

  it('在常驻槽位中打开时标为激活且可见', () => {
    const html = renderToStaticMarkup(
      createElement(InspectorSlot, { open: true }, createElement(Probe)),
    )
    expect(html).toContain('data-testid="wl-inspector"')
    expect(html).toContain('data-resident="true"')
    expect(html).toContain('data-active="true"')
    expect(html).not.toContain('data-hidden="true"')
    expect(html).not.toContain('aria-hidden="true"')
  })

  it('在常驻槽位中收起时去掉 wl-inspector 标识并标记隐藏', () => {
    const html = renderToStaticMarkup(
      createElement(InspectorSlot, { open: false }, createElement(Probe)),
    )
    expect(html).not.toContain('data-testid="wl-inspector"')
    expect(html).toContain('data-resident="true"')
    expect(html).toContain('data-active="false"')
    expect(html).toContain('data-hidden="true"')
    expect(html).toContain('aria-hidden="true"')
  })
})
