/**
 * 工作流中心右栏（`HubWorkflows` 的 detail 分支）：派生图不给文件图专属的操作。
 *
 * 派生图的内容由 SpecRune 任务实时生成、没有图文件：版本列表（含「存为版本」）、标签行、标题改名、
 * 删除、导出都不该出现，只留只读的名字、一行说明和「打开」；文件图这些照旧。
 *
 * 用服务端渲染（node 环境，不需要浏览器）：CSS 模块由 vitest 置空，类名不参与断言。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import { WorkflowDetail } from '../../src/client/ui/hub/workflows/HubWorkflows.tsx'
import type { WorkflowEntry } from '../../src/shared/types.ts'

const t = (key: LocaleKey): string => key

/** 渲染期不该发请求：版本列表的读取在 effect 里，SSR 不跑。 */
const rpc = {
  call: async () => {
    throw new Error('SSR 不该发请求')
  },
} as unknown as WorkflowLiteRpc

const render = (entry: WorkflowEntry): string =>
  renderToStaticMarkup(
    createElement(WorkflowDetail, {
      t,
      rpc,
      entry,
      catalog: [],
      colors: {},
      editing: false,
      detailKey: entry.name,
      notice: null,
      onCloseNotice: () => {},
      onRename: async () => true,
      onTags: () => {},
      onTagColor: () => {},
      onExport: () => {},
      onDelete: () => {},
      onOpen: () => {},
      onRestored: () => {},
      onChanged: () => {},
    }),
  )

const derivedEntry: WorkflowEntry = {
  name: '演示任务',
  nodeCount: 2,
  updatedAt: 1,
  source: 'specrune',
  workspace: '/repo',
  status: 'in_progress',
}

const fileEntry: WorkflowEntry = {
  name: '我的图',
  nodeCount: 2,
  updatedAt: 1,
  versions: 1,
  tags: ['周报'],
}

/** 文件图专属的控件（版本列表、存为版本、标签行、改名、删除、导出）。 */
const FILE_ONLY = [
  'wl-versions',
  'wl-ver-save',
  'wl-ver-note',
  'wl-hub-wf-tags',
  'wl-hub-wf-title',
  'wl-hub-wf-delete',
  'wl-hub-wf-export',
]

describe('工作流中心右栏：派生图', () => {
  it('版本列表、「存为版本」、标签行、改名、删除、导出都不渲染', () => {
    const html = render(derivedEntry)
    for (const testId of FILE_ONLY) expect(html).not.toContain(testId)
  })

  it('只留只读的名字、一行说明和「打开」', () => {
    const html = render(derivedEntry)
    expect(html).toContain('wl-hub-wf-derived-name')
    expect(html).toContain('>演示任务<')
    expect(html).toContain('wl-hub-wf-derived-live')
    expect(html).toContain('hub.derivedLive')
    expect(html).toContain('wl-hub-wf-open')
  })
})

describe('工作流中心右栏：文件图', () => {
  it('版本列表、标签行、改名、删除、导出都还在（行为没变）', () => {
    const html = render(fileEntry)
    for (const testId of [...FILE_ONLY, 'wl-hub-wf-open']) expect(html).toContain(testId)
    expect(html).not.toContain('hub.derivedLive')
  })
})
