import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSessionPick, restoredRun, writeSessionPick } from '../../src/client/app/sessionPick.ts'

describe('sessionPick', () => {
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
  })
  afterEach(() => vi.unstubAllGlobals())

  it('按会话隔离读写并在换回编辑时清除实例，无会话/损坏数据时返回 null', () => {
    writeSessionPick('s1', { workflow: '日报', run: 'r1' })
    writeSessionPick('s2', { workflow: '巡检' })
    expect(readSessionPick('s1')).toEqual({ workflow: '日报', run: 'r1' })
    expect(readSessionPick('s2')).toEqual({ workflow: '巡检' })
    expect(readSessionPick('s3')).toBeNull()
    expect(readSessionPick(undefined)).toBeNull()
    writeSessionPick(undefined, { workflow: '周报' })
    expect(readSessionPick(undefined)).toEqual({ workflow: '周报' })
    expect(readSessionPick('s1')).toEqual({ workflow: '日报', run: 'r1' })

    writeSessionPick('s1', { workflow: '日报' })
    expect(readSessionPick('s1')).toEqual({ workflow: '日报' })

    store.set('workflow-lite.sessionPick', '{oops')
    expect(readSessionPick('s1')).toBeNull()
  })

  it('restoredRun 优先恢复上次在看的对象，不存在时回退当前实例', () => {
    const both = { run: true, workflow: true }
    expect(restoredRun({ workflow: '日报', run: 'r1' }, both, 'r9')).toBe('r1')
    expect(restoredRun({ workflow: '日报' }, both, 'r9')).toBeUndefined()
    expect(restoredRun({ workflow: '日报', run: 'r1' }, { run: false, workflow: true }, 'r9')).toBe(
      'r9',
    )
    expect(restoredRun({ workflow: '日报' }, { run: false, workflow: false }, 'r9')).toBe('r9')
    expect(restoredRun(null, { run: false, workflow: false }, undefined)).toBeUndefined()
  })
})
