/**
 * 「设置」页草稿换算与数字步进。
 */

import { describe, expect, it } from 'vitest'
import { fromDraft, stepNumber, toDraft } from '../../src/client/app/usePluginConfig.ts'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import type { PluginConfigValues } from '../../src/shared/wire/config.ts'

const t = (key: LocaleKey): string => zh[key]

const SAVED: PluginConfigValues = {
  dataDir: '/data/wl',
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

describe('设置草稿与数字步进', () => {
  it('草稿与配置互转无损，非整 KB 在未修改时保留原字节数', () => {
    const draft = toDraft(SAVED)
    expect(draft.maxResultBytes).toBe('256')
    expect(fromDraft(draft, SAVED, t)).toEqual({ values: SAVED, errors: {} })

    const odd = { ...SAVED, maxResultBytes: 300_000 }
    expect(fromDraft(toDraft(odd), odd, t).values.maxResultBytes).toBe(300_000)
    expect(
      fromDraft({ ...toDraft(odd), maxResultBytes: '512' }, odd, t).values.maxResultBytes,
    ).toBe(524_288)
  })

  it('校验必填、整数、下限、主机格式与数据目录空白', () => {
    const { values, errors } = fromDraft(
      {
        dataDir: '  D:/flows ',
        maxNodes: '',
        saveDebounceMs: '1.5',
        maxResultBytes: '0',
        installSkill: false,
        sidebarEntry: false,
        toolOnDemand: false,
        triggerPort: '80',
        triggerHost: '192.168.1',
        triggerShell: '',
        triggerOutputLines: '300',
        downloadMirror: '',
      },
      SAVED,
      t,
    )
    expect(values.dataDir).toBe('D:/flows')
    expect(values.installSkill).toBe(false)
    expect(values.sidebarEntry).toBe(false)
    expect(values.toolOnDemand).toBe(false)
    expect(Object.keys(errors).sort()).toEqual([
      'maxNodes',
      'maxResultBytes',
      'saveDebounceMs',
      'triggerHost',
      'triggerPort',
    ])
    expect(fromDraft({ ...toDraft(SAVED), dataDir: '   ' }, SAVED, t).errors.dataDir).toBeTruthy()
  })

  it('步进支持单步、Shift 十倍与非整步对齐到最近步长', () => {
    expect(stepNumber('triggerPort', 3791, 1, false)).toBe(3792)
    expect(stepNumber('saveDebounceMs', 400, 1, false)).toBe(450)
    expect(stepNumber('saveDebounceMs', 1200, 1, true)).toBe(1500)
    expect(stepNumber('maxNodes', 405, 1, false)).toBe(410)
    expect(stepNumber('maxNodes', 405, -1, false)).toBe(400)
  })
})
