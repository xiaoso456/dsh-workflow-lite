/**
 * `draftTarget`：实例视图的草稿只能写到**自己**那个实例的 key。
 *
 * 对应真实事故：切换实例时 `draft` 还是上一个实例的，`writeDraft(新 id, 旧草稿)`
 * 把旧改动写进新实例的 key，新实例随即读出来——用户看到「改一个实例，其他实例也跟着改了」。
 *
 * @module tests/client/runDraftTarget
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { draftTarget, writeDraftFor } from '../../src/client/app/useRuns.ts'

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

describe('writeDraftFor：effect 实际调的那个函数', () => {
  const collect = () => {
    const calls: { id: string; edits: unknown; note: string }[] = []
    const write = (id: string, edits: unknown, note: string): void => {
      calls.push({ id, edits, note })
    }
    return { calls, write }
  }

  it('同一个实例：正常写它自己的 key', () => {
    const owner = { current: 'A' }
    const { calls, write } = collect()
    writeDraftFor(owner, 'A', [{ path: ['status'], from: null, to: 'done' }], 'n', write)
    expect(calls).toEqual([
      { id: 'A', edits: [{ path: ['status'], from: null, to: 'done' }], note: 'n' },
    ])
  })

  it('切换实例的那一次：一次都不写（旧草稿不会落到新实例的 key）', () => {
    const owner = { current: 'A' }
    const { calls, write } = collect()
    // 用户在 A 改了草稿，随后切到 B：此时 draft 仍是 A 的。
    writeDraftFor(owner, 'B', [{ path: ['status'], from: null, to: 'done' }], '', write)
    expect(calls).toEqual([])
    // 之后 B 自己改动才写。
    writeDraftFor(owner, 'B', [{ path: ['status'], from: 'done', to: 'running' }], '', write)
    expect(calls.map((call) => call.id)).toEqual(['B'])
  })

  it('A → B → A：每次切换都不写，草稿不会互相覆盖', () => {
    const owner = { current: 'A' }
    const { calls, write } = collect()
    writeDraftFor(owner, 'B', [{ path: ['a'], from: null, to: 1 }], '', write) // 切到 B：跳过
    writeDraftFor(owner, 'A', [{ path: ['b'], from: null, to: 2 }], '', write) // 切回 A：跳过
    writeDraftFor(owner, 'A', [{ path: ['c'], from: null, to: 3 }], '', write) // A 自己改：写
    expect(calls).toEqual([{ id: 'A', edits: [{ path: ['c'], from: null, to: 3 }], note: '' }])
  })
})

describe('useRun 的草稿 effect 必须走 writeDraftFor', () => {
  it('源码里不能出现裸的 writeDraft(id, draft, note) 接线', () => {
    // 这条守住「接线本身」：`writeDraftFor` 单测抓不到 effect 被改回旧接线
    //（实测把 effect 改回 `writeDraft(id, draft, note)` 时，纯函数测试仍全绿）。
    const source = readFileSync('src/client/app/useRuns.ts', 'utf8')
    // 只看**代码行**（行首缩进的调用），注释里的反例说明不算。
    expect(source).not.toMatch(/^\s+writeDraft\(id, draft, note\)/mu)
    expect(source).toMatch(/writeDraftFor\(draftOwner,\s*id,\s*draft,\s*note,\s*writeDraft\)/u)
    // 归属必须是**跨渲染稳定**的 ref：`{ current: id }` 每渲染新建，切换时 current 已是新 id，
    // `draftTarget` 就返回 id 而不是 null，旧草稿又会被写进新实例（F6，tsc 也发现不了）。
    expect(source).toMatch(/const draftOwner = useRef\(id\)/u)
  })
})
