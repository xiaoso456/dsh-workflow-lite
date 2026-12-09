/**
 * 工作流中心「工作流」页的行：跟随任务的派生图不再带暂停 / 继续按钮（按钮只在画布顶栏）。
 *
 * 用服务端渲染（node 环境，不需要浏览器）：CSS 模块由 vitest 置空，类名不参与断言。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import { WorkflowRow } from '../../src/client/ui/hub/workflows/WorkflowRow.tsx'
import type { WorkflowEntry } from '../../src/shared/types.ts'

const t = (key: LocaleKey): string => key

const render = (entry: WorkflowEntry, when?: string): string =>
  renderToStaticMarkup(
    createElement(WorkflowRow, {
      t,
      entry,
      colors: {},
      flipKey: entry.name,
      selected: false,
      also: false,
      open: false,
      group: 'all',
      when,
      onPick: () => {},
    }),
  )

const followEntry: WorkflowEntry = {
  name: '跟随图',
  nodeCount: 2,
  updatedAt: 1,
  source: 'specrune',
  workspace: '/repo',
  status: 'in_progress',
}

describe('工作流行：派生图', () => {
  it('行上不再有暂停 / 继续按钮', () => {
    const html = render(followEntry)
    expect(html).not.toContain('wl-follow-pause')
    expect(html).not.toContain('wl-follow-resume')
    expect(html).not.toContain('hub.followPause')
    expect(html).not.toContain('hub.followResume')
  })

  it('名字、步数、跟随小标照旧', () => {
    const html = render(followEntry)
    expect(html).toContain('>跟随图<')
    expect(html).toContain('>ver.steps<')
    // 跟随任务的小标还在（派生图的身份）。
    expect(html).toContain('>hub.wfFollow<')
  })

  it('按修改时间排时行尾写时间（when）', () => {
    expect(render(followEntry, '刚刚')).toContain('>刚刚<')
  })

  it('文件图的行也不带按钮', () => {
    const html = render({ name: '我的图', nodeCount: 1, updatedAt: 1 })
    expect(html).not.toContain('wl-follow-pause')
    expect(html).not.toContain('hub.followPause')
  })
})
