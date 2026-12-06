import { describe, expect, it } from 'vitest'
import { MAX_WHEN_CODEPOINTS } from '../../src/shared/limits.ts'
import {
  checkLabel,
  checkName,
  checkOutput,
  checkWhen,
  codepointLength,
  isVerdictWhen,
  normalizeName,
  sameName,
} from '../../src/shared/naming.ts'

describe('naming', () => {
  it('normalizeName / sameName / codepointLength：去尾空白与尾点、NFC 归一、大小写不敏感、码点计数', () => {
    expect(normalizeName('scan ')).toBe('scan')
    expect(normalizeName('scan.')).toBe('scan')
    expect(normalizeName('scan. . ')).toBe('scan')
    expect(normalizeName('cafe\u0301')).toBe('café'.normalize('NFC'))

    expect(sameName('Scan', 'scan')).toBe(true)
    expect(sameName('scan', 'scan ')).toBe(true)
    expect(sameName('scan', 'scan2')).toBe(false)

    expect(codepointLength('ab')).toBe(2)
    expect(codepointLength('修复认证')).toBe(4)
    expect(codepointLength('👍')).toBe(1)
  })

  it('checkName 合法集与禁止集（非法字符、空白、首尾点、Windows 保留名、64 码点、控制符）', () => {
    for (const ok of [
      '修复认证',
      'code-review',
      'review_2',
      'a,b',
      'a=b',
      'console',
      'a'.repeat(64),
    ]) {
      expect(checkName(ok), ok).toBeNull()
    }
    const bads = [
      '',
      '   ',
      '.hidden',
      'trailing.',
      'a b',
      'a\u0000b',
      'a\u001fb',
      'a'.repeat(65),
      'a<b',
      'a>b',
      'a:b',
      'a"b',
      'a/b',
      'a\\b',
      'a|b',
      'a?b',
      'a*b',
      'CON',
      'con',
      'prn',
      'AUX',
      'nul',
      'COM1',
      'lpt9',
    ]
    for (const bad of bads) {
      expect(checkName(bad)?.code, bad).toBe('name_invalid')
    }
  })

  it('checkWhen / isVerdictWhen：自由条件合法，空/全空白/换行/超长报 when_invalid', () => {
    for (const ok of [
      'pass',
      'fail',
      '当测试通过时',
      'a-b_c1',
      '测试全绿，且没有新增 "warning"。',
      'a'.repeat(MAX_WHEN_CODEPOINTS),
    ]) {
      expect(checkWhen(ok), ok).toBeNull()
    }
    for (const bad of ['', '   ', 'a\nb', 'a'.repeat(MAX_WHEN_CODEPOINTS + 1)]) {
      expect(checkWhen(bad)?.code, bad).toBe('when_invalid')
    }

    expect(isVerdictWhen('pass')).toBe(true)
    expect(isVerdictWhen('retry-2')).toBe(true)
    expect(isVerdictWhen('需要人工复核')).toBe(false)
    expect(isVerdictWhen('a b')).toBe(false)
    expect(isVerdictWhen('a'.repeat(33))).toBe(false)
  })

  it('checkLabel：允许空格/中文，拒绝换行与竖线', () => {
    expect(checkLabel('认证审查')).toBeNull()
    expect(checkLabel('Auth Review')).toBeNull()
    for (const bad of ['a\nb', 'a\rb', 'a|b']) {
      expect(checkLabel(bad)?.code, bad).toBe('label_invalid')
    }
  })

  it('checkOutput：允许相对路径，拒绝绝对路径、.. 越界与空串', () => {
    for (const ok of ['auth-findings.md', 'docs/auth/findings.md', 'docs\\auth\\findings.md']) {
      expect(checkOutput(ok), ok).toBeNull()
    }
    for (const bad of ['/tmp/x.md', 'C:\\x.md', 'c:/x.md', '../x.md', 'a/../../x.md', '']) {
      expect(checkOutput(bad)?.code, bad).toBe('output_invalid')
    }
  })
})
