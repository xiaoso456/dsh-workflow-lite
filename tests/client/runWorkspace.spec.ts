/**
 * 侧边栏页面执行时选的工作区：会话列表里的工作区按最近动静排、同一个文件夹只列一次；按工作流记在浏览器里。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readRunWorkspace,
  workspaceChoices,
  writeRunWorkspace,
} from '../../src/client/app/runWorkspace.ts'
import type { SessionRow } from '../../src/client/app/sessions.ts'

const APP = String.raw`D:\code\app`

function row(id: string, patch: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    title: id,
    cwd: APP,
    running: false,
    updatedAt: 0,
    blank: false,
    subagent: false,
    ...patch,
  }
}

describe('runWorkspace', () => {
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

  it('workspaceChoices 合并同一个文件夹、取最新的时刻、跳过子代理和没有工作区的会话', () => {
    const choices = workspaceChoices([
      row('a', { updatedAt: 1 }),
      row('b', { updatedAt: 5, cwd: 'd:/code/app/' }),
      row('c', { updatedAt: 3, cwd: 'D:/notes' }),
      row('d', { updatedAt: 9, cwd: 'D:/secret', subagent: true }),
      row('e', { updatedAt: 9, cwd: undefined }),
      row('f', { updatedAt: 2, cwd: 'D:/blog', blank: true }),
    ])
    expect(choices).toEqual([
      { path: APP, name: 'app', updatedAt: 5 },
      { path: 'D:/notes', name: 'notes', updatedAt: 3 },
      { path: 'D:/blog', name: 'blog', updatedAt: 2 },
    ])
  })

  it('按工作流记、读；没记过、记坏了都当没选', () => {
    expect(readRunWorkspace('日报')).toBeUndefined()
    expect(readRunWorkspace(null)).toBeUndefined()
    writeRunWorkspace('日报', APP)
    writeRunWorkspace('巡检', 'D:/notes')
    expect(readRunWorkspace('日报')).toBe(APP)
    expect(readRunWorkspace('巡检')).toBe('D:/notes')
    store.set('workflow-lite.runWorkspace', '{broken')
    expect(readRunWorkspace('日报')).toBeUndefined()
    store.set('workflow-lite.runWorkspace', JSON.stringify({ 日报: { path: '', at: 1 } }))
    expect(readRunWorkspace('日报')).toBeUndefined()
  })
})
