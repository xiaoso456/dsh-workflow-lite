/** `workflowFace`：选择器的行右侧（时间/标签/步数）——标准模式也要有时间（R3-5）。 */
import { describe, expect, it } from 'vitest'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import { workflowFace } from '../../src/client/ui/shell/switcherFace.tsx'

const t = (key: LocaleKey): string => zh[key] ?? key
const entry = {
  name: '演示任务',
  nodeCount: 6,
  updatedAt: Date.now() - 60_000,
  runState: true,
  source: 'specrune',
} as never

describe('workflowFace', () => {
  it('标准模式右侧显示时间（不是 null）', () => {
    const face = workflowFace(t, entry, {
      sort: 'recent',
      standard: true,
      colors: {},
      now: Date.now(),
    })
    expect(face.end).not.toBeNull()
    expect(String(face.end)).toMatch(/\d{2}:\d{2}|前|昨天/)
  })

  it('非标准 recent 也显示时间；其他排序显示步数', () => {
    const recent = workflowFace(t, entry, {
      sort: 'recent',
      standard: false,
      colors: {},
      now: Date.now(),
    })
    expect(recent.end).not.toBeNull()
    const name = workflowFace(t, entry, {
      sort: 'name',
      standard: false,
      colors: {},
      now: Date.now(),
    })
    expect(String(name.end)).toContain('6')
  })
})
