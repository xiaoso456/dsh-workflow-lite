import { describe, expect, it } from 'vitest'
import { crumbs } from '../../src/client/model/hostPath.ts'

describe('crumbs', () => {
  it('按 Windows 盘符、POSIX 根、UNC 共享、相对路径与空串拆出面包屑', () => {
    expect(crumbs('D:\\code\\x')).toEqual([
      { label: 'D:', path: 'D:/' },
      { label: 'code', path: 'D:/code' },
      { label: 'x', path: 'D:/code/x' },
    ])
    expect(crumbs('D:/')).toEqual([{ label: 'D:', path: 'D:/' }])
    expect(crumbs('/home/me')).toEqual([
      { label: '/', path: '/' },
      { label: 'home', path: '/home' },
      { label: 'me', path: '/home/me' },
    ])
    expect(crumbs('//nas/share/docs')).toEqual([
      { label: '//nas/share', path: '//nas/share' },
      { label: 'docs', path: '//nas/share/docs' },
    ])
    expect(crumbs('relative/x')).toEqual([{ label: 'relative/x', path: 'relative/x' }])
    expect(crumbs('')).toEqual([])
  })
})
