import { describe, expect, it } from 'vitest'
import { diffText } from '../../src/client/ui/motion/textDiff.ts'

describe('diffText', () => {
  it('数字、等宽全角字与末尾长短变化按段局部替换', () => {
    expect(diffText('明天 02:00', '明天 04:30')).toEqual([
      { text: '明天 0' },
      { text: '4', was: '2' },
      { text: ':' },
      { text: '3', was: '0' },
      { text: '0' },
    ])
    expect(diffText('已启用', '已停用')).toEqual([
      { text: '已' },
      { text: '停', was: '启' },
      { text: '用' },
    ])
    expect(diffText('每天 09:00', '每天 09:00 和 21:00')).toEqual([
      { text: '每天 09:00' },
      { text: ' 和 21:00', was: '' },
    ])
  })

  it('前缀长度变宽使后续字偏移时整段替换，同宽才保留后续', () => {
    expect(diffText('9 分钟后', '12 分钟后')).toBeNull()
    expect(diffText('a 每天', 'bb 每天')).toBeNull()
    expect(diffText('等待中 · 每天', '已停用 · 每天')).not.toBeNull()
  })

  it('未变或不相干的话返回 null', () => {
    expect(diffText('一样', '一样')).toBeNull()
    expect(diffText('工作日夜巡', '每两小时看看')).toBeNull()
  })
})
