import { describe, expect, it } from 'vitest'
import {
  crumbsOf,
  matchRanges,
  splitByRanges,
  stepCursor,
} from '../../src/client/model/folderBrowse.ts'
import { folderOrder, nameMatcher } from '../../src/client/model/folderView.ts'

const entry = (name: string, size: number, mtime: number, dir = false) => ({
  name,
  size,
  mtime,
  dir,
})

describe('文件夹浏览：面包屑、筛选与键盘选择', () => {
  it('matchRanges（多词/重叠/相邻合并）与 splitByRanges 无损切分', () => {
    expect(matchRanges('Combo-01.png', '')).toEqual([])
    expect(matchRanges('Combo-01.png', '  ')).toEqual([])
    expect(matchRanges('Combo-01.png', 'combo')).toEqual([[0, 5]])
    expect(matchRanges('Combo-01.png', 'png combo')).toEqual([
      [0, 5],
      [9, 12],
    ])
    expect(matchRanges('Combo-01.png', 'combo zip')).toBeNull()
    expect(matchRanges('screenshot', 'screen shot')).toEqual([[0, 10]])
    expect(matchRanges('abcabc', 'abc bca')).toEqual([[0, 4]])

    expect(
      splitByRanges('combo-01.png', [
        [0, 5],
        [9, 12],
      ]),
    ).toEqual([
      { text: 'combo', hit: true },
      { text: '-01.', hit: false },
      { text: 'png', hit: true },
    ])
    expect(splitByRanges('a.png', []).length).toBe(1)
    expect(
      splitByRanges('a.png', [[0, 1]])
        .map((p) => p.text)
        .join(''),
    ).toBe('a.png')
  })

  it('crumbsOf 超过四段折叠中间；stepCursor 边界与被筛掉项兜底', () => {
    expect(crumbsOf('out', '')).toEqual([{ label: 'out', sub: '' }])
    expect(crumbsOf('out', 'a/b')).toEqual([
      { label: 'out', sub: '' },
      { label: 'a', sub: 'a' },
      { label: 'b', sub: 'a/b' },
    ])
    expect(crumbsOf('out', 'a/b/c/d')).toEqual([
      { label: 'out', sub: '' },
      { label: '…', sub: null },
      { label: 'c', sub: 'a/b/c' },
      { label: 'd', sub: 'a/b/c/d' },
    ])

    const names = ['a', 'b', 'c']
    expect(stepCursor(names, null, 'next')).toBe('a')
    expect(stepCursor(names, null, 'prev')).toBe('c')
    expect(stepCursor(names, 'a', 'prev')).toBe('a')
    expect(stepCursor(names, 'c', 'next')).toBe('c')
    expect(stepCursor(names, 'a', 'next')).toBe('b')
    expect(stepCursor(names, 'gone', 'next')).toBe('a')
    expect(stepCursor([], 'a', 'next')).toBeNull()
    expect(stepCursor(names, 'b', 'first')).toBe('a')
    expect(stepCursor(names, 'b', 'last')).toBe('c')
  })
})

describe('文件夹视图筛选与排序', () => {
  it('nameMatcher：通配符全名匹配 vs 子串匹配、逗号 OR、大小写不敏感', () => {
    const keep = nameMatcher('*.PNG, report-?')
    expect(keep('a.png')).toBe(true)
    expect(keep('report-1')).toBe(true)
    expect(keep('report-10')).toBe(false)
    expect(keep('a.png.bak')).toBe(false)
    expect(nameMatcher('heap')('old-heap.json')).toBe(true)
    expect(nameMatcher('a.b')('axb')).toBe(false)
    expect(nameMatcher('  ')('anything')).toBe(true)
    expect(nameMatcher(undefined)('anything')).toBe(true)
  })

  it('folderOrder：最新在前、自然数字名字、大文件在前（同大小按名字）', () => {
    const list = [entry('frame-10', 5, 1), entry('frame-2', 9, 3), entry('a', 9, 2)]
    const names = (order: Parameters<typeof folderOrder>[0]) =>
      [...list].sort(folderOrder(order)).map((item) => item.name)
    expect(names(undefined)).toEqual(['frame-2', 'a', 'frame-10'])
    expect(names('name')).toEqual(['a', 'frame-2', 'frame-10'])
    expect(names('size')).toEqual(['a', 'frame-2', 'frame-10'])
  })
})
