/**
 * 导入预览里「并入已有的」之前先存一版（saveBeforeMerge）：编辑页正开着那张时先把改动写下去，写不下去就不存。
 */

import { describe, expect, it } from 'vitest'
import { type ImportApplyDeps, saveBeforeMerge } from '../../src/client/app/importApply.ts'
import { zh } from '../../src/client/i18n.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { PackImportPreview } from '../../src/shared/pack.ts'

const t = (key: keyof typeof zh): string => zh[key]

const preview = { name: '代码评审' } as PackImportPreview

function deps(current: string | null, flushed: boolean) {
  const calls: string[] = []
  const rpc = {
    call: async (endpoint: string, args: unknown) => {
      calls.push(`${endpoint} ${JSON.stringify(args)}`)
      if (endpoint === 'graph/versionSave') return { version: { n: 3 } }
      throw new Error(`unexpected ${endpoint}`)
    },
  } as WorkflowLiteRpc
  let flushes = 0
  const value: ImportApplyDeps = {
    t,
    rpc,
    scope: {},
    current,
    flush: async () => {
      flushes += 1
      return flushed
    },
  }
  return { value, calls, flushes: () => flushes }
}

describe('并入前先存一版', () => {
  it('存同名那张、带上说明，回存成的版本号；没开在编辑页就不用先写', async () => {
    const d = deps('别的', true)
    expect(await saveBeforeMerge(d.value, preview)).toBe(3)
    expect(d.flushes()).toBe(0)
    expect(d.calls).toEqual([
      `graph/versionSave ${JSON.stringify({ name: '代码评审', note: zh['pack.saveNote'] })}`,
    ])
  })

  it('编辑页正开着它：先把改动写下去再存', async () => {
    const d = deps('代码评审', true)
    expect(await saveBeforeMerge(d.value, preview)).toBe(3)
    expect(d.flushes()).toBe(1)
    expect(d.calls).toHaveLength(1)
  })

  it('改动写不下去就不存，报顶栏的保存问题', async () => {
    const d = deps('代码评审', false)
    await expect(saveBeforeMerge(d.value, preview)).rejects.toThrow(zh['ver.flushFailed'])
    expect(d.calls).toEqual([])
  })
})
