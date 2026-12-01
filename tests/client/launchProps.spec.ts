/**
 * `launchControlProps`：TopBar 把「执行」这一组 props 整组交给 `<Launch>`（R1-8）。
 *
 * 逐个字段抄写曾漏掉 `follow`，画布上的暂停/继续因此永远不显示；这里钉住整组透传。
 */

import { describe, expect, it, vi } from 'vitest'
import {
  type LaunchControlProps,
  launchControlProps,
} from '../../src/client/ui/shell/launchProps.ts'

const make = (): LaunchControlProps => ({
  blocked: 'launch.followOnly',
  starting: false,
  session: 'session-a',
  rows: [],
  canCreate: false,
  newChoice: {},
  agents: vi.fn(async () => ({ presets: [], providers: [], failures: [], modelSelectable: null })),
  onRun: vi.fn(),
  follow: { onPause: vi.fn(), onResume: vi.fn() },
})

describe('launchControlProps', () => {
  it('整组透传：follow（暂停 / 继续）与其余字段都在', () => {
    const launch = make()
    const props = launchControlProps(launch)
    expect(props.follow).toBe(launch.follow)
    expect(props.blocked).toBe('launch.followOnly')
    expect(props.onRun).toBe(launch.onRun)
    expect(props.agents).toBe(launch.agents)
  })

  it('返回新对象（不就地改 props），字段与原对象逐一相等', () => {
    const launch = make()
    const props = launchControlProps(launch)
    expect(props).not.toBe(launch)
    expect(props).toEqual(launch)
  })

  it('派生图的 follow 不会被丢掉（漏传会红）', () => {
    const launch = make()
    expect(launchControlProps(launch)).toHaveProperty('follow')
  })
})
