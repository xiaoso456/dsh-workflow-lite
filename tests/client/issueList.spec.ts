import { describe, expect, it } from 'vitest'
import { zh } from '../../src/client/i18n.ts'
import { countedIssues, fixPrompt, sortedIssues } from '../../src/client/model/issueList.ts'
import type { ValidationProblem } from '../../src/shared/types.ts'

const t = (key: keyof typeof zh): string => zh[key]

const PROBLEMS: ValidationProblem[] = [
  { level: 'hint', code: 'schema_invalid', message: '顺手一提' },
  {
    level: 'warning',
    code: 'schema_invalid',
    message: 'capture 既读取又更新资源 目录',
    node: 'capture',
  },
  { level: 'compile', code: 'schema_invalid', message: 'b 的提示词是空的', node: 'b' },
]

describe('检查清单', () => {
  it('按级别排，建议不算进徽标', () => {
    expect(sortedIssues(PROBLEMS).map((p) => p.level)).toEqual(['compile', 'warning', 'hint'])
    expect(countedIssues(PROBLEMS)).toHaveLength(2)
  })

  it('交给模型的那句话：图名 + 算进徽标的每一条，挡得多的在前', () => {
    expect(fixPrompt(t, '缺陷复现', PROBLEMS)).toBe(
      [
        '工作流「缺陷复现」检查出下面这些问题，帮我改掉，改完用 check 再查一遍：',
        '- 需修复 · b 的提示词是空的',
        '- 警告 · capture 既读取又更新资源 目录',
      ].join('\n'),
    )
  })
})
