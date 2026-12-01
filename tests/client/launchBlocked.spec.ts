/**
 * `useLaunch.launchBlockedReason`：派生图（跟随 SpecRune 任务）在 UI 上禁用「执行」（防线②）。
 */

import { describe, expect, it } from 'vitest'
import { launchBlockedReason } from '../../src/client/ui/shell/workflowView/useLaunch.ts'

const base = {
  bridge: true,
  session: 'session-a',
  followOnly: false,
  conflict: false,
  problems: [],
}

describe('launchBlockedReason', () => {
  it('正常可以执行', () => {
    expect(launchBlockedReason(base)).toBeNull()
  })

  it('派生图：按钮灰掉，提示在对话里继续（R1-5）', () => {
    expect(launchBlockedReason({ ...base, followOnly: true })).toBe('launch.followOnly')
  })

  it('优先级：没桥 → 派生图 → 没会话 → 冲突 → 图有问题', () => {
    expect(launchBlockedReason({ ...base, bridge: false, followOnly: true })).toBe(
      'launch.noBridge',
    )
    // 没有当前会话时也要显示跟随提示（暂停/继续由 host 解析实例会话，R2-3）。
    expect(launchBlockedReason({ ...base, session: undefined, followOnly: true })).toBe(
      'launch.followOnly',
    )
    expect(launchBlockedReason({ ...base, session: undefined })).toBe('launch.noSession')
    expect(launchBlockedReason({ ...base, followOnly: true, conflict: true })).toBe(
      'launch.followOnly',
    )
    expect(launchBlockedReason({ ...base, conflict: true })).toBe('launch.conflict')
    expect(
      launchBlockedReason({ ...base, problems: [{ level: 'save' }, { level: 'warning' }] }),
    ).toBe('launch.fixFirst')
    expect(launchBlockedReason({ ...base, problems: [{ level: 'hint' }] })).toBeNull()
  })
})
