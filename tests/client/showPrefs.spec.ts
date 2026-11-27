import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  presetOf,
  readMode,
  readPick,
  resetShowPrefsCache,
  writeMode,
  writePick,
} from '../../src/client/app/showPrefs.ts'

describe('编辑 / 展示模式与显示选择按工作流记在浏览器里', () => {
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

  it('模板缺省编辑、实例缺省展示；切过就记住这个工作流的，别的工作流不受影响', () => {
    expect(readMode('a', 'template')).toBe('edit')
    expect(readMode('a', 'run')).toBe('show')
    writeMode('a', 'template', 'show')
    writeMode('a', 'run', 'edit')
    resetShowPrefsCache()
    expect(readMode('a', 'template')).toBe('show')
    expect(readMode('a', 'run')).toBe('edit')
    expect(readMode('b', 'template')).toBe('edit')
    expect(readMode(null, 'run')).toBe('show')
  })

  it('显示选择缺省是「全部」；记下的按类型顺序读回来，认不得的类型丢掉', () => {
    expect(presetOf(readPick('a').types)).toBe('all')
    // 资源组缺省拆开。
    expect(readPick('a').split).toBe(true)
    writePick('a', { types: ['memory', 'board'], desc: true, split: false })
    resetShowPrefsCache()
    expect(readPick('a')).toEqual({ types: ['board', 'memory'], desc: true, split: false })
    store.set('workflow-lite.show', JSON.stringify({ a: { types: ['board', 'nope'], run: 'x' } }))
    resetShowPrefsCache()
    expect(readPick('a').types).toEqual(['board'])
    expect(readMode('a', 'run')).toBe('show')
  })

  it('记坏了按缺省', () => {
    store.set('workflow-lite.show', '{oops')
    resetShowPrefsCache()
    expect(readMode('a', 'template')).toBe('edit')
  })

  it('常用组合按集合比，对不上是自定义', () => {
    expect(presetOf([])).toBe('flow')
    expect(presetOf(['board', 'resource'])).toBe('out')
    expect(presetOf(['board'])).toBe('board')
    expect(presetOf(['resource', 'board', 'input', 'memory', 'trigger'])).toBe('all')
    expect(presetOf(['memory'])).toBeNull()
  })
})
