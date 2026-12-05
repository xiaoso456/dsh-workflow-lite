import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  presetOf,
  readMode,
  readPick,
  resetShowPrefsCache,
  writeMode,
  writePick,
} from '../../src/client/app/showPrefs.ts'

describe('showPrefs', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
    })
    resetShowPrefsCache()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('按工作流独立持久化模式与展示选择，过滤未知类型并在坏 JSON 时回退缺省', () => {
    expect(readMode('a', 'template')).toBe('edit')
    expect(readMode('a', 'run')).toBe('show')
    writeMode('a', 'template', 'show')
    writeMode('a', 'run', 'edit')
    writePick('a', { types: ['memory', 'board'], desc: true, split: false })
    resetShowPrefsCache()

    expect(readMode('a', 'template')).toBe('show')
    expect(readMode('a', 'run')).toBe('edit')
    expect(readMode('b', 'template')).toBe('edit')
    expect(readMode(null, 'run')).toBe('show')
    expect(readPick('a')).toEqual({ types: ['board', 'memory'], desc: true, split: false })

    store.set('workflow-lite.show', JSON.stringify({ a: { types: ['board', 'nope'], run: 'x' } }))
    resetShowPrefsCache()
    expect(readPick('a').types).toEqual(['board'])
    expect(readMode('a', 'run')).toBe('show')

    store.set('workflow-lite.show', '{oops')
    resetShowPrefsCache()
    expect(readMode('a', 'template')).toBe('edit')
    expect(readPick('a').split).toBe(true)
  })

  it('presetOf 按集合匹配常用组合，其余返回 null', () => {
    expect(presetOf([])).toBe('flow')
    expect(presetOf(['board', 'resource'])).toBe('out')
    expect(presetOf(['board'])).toBe('board')
    expect(presetOf(['resource', 'board', 'input', 'memory', 'trigger'])).toBe('all')
    expect(presetOf(['memory'])).toBeNull()
  })
})
