/**
 * 上次读远端的情况怎么记（markRead / markFailed）、怎么列（readStatusOf）：来源和记住的来源同一套。
 */

import { describe, expect, it } from 'vitest'
import { markFailed, markRead, readStatusOf } from '../../src/host/remote/readStatus.ts'
import type { ReadStatus } from '../../src/shared/wire/remote.ts'

const viaMirror = { mirror: 'ghproxy', url: 'https://mirror.test/x' }

describe('读远端的情况', () => {
  it('读到了：两个时间都记、清掉上次的原因，换上这次和镜像的关系', () => {
    const status: ReadStatus = { okAt: 1, error: '超时', unreachable: true, mirror: viaMirror }
    expect(markRead(status, 9, undefined)).toBe(status)
    expect(status).toEqual({ checkedAt: 9, okAt: 9 })
    markRead(status, 10, viaMirror)
    expect(status).toEqual({ checkedAt: 10, okAt: 10, mirror: viaMirror })
  })

  it('没读到：上次读到的时间照留，记原因和是不是没连通，去掉和镜像的关系', () => {
    const status: ReadStatus = { checkedAt: 1, okAt: 1, mirror: viaMirror }
    markFailed(status, 5, { message: '连不上', detail: { unreachable: true } })
    expect(status).toEqual({ checkedAt: 5, okAt: 1, error: '连不上', unreachable: true })
    markFailed(status, 6, { message: '404' })
    expect(status).toEqual({ checkedAt: 6, okAt: 1, error: '404' })
  })

  it('列出来只带有的几项，别的键不带', () => {
    const stored = { url: 'https://a.test', checkedAt: 3, error: '坏了', snapshot: {} }
    expect(readStatusOf(stored)).toEqual({ checkedAt: 3, error: '坏了' })
    expect(readStatusOf({})).toEqual({})
  })
})
