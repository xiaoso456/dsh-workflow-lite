import { describe, expect, it } from 'vitest'
import {
  checkSkillMeta,
  checkSkillName,
  skillDoc,
  suggestSkillName,
} from '../../src/shared/skillPack.ts'

describe('skillPack', () => {
  it('checkSkillName 与 checkSkillMeta：格式、必填与长度上限', () => {
    expect(checkSkillName('review-report')).toBeNull()
    expect(checkSkillName('a1')).toBeNull()
    expect(checkSkillName('')).toBe('empty')
    for (const bad of ['Review', 'a_b', '-a', 'a--b']) expect(checkSkillName(bad)).toBe('format')
    expect(checkSkillName('a'.repeat(65))).toBe('long')

    const ok = { name: 'x', description: '做事' }
    expect(checkSkillMeta(ok)).toBeNull()
    expect(checkSkillMeta({ ...ok, name: 'X' })).toEqual({ field: 'name', problem: 'format' })
    expect(checkSkillMeta({ ...ok, description: '  ' })).toEqual({
      field: 'description',
      problem: 'empty',
    })
    expect(checkSkillMeta({ ...ok, whenToUse: 'a'.repeat(1025) })).toEqual({
      field: 'whenToUse',
      problem: 'long',
    })
  })

  it('suggestSkillName：提取 ASCII 并转连字符，无结果返回空串', () => {
    expect(suggestSkillName('Code Review Loop')).toBe('code-review-loop')
    expect(suggestSkillName('  v2_draft!! ')).toBe('v2-draft')
    expect(suggestSkillName('代码审查')).toBe('')
    expect(suggestSkillName('审查 PR')).toBe('pr')
  })

  it('skillDoc：YAML 头双引号转义换行与引号，空白 whenToUse 省略', () => {
    expect(
      skillDoc({ name: 'x', description: '写 "报告": 一份\n两行', whenToUse: ' ' }, '正文\n'),
    ).toBe('---\nname: x\ndescription: "写 \\"报告\\": 一份\\n两行"\n---\n\n# x\n\n正文\n')
    expect(skillDoc({ name: 'x', description: 'd', whenToUse: '要写时' }, 'b')).toContain(
      'whenToUse: "要写时"\n---',
    )
  })
})
