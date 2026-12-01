/**
 * `Library` 的渲染契约：两节标题、计数与条目都来自 `librarySections()`。
 *
 * 用服务端渲染（node 环境，不需要浏览器）：CSS 模块由 vitest 置空，类名不参与断言；
 * `readCollapsed` 的 `window.localStorage` 读不到时按「全展开」处理（它自己的 try/catch）。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import { PRESET_GROUPS } from '../../src/client/model/library.ts'
import { Library } from '../../src/client/ui/editor/Library.tsx'

const t = (key: LocaleKey): string => key

const html = renderToStaticMarkup(
  createElement(Library, {
    t,
    templates: [],
    focus: null,
    onFocus: () => {},
    onNewStep: () => {},
    onClose: () => {},
  }),
)

/** 从渲染结果里按 testId 前缀取条目 id（顺序即渲染顺序）。 */
function presetIds(pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) => match[1] as string)
}

// 「常用步骤」条目的 testId 是 `wl-lib-preset-<id>`；SpecRune 节是 `wl-lib-preset-specrune-<id>`，
// 前者用负向前瞻排除掉后者。
const commonIds = presetIds(/data-testid="wl-lib-preset-(?!specrune-)([^"]+)"/g)
const specruneIds = presetIds(/data-testid="wl-lib-preset-specrune-([^"]+)"/g)

describe('步骤库渲染', () => {
  it('两节标题与计数：常用步骤 5、SpecRune 步骤 14', () => {
    expect(html).toContain('>lib.builtin<')
    expect(html).toContain('>lib.specrune<')
    expect(html).toContain('data-testid="wl-lib-section-builtin-count">5<')
    expect(html).toContain('data-testid="wl-lib-section-specrune-count">14<')
  })

  it('常用步骤只渲染 common 组，SpecRune 步骤渲染 specrune 组', () => {
    expect(commonIds).toEqual([...PRESET_GROUPS.common])
    expect(specruneIds).toEqual([...PRESET_GROUPS.specrune])
  })

  it('explore（需求探索）只出现在 SpecRune 步骤节', () => {
    expect(commonIds).not.toContain('explore')
    expect(specruneIds).toContain('explore')
    expect(html).toContain('>preset.explore.label<')
  })
})
