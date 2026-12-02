/**
 * `withSession`：派生图的现场生成（`graph/load` / `run/latest`）带会话，实例还没建时也能读
 * 触发集合；没有会话就不带（服务端退回空集合、只画 phase 第一步）。
 */

import { describe, expect, it } from 'vitest'
import { withSession } from '../../src/client/rpc.ts'

describe('withSession', () => {
  it('有会话：payload 带上 session', () => {
    expect(withSession({ name: '图' }, 'session-a')).toEqual({
      name: '图',
      session: 'session-a',
    })
    expect(withSession({ workflow: '图', targets: [] }, 'session-a')).toEqual({
      workflow: '图',
      targets: [],
      session: 'session-a',
    })
  })

  it('没有会话 / 空串：原样返回（不造一个空 session）', () => {
    const payload = { name: '图' }
    expect(withSession(payload, undefined)).toBe(payload)
    expect(withSession(payload, '')).toBe(payload)
  })
})
