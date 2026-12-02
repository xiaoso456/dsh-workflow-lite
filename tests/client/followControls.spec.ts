/**
 * 派生图顶栏的暂停 / 继续：什么时候显示（完成态走只读提示）、哪个能点（运行 / 空闲 / 无会话）。
 */

import { describe, expect, it, vi } from 'vitest'
import {
  type FollowControl,
  followButtonEnabled,
  followModeOn,
} from '../../src/client/ui/shell/followControls.ts'

const follow = (overrides: Partial<FollowControl> = {}): FollowControl => ({
  onPause: vi.fn(),
  onResume: vi.fn(),
  ...overrides,
})

describe('followModeOn', () => {
  it('派生图、任务没完成：显示暂停 / 继续', () => {
    expect(followModeOn('launch.followOnly', follow())).toBe(true)
    expect(followModeOn('launch.followOnly', follow({ completed: false }))).toBe(true)
  })

  it('任务已完成 / 已归档：不显示（走只读提示）', () => {
    expect(followModeOn('launch.followOnly', follow({ completed: true }))).toBe(false)
  })

  it('不是派生图、或没有 follow：不显示', () => {
    expect(followModeOn(null, follow())).toBe(false)
    expect(followModeOn('launch.noSession', follow())).toBe(false)
    expect(followModeOn('launch.followOnly', undefined)).toBe(false)
  })
})

describe('followButtonEnabled', () => {
  it('运行中：暂停可点、继续禁用', () => {
    expect(followButtonEnabled(true)).toEqual({ pause: true, resume: false })
  })

  it('空闲：继续可点、暂停禁用', () => {
    expect(followButtonEnabled(false)).toEqual({ pause: false, resume: true })
  })

  it('没有实例会话（undefined）：两个都禁用，不误点', () => {
    expect(followButtonEnabled(undefined)).toEqual({ pause: false, resume: false })
  })
})
