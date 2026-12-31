import { describe, expect, it } from 'vitest'
import {
  readPluginConfig,
  type SettingsPort,
  type SettingsRow,
  writePluginConfig,
} from '../../src/host/pluginConfig.ts'
import type { PluginConfigValues } from '../../src/shared/wire/config.ts'

const DEFAULTS: PluginConfigValues = {
  dataDir: '/home/u/.dsh/workflow-lite',
  maxNodes: 400,
  saveDebounceMs: 400,
  maxResultBytes: 262_144,
  installSkill: true,
  sidebarEntry: true,
  toolOnDemand: true,
  triggerPort: 3791,
  triggerHost: '127.0.0.1',
  triggerShell: '',
  triggerOutputLines: 300,
  downloadMirror: '',
}

function fakePort(
  options: { ns?: string; writable?: boolean; user?: Record<string, unknown> } = {},
) {
  let user: Record<string, unknown> = { ...(options.user ?? {}) }
  let revision = 3
  const calls: unknown[] = []
  const port: SettingsPort = {
    writable: options.writable ?? true,
    describe: (): SettingsRow[] => [
      { ns: 'llm-deepseek', revision: 9, value: { apiKey: 'x' } },
      {
        ns: options.ns ?? 'workflow-lite',
        revision,
        value: { ...DEFAULTS, routePrefix: '/workflow-lite', ...user },
        base: { ...DEFAULTS, routePrefix: '/workflow-lite' },
        user,
      },
    ],
    mutate: async (ns, ops, expected) => {
      calls.push({ ns, ops, expected })
      if (expected !== revision) {
        throw Object.assign(new Error('stale'), { code: 'SETTINGS_CONFLICT' })
      }
      const next = { ...user }
      for (const op of ops) {
        const key = op.path[0] ?? ''
        if (op.op === 'unset') delete next[key]
        else next[key] = op.value
      }
      user = next
      revision += 1
    },
  }
  return { port, calls }
}

const live = () => DEFAULTS

describe('pluginConfig', () => {
  it('readPluginConfig：无服务时只读默认；有服务按字段识别行并隐藏 routePrefix 细节', () => {
    expect(readPluginConfig(undefined, live)).toMatchObject({
      available: false,
      writable: false,
      values: DEFAULTS,
    })

    const { port } = fakePort({ ns: 'custom-ns', user: { maxNodes: 600 } })
    const view = readPluginConfig(port, live)
    expect(view).toMatchObject({
      available: true,
      revision: 3,
      overridden: ['maxNodes'],
    })
    expect(view.values.maxNodes).toBe(600)
    expect(Object.keys(view.values)).not.toContain('routePrefix')
  })

  it('writePluginConfig：编辑与复位合并成一次 mutate（带版本号）；过期修订号报 conflict', async () => {
    const { port, calls } = fakePort({ user: { saveDebounceMs: 800 } })
    const outcome = await writePluginConfig(port, live, {
      revision: 3,
      set: { maxNodes: 500, dataDir: '  D:/flows  ' },
      reset: ['saveDebounceMs'],
    })
    expect(calls).toEqual([
      {
        ns: 'workflow-lite',
        expected: 3,
        ops: [
          { op: 'unset', path: ['saveDebounceMs'] },
          { op: 'set', path: ['maxNodes'], value: 500 },
          { op: 'set', path: ['dataDir'], value: 'D:/flows' },
        ],
      },
    ])
    expect(outcome.ok && outcome.result).toMatchObject({
      revision: 4,
      values: { maxNodes: 500, dataDir: 'D:/flows' },
    })

    expect(
      await writePluginConfig(port, live, { revision: 1, set: { maxNodes: 500 } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    })
  })

  it('writePluginConfig：非法字段在写之前拦截；有效 triggerShell 允许写入', async () => {
    for (const set of [
      { maxNodes: 0 },
      { saveDebounceMs: -1 },
      { maxResultBytes: 100 },
      { dataDir: '   ' },
      { installSkill: 'yes' },
      { sidebarEntry: 'off' },
      { toolOnDemand: 'off' },
      { routePrefix: '/x' },
      { triggerHost: 'localhost' },
      { triggerHost: '256.1.1.1' },
      { triggerShell: 'pwsh' },
      { triggerShell: String.raw`C:\Tools\notepad.exe` },
    ]) {
      const { port, calls } = fakePort()
      expect(
        await writePluginConfig(port, live, { revision: 3, set }),
        JSON.stringify(set),
      ).toMatchObject({
        ok: false,
        error: { code: 'invalid_args' },
      })
      expect(calls).toEqual([])
    }

    for (const triggerShell of [
      String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
      '/usr/bin/zsh',
      '',
    ]) {
      const { port, calls } = fakePort()
      expect((await writePluginConfig(port, live, { revision: 3, set: { triggerShell } })).ok).toBe(
        true,
      )
      expect(calls).toHaveLength(1)
    }
  })

  it('服务缺失或只读时返回 unavailable', async () => {
    expect(
      await writePluginConfig(undefined, live, { revision: 0, set: { maxNodes: 9 } }),
    ).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(
      await writePluginConfig(fakePort({ writable: false }).port, live, {
        revision: 3,
        set: { maxNodes: 9 },
      }),
    ).toMatchObject({ ok: false, error: { code: 'unavailable' } })
  })
})
