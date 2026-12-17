/**
 * 侧边栏入口开关：值变了才通知；设置表单的快照只在读到开关时算数；存的时候回到默认值就恢复默认。
 */

import { describe, expect, it } from 'vitest'
import {
  createSidebarEntry,
  entryFromForm,
  saveSidebarEntry,
} from '../../src/client/app/sidebarEntry.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { PluginConfigView } from '../../src/shared/wire/config.ts'

function view(patch: Partial<PluginConfigView>, sidebarEntry: boolean): PluginConfigView {
  const values = {
    dataDir: 'D:/flows',
    maxNodes: 400,
    saveDebounceMs: 400,
    maxResultBytes: 262144,
    installSkill: true,
    triggerPort: 3791,
    triggerHost: '127.0.0.1',
    triggerShell: '',
    triggerOutputLines: 300,
    downloadMirror: '',
    sidebarEntry,
  }
  return {
    available: true,
    writable: true,
    revision: 7,
    values,
    defaults: { ...values, sidebarEntry: true },
    overridden: [],
    ...patch,
  }
}

function fakeRpc(current: PluginConfigView): { rpc: WorkflowLiteRpc; writes: unknown[] } {
  const writes: unknown[] = []
  const rpc = {
    call: async (endpoint: string, payload: unknown) => {
      if (endpoint === 'config/get') return current
      writes.push(payload)
      return current
    },
  } as unknown as WorkflowLiteRpc
  return { rpc, writes }
}

describe('sidebarEntry', () => {
  it('值变了才通知订阅者', () => {
    const entry = createSidebarEntry()
    let calls = 0
    const stop = entry.subscribe(() => calls++)
    entry.set(true)
    entry.set(false)
    entry.set(false)
    expect(entry.get()).toBe(false)
    expect(calls).toBe(1)
    stop()
    entry.set(true)
    expect(calls).toBe(1)
  })

  it('entryFromForm 只认读到了的开关', () => {
    expect(entryFromForm({ status: 'loading', value: undefined })).toBeUndefined()
    expect(entryFromForm({ status: 'ready', value: { sidebarEntry: false } })).toBe(false)
    expect(entryFromForm({ status: 'ready', value: { sidebarEntry: 'no' } })).toBeUndefined()
    expect(entryFromForm({ status: 'unavailable', value: { sidebarEntry: true } })).toBeUndefined()
  })

  it('关掉写「设成」；之前改过、拨回默认写「恢复」；没变不写', async () => {
    const off = fakeRpc(view({}, true))
    await saveSidebarEntry(off.rpc, false)
    expect(off.writes).toEqual([{ revision: 7, set: { sidebarEntry: false } }])

    const back = fakeRpc(view({ overridden: ['sidebarEntry'] }, false))
    await saveSidebarEntry(back.rpc, true)
    expect(back.writes).toEqual([{ revision: 7, reset: ['sidebarEntry'] }])

    const same = fakeRpc(view({}, true))
    await saveSidebarEntry(same.rpc, true)
    expect(same.writes).toEqual([])
  })
})
