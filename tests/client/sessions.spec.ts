/**
 * 「执行」的会话选择：本会话在最前，其余是同一工作区里说过话的主会话；新建会话归入工作区或按目录建。
 */

import { describe, expect, it } from 'vitest'
import {
  type ConversationService,
  createSessionBridge,
  pickable,
  type SessionRow,
  type SessionsService,
} from '../../src/client/app/sessions.ts'

function row(id: string, patch: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    title: id,
    cwd: 'D:\\code\\app',
    running: false,
    updatedAt: 0,
    blank: false,
    subagent: false,
    ...patch,
  }
}

describe('sessions', () => {
  it('pickable 置顶本会话、过滤子代理/空白/异工作区，无 cwd 时不过滤工作区', () => {
    const rows = [
      row('old', { updatedAt: 1 }),
      row('self', { updatedAt: 0, blank: true }),
      row('new', { updatedAt: 9, cwd: 'd:/code/app/' }),
      row('child', { subagent: true, updatedAt: 5 }),
      row('fresh', { blank: true, updatedAt: 7 }),
      row('elsewhere', { cwd: 'D:\\code\\other', updatedAt: 8 }),
    ]
    expect(pickable(rows, 'self').map((item) => item.id)).toEqual(['self', 'new', 'old'])
    expect(
      pickable([row('self', { cwd: undefined }), row('a', { cwd: 'X:\\y' })], 'self').map(
        (item) => item.id,
      ),
    ).toEqual(['self', 'a'])
  })

  it('pickable 给了工作区：只列那个工作区里的（没有本会话时）', () => {
    const rows = [
      row('a', { updatedAt: 1 }),
      row('b', { updatedAt: 3, cwd: 'd:/code/app/' }),
      row('c', { cwd: 'D:/code/other', updatedAt: 9 }),
    ]
    expect(pickable(rows, undefined, 'D:/code/app').map((item) => item.id)).toEqual(['b', 'a'])
    expect(pickable(rows, undefined).map((item) => item.id)).toEqual(['c', 'b', 'a'])
  })

  it('createSessionBridge 优先按工作区建会话，无工作区信息时按 cwd 建并转发打开', async () => {
    const created: { workspaceId?: string; cwd?: string }[] = []
    const list = { ids: [], byId: {} }
    const sessions: SessionsService = {
      list: { getSnapshot: () => list, subscribe: () => () => {} },
      create: async (opts) => {
        created.push(opts ?? {})
        return 'new-session'
      },
      using: async () => {
        throw new Error('unused')
      },
    }
    const conversation: ConversationService = {
      input: {
        for: () => {
          throw new Error('unused')
        },
      },
    }
    const bridge = createSessionBridge()
    bridge.attach(sessions, conversation)

    const opened: string[] = []
    bridge.attachWorkspaces(
      {
        list: {
          getSnapshot: () => ({
            items: [
              { workspaceId: 'w-other', path: 'D:\\other', sessionIds: ['x'] },
              { workspaceId: 'w-app', path: 'D:\\code\\app', sessionIds: ['self'] },
            ],
          }),
          subscribe: () => () => {},
        },
      },
      { openSession: (id) => opened.push(id) },
    )
    expect(bridge.canCreate()).toBe(true)
    expect(await bridge.create('self', 'D:\\code\\app')).toBe('new-session')
    expect(await bridge.create('orphan', 'd:/code/app/')).toBe('new-session')
    // 侧边栏页面没有会话：按选的文件夹找工作区。
    expect(await bridge.create(undefined, 'D:/code/app')).toBe('new-session')
    expect(created).toEqual([
      { workspaceId: 'w-app' },
      { workspaceId: 'w-app' },
      { workspaceId: 'w-app' },
    ])
    expect(bridge.open('new-session')).toBe(true)
    expect(opened).toEqual(['new-session'])

    bridge.attachWorkspaces(undefined, undefined)
    expect(await bridge.create('self', 'D:\\code\\app')).toBe('new-session')
    expect(created.at(-1)).toEqual({ cwd: 'D:\\code\\app' })
    expect(bridge.open('new-session')).toBe(false)
  })
})
