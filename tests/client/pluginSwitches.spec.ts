/**
 * 插件详情页那几项开关：值变了才通知；设置表单的快照只在读到开关时算数；存的时候回到默认值就恢复默认。
 */

import { describe, expect, it } from 'vitest'
import {
  createPluginSwitches,
  type SwitchValues,
  savePluginSwitch,
  switchesFromForm,
} from '../../src/client/app/pluginSwitches.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { PluginConfigView } from '../../src/shared/wire/config.ts'

const ON: SwitchValues = { sidebarEntry: true, toolOnDemand: true }

function view(patch: Partial<PluginConfigView>, switches: SwitchValues): PluginConfigView {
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
    ...switches,
  }
  return {
    available: true,
    writable: true,
    revision: 7,
    values,
    defaults: { ...values, ...ON },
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

describe('插件详情页的开关', () => {
  it('值变了才通知订阅者，没变时还是同一个对象，别的设置项不收', () => {
    const switches = createPluginSwitches()
    let calls = 0
    const stop = switches.subscribe(() => calls++)
    const before = switches.get()
    expect(before).toEqual({ sidebarEntry: true, toolOnDemand: false })
    switches.set(view({}, before).values)
    expect(switches.get()).toBe(before)
    switches.set({ toolOnDemand: true })
    switches.set({ toolOnDemand: true })
    expect(switches.get()).toEqual(ON)
    expect(calls).toBe(1)
    stop()
    switches.set({ toolOnDemand: false })
    expect(calls).toBe(1)
  })

  it('switchesFromForm 只认读到了的开关', () => {
    expect(switchesFromForm({ status: 'loading', value: undefined })).toEqual({})
    expect(
      switchesFromForm({ status: 'ready', value: { sidebarEntry: false, toolOnDemand: 'no' } }),
    ).toEqual({ sidebarEntry: false })
    expect(switchesFromForm({ status: 'unavailable', value: { ...ON } })).toEqual({})
  })

  it('关掉写「设成」；之前改过、拨回默认写「恢复」；没变不写', async () => {
    const off = fakeRpc(view({}, ON))
    await savePluginSwitch(off.rpc, 'toolOnDemand', false)
    expect(off.writes).toEqual([{ revision: 7, set: { toolOnDemand: false } }])

    const back = fakeRpc(view({ overridden: ['sidebarEntry'] }, { ...ON, sidebarEntry: false }))
    await savePluginSwitch(back.rpc, 'sidebarEntry', true)
    expect(back.writes).toEqual([{ revision: 7, reset: ['sidebarEntry'] }])

    const same = fakeRpc(view({}, ON))
    await savePluginSwitch(same.rpc, 'toolOnDemand', true)
    expect(same.writes).toEqual([])
  })
})
