import { describe, expect, it } from 'vitest'
import { createDataReady } from '../../../src/host/store/readiness.ts'
import { fail, type Outcome, ok } from '../../../src/host/store/repoResult.ts'

describe('数据目录准备好了没有', () => {
  it('同时来问的等同一次；做成之后不再重做', async () => {
    let runs = 0
    const ready = createDataReady(
      async () => {
        runs += 1
        return ok(null)
      },
      () => {},
    )
    expect(await Promise.all([ready(), ready()])).toEqual([ok(null), ok(null)])
    expect((await ready()).ok).toBe(true)
    expect(runs).toBe(1)
  })

  it('没做成就回原因（抛的、回错的都算），下次来问重做；原因一样只记一次日志', async () => {
    const outcomes: (() => Outcome<null>)[] = [
      () => {
        throw new Error('EMFILE: too many open files')
      },
      () => {
        throw new Error('EMFILE: too many open files')
      },
      () => fail('invalid_args', '目录不可写'),
      () => ok(null),
    ]
    const warnings: string[] = []
    const ready = createDataReady(
      async () => (outcomes.shift() as () => Outcome<null>)(),
      (message) => warnings.push(message),
    )
    expect(await ready()).toMatchObject({
      ok: false,
      error: { code: 'io_error', message: expect.stringContaining('EMFILE') },
    })
    expect((await ready()).ok).toBe(false)
    expect(await ready()).toMatchObject({ ok: false, error: { code: 'invalid_args' } })
    expect((await ready()).ok).toBe(true)
    expect(warnings).toHaveLength(2)
  })
})
