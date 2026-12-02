/**
 * `Launch` 的派生图暂停 / 继续：**渲染绑定**（`disabled`、完成态隐藏），不只是纯函数计算。
 *
 * 用服务端渲染（node 环境，不需要浏览器）：CSS 模块由 vitest 置空，类名不参与断言。
 * 纯函数测试只验证「怎么算」；这里钉住 `Launch` 真的把它用到了按钮上（R1-1）。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Runs } from '../../src/client/app/useRuns.ts'
import type { Workflow } from '../../src/client/app/useWorkflow.ts'
import type { LocaleKey } from '../../src/client/i18n.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { FollowControl } from '../../src/client/ui/shell/followControls.ts'
import { Launch, type LaunchProps } from '../../src/client/ui/shell/Launch.tsx'
import { type LaunchInput, useLaunch } from '../../src/client/ui/shell/workflowView/useLaunch.ts'
import type { WorkflowEntry } from '../../src/shared/types.ts'

const t = (key: LocaleKey): string => key

const follow = (overrides: Partial<FollowControl> = {}): FollowControl => ({
  onPause: vi.fn(),
  onResume: vi.fn(),
  ...overrides,
})

const props = (control: FollowControl): LaunchProps => ({
  t,
  empty: false,
  blocked: 'launch.followOnly',
  starting: false,
  session: 'session-a',
  rows: [],
  canCreate: false,
  newChoice: {},
  agents: vi.fn(async () => ({ presets: [], providers: [], failures: [], modelSelectable: null })),
  onPreview: vi.fn(),
  onRun: vi.fn(),
  follow: control,
})

const render = (control: FollowControl): string =>
  renderToStaticMarkup(createElement(Launch, props(control)))

/** 按钮的开标签：`disabled` 在不在只在这个标签里看（不会误读相邻按钮的）。 */
function buttonTag(html: string, testId: string): string {
  const match = new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`).exec(html)
  if (match === null) throw new Error(`没有渲染按钮 ${testId}`)
  return match[0]
}

describe('Launch：派生图暂停 / 继续的渲染绑定', () => {
  it('运行中：暂停可点（没有 disabled）、继续禁用', () => {
    const html = render(follow({ running: true, completed: false }))
    expect(buttonTag(html, 'wl-follow-pause')).not.toContain('disabled')
    expect(buttonTag(html, 'wl-follow-resume')).toContain('disabled')
  })

  it('空闲：继续可点、暂停禁用', () => {
    const html = render(follow({ running: false }))
    expect(buttonTag(html, 'wl-follow-pause')).toContain('disabled')
    expect(buttonTag(html, 'wl-follow-resume')).not.toContain('disabled')
  })

  it('没有实例会话（running undefined）：两个都禁用', () => {
    const html = render(follow())
    expect(buttonTag(html, 'wl-follow-pause')).toContain('disabled')
    expect(buttonTag(html, 'wl-follow-resume')).toContain('disabled')
  })

  it('任务完成：不渲染暂停 / 继续（走只读提示）', () => {
    const html = render(follow({ running: false, completed: true }))
    expect(html).not.toContain('wl-follow-controls')
    expect(html).not.toContain('wl-follow-pause')
    expect(html).not.toContain('wl-follow-resume')
    // 执行按钮仍在，只是禁用（只读提示）。
    expect(html).toContain('wl-run-start')
  })
})

describe('useLaunch：catalog 条目 → FollowControl 的映射', () => {
  /** 在 SSR 里跑一次 `useLaunch`，拿它交给顶栏的 `follow`。 */
  const followOf = (entry: WorkflowEntry | undefined): FollowControl => {
    let captured: FollowControl | undefined
    function Probe(props: LaunchInput): null {
      captured = useLaunch(props).follow
      return null
    }
    const input: LaunchInput = {
      props: {
        rpc: { call: vi.fn() } as unknown as WorkflowLiteRpc,
        session: undefined,
        openView: () => {},
      },
      t,
      wf: {
        state: { name: '演示任务', problems: [], doc: null },
        catalog:
          entry === undefined
            ? null
            : {
                workflows: [entry],
                templates: { nodes: [] },
                warnings: [],
                tagColors: {},
                limits: { maxNodes: 200, saveDebounceMs: 400 },
              },
        conflict: null,
        notify: vi.fn(),
        refreshCatalog: vi.fn(async () => {}),
      } as unknown as Workflow,
      runs: {} as Runs,
      openRun: () => {},
      seenCurrent: { current: undefined },
    }
    renderToStaticMarkup(createElement(Probe, input))
    if (captured === undefined) throw new Error('没有拿到 follow')
    return captured
  }

  it('派生条目的 running / status 映射到 follow.running / follow.completed', () => {
    const running = followOf({
      name: '演示任务',
      nodeCount: 2,
      updatedAt: 1,
      source: 'specrune',
      running: true,
      status: 'in_progress',
    })
    expect(running.running).toBe(true)
    expect(running.completed).toBe(false)

    const idle = followOf({
      name: '演示任务',
      nodeCount: 2,
      updatedAt: 1,
      source: 'specrune',
      running: false,
      status: 'in_progress',
    })
    expect(idle.running).toBe(false)
    expect(idle.completed).toBe(false)

    // 没有实例会话：running 不给（两个按钮都禁用）。
    const unknown = followOf({
      name: '演示任务',
      nodeCount: 2,
      updatedAt: 1,
      source: 'specrune',
      status: 'in_progress',
    })
    expect(unknown.running).toBeUndefined()

    const completed = followOf({
      name: '演示任务',
      nodeCount: 2,
      updatedAt: 1,
      source: 'specrune',
      running: false,
      status: 'completed',
    })
    expect(completed.completed).toBe(true)
  })
})
