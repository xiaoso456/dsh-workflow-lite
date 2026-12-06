import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from '../../src/client/ui/files/Markdown.tsx'

const t = (key: string): string => key
const html = (text: string): string => renderToStaticMarkup(createElement(Markdown, { t, text }))

describe('Markdown', () => {
  it('安全过滤：转义原始 HTML，禁用 javascript:/file:，外链带安全属性，相对链接去 href', () => {
    const out = html(
      '<img src=x onerror=alert(1)> [好](https://example.com) [坏](javascript:alert(1)) ![x](javascript:alert(1)) ![y](file:///c/a.png) [下一份](./next.md)',
    )
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
    expect(out).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">好</a>',
    )
    expect(out).not.toContain('href="javascript')
    expect(out).toContain('<a>下一份</a>')
  })

  it('标题、粗体、代码、紧跟段落后的横向滚动表格与转义竖线、列表与换行', () => {
    const out = html(
      '## 图的事实\n**图名**：`g`。\n| a | b |\n|---|:-:|\n| 1 | `x\\|y` |\n\n- 批次 1\n- 批次 2\n  - 子项\n\n第一行\n第二行\n\n3. 三\n4. 四',
    )
    expect(out).toContain('<h2>图的事实</h2>')
    expect(out).toContain('<p><strong>图名</strong>：<code>g</code>。</p>')
    expect(out).toMatch(/<div class="[^"]*"><table>/u)
    expect(out).toContain('<th style="text-align:center">b</th>')
    expect(out).toContain('<code>x|y</code>')
    expect(out.replaceAll('\n', '')).toContain(
      '<ul><li>批次 1</li><li>批次 2<ul><li>子项</li></ul></li></ul>',
    )
    expect(out.replaceAll('\n', '')).toContain('<p>第一行<br>第二行</p>')
    expect(out.replaceAll('\n', '')).toContain('<ol start="3"><li>三</li><li>四</li></ol>')
  })

  it('中文标点紧贴粗体、文件名下划线不斜体、仅带协议自动链接与原样代码块', () => {
    const cjk = html(
      '**结论。**后面是正文，的**「名字」**也加粗，**`code`**要；写到 fix_notes_v2.md',
    )
    expect(cjk).toContain('<strong>结论。</strong>后面')
    expect(cjk).toContain('<strong>「名字」</strong>')
    expect(cjk).toContain('<strong><code>code</code></strong>要')
    expect(cjk).toContain('fix_notes_v2.md')

    const links = html('看 https://example.com/spec 再改 review.md 和 www.example.com')
    expect(links).toContain('href="https://example.com/spec"')
    expect(links).not.toContain('href="http://review.md"')
    expect(links).not.toContain('href="http://www.example.com"')

    const fence = html('```\n**不是粗体** <b>\n```')
    expect(fence).toContain('<pre')
    expect(fence).toContain('**不是粗体** &lt;b&gt;')
  })

  it('本地图挂 data-wl-src（含表格内）、外链图挂 src 且可聚焦，图片全部禁用拖拽', () => {
    const imgs = html('![修复前](media/修复前.png) ![x](<media/a b.png>) ![w](https://x.dev/a.png)')
    expect(imgs).toContain('alt="修复前"')
    expect(imgs).toContain('data-wl-src="media/%E4%BF%AE%E5%A4%8D')
    expect(imgs).toContain('data-wl-src="media/a%20b.png"')
    expect(imgs).toContain('src="https://x.dev/a.png"')
    expect(imgs).not.toMatch(/ src="media/u)
    expect(imgs.match(/draggable="false"/gu)).toHaveLength(3)
    expect(imgs).toMatch(/src="https:\/\/x\.dev\/a\.png"[^>]*tabindex="0"/u)
    expect(imgs).not.toMatch(/data-wl-src="media\/[^"]*"[^>]*tabindex/u)

    const inTable = html('| 前 | 后 |\n|---|---|\n| ![b](media/b.png) | ![a](media/a.png) |')
    expect(inTable).toContain('data-wl-src="media/b.png"')
    expect(inTable).not.toContain('![b]')
  })
})
