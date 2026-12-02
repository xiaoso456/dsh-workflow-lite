/**
 * 「运行实例」页步骤的状态文字：与图标一致（req 8）。
 *
 * 两层：`emptyStepText` 的映射（纯函数）+ 服务端渲染 `OverviewTab`，钉住「done 的步骤不能写
 * 还没开始」——派生实例没有流水时，状态是插件直接写进 `nodes` 的。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import { stepLines } from '../../src/client/model/runSteps.ts'
import { emptyStepText, OverviewTab } from '../../src/client/ui/hub/runs/OverviewTab.tsx'
import type { InstanceSummary, RunState } from '../../src/shared/runState.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

const T0 = new Date(2026, 10, 16, 9, 30).getTime()
const iso = new Date(T0).toISOString()

const document: WorkflowDocument = {
  nodes: [
    {
      id: '1.0',
      type: 'wfNode',
      position: { x: 0, y: 0 },
      data: { label: '1.0 创建任务', prompt: '' },
    },
    {
      id: '1.1',
      type: 'wfNode',
      position: { x: 0, y: 100 },
      data: { label: '1.1 需求探索', prompt: '' },
    },
  ],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
}

/** 派生实例的状态：插件直接写 `nodes`，没有流水、没有时间。 */
const state: RunState = {
  version: 1,
  instance: 'i',
  workflow: 'w',
  plan: '',
  graph: '',
  mode: 'auto',
  status: 'running',
  updatedAt: iso,
  nodes: { '1.0': { status: 'done' }, '1.1': { status: 'running' } },
  log: [],
}

const summary: InstanceSummary = {
  id: 'i',
  workflow: 'w',
  planId: '',
  mode: 'auto',
  createdAt: T0,
  current: false,
  status: 'running',
  done: 1,
  total: 2,
  updatedAt: iso,
}

const t = (key: LocaleKey): string => key

describe('emptyStepText', () => {
  it('按步骤状态给文字：done / running 不写「还没开始」', () => {
    expect(emptyStepText('done')).toBe('hub.runStepDone')
    expect(emptyStepText('running')).toBe('run.status.running')
    expect(emptyStepText('failed')).toBe('run.status.failed')
    expect(emptyStepText('skipped')).toBe('run.status.skipped')
    expect(emptyStepText('pending')).toBe('hub.runNotStarted')
  })
})

describe('OverviewTab：步骤文字与图标一致', () => {
  it('done 的步骤写「已完成」、running 写「执行中」，不写「还没开始」', () => {
    const steps = stepLines(document, state)
    const html = renderToStaticMarkup(
      createElement(OverviewTab, {
        t,
        item: summary,
        view: { summary, document, state, issues: [], mtime: 0, files: {}, answers: {} },
        steps,
        cursor: null,
        onFocus: () => {},
      }),
    )
    expect(html).toContain('hub.runStepDone')
    expect(html).toContain('run.status.running')
    expect(html).not.toContain('hub.runNotStarted')
  })
})
