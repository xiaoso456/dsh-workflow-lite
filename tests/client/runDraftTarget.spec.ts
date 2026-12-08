/**
 * `draftTarget`：实例视图的草稿只能写到**自己**那个实例的 key。
 *
 * 对应真实事故：切换实例时 `draft` 还是上一个实例的，`writeDraft(新 id, 旧草稿)`
 * 把旧改动写进新实例的 key，新实例随即读出来——用户看到「改一个实例，其他实例也跟着改了」。
 *
 * @module tests/client/runDraftTarget
 */

import { describe, expect, it } from 'vitest'
import { draftTarget } from '../../src/client/app/useRuns.ts'

describe('draftTarget', () => {
  it('同一个实例：每次都写它自己的 key', () => {
    const owner = { current: 'A' }
    expect(draftTarget(owner, 'A')).toBe('A')
    expect(draftTarget(owner, 'A')).toBe('A')
  })

  it('切换实例的那一次返回 null（那份草稿属于上一个实例，不能写到新 key）', () => {
    const owner = { current: 'A' }
    // 用户在 A 改了草稿；随后切到 B，此时 `draft` 仍是 A 的。
    expect(draftTarget(owner, 'B')).toBeNull()
    // 归属已改成 B；B 的草稿真的变化后才写。
    expect(draftTarget(owner, 'B')).toBe('B')
  })

  it('A → B → A 来回切：每次切换都跳过，不会互相覆盖', () => {
    const owner = { current: 'A' }
    expect(draftTarget(owner, 'B')).toBeNull()
    expect(draftTarget(owner, 'A')).toBeNull()
    expect(draftTarget(owner, 'A')).toBe('A')
    expect(draftTarget(owner, 'B')).toBeNull()
    expect(draftTarget(owner, 'B')).toBe('B')
  })
})
