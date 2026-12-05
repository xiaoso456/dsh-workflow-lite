/**
 * 步骤卡上执行者标志的悬停提示：设了的几项按清单写名字，没读到清单写 id；不生效时末尾加一句；没设回 null。
 */

import { describe, expect, it } from 'vitest'
import { zh } from '../../src/client/i18n.ts'
import { executorTip } from '../../src/client/model/executorTip.ts'
import type { HostAgentsResponse } from '../../src/shared/wire/host.ts'

const t = (key: keyof typeof zh): string => zh[key]

const CATALOG = {
  presets: [{ id: 'reviewer', name: 'Reviewer', isDefault: false }],
  providers: [
    {
      id: 'go',
      name: 'OpenCode Go',
      models: [
        {
          id: 'flash',
          name: 'DeepSeek V4.1 Flash',
          efforts: [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
          ],
        },
      ],
    },
  ],
  failures: [],
  modelSelectable: true,
  executors: { available: true, preset: true, model: true },
} as unknown as HostAgentsResponse

const FULL = { preset: 'reviewer', model: { provider: 'go', model: 'flash', effort: 'high' } }

describe('执行者标志的提示', () => {
  it('预设、模型、思考强度逐行写名字', () => {
    expect(executorTip(t, CATALOG, FULL, false)).toBe(
      ['执行者', '预设：Reviewer', '模型：DeepSeek V4.1 Flash', '思考强度：高'].join('\n'),
    )
  })

  it('只设了的项才写；没读到清单写 id', () => {
    expect(executorTip(t, null, { model: { provider: 'go', model: 'flash' } }, false)).toBe(
      ['执行者', '模型：flash'].join('\n'),
    )
    expect(executorTip(t, null, { preset: 'reviewer' }, false)).toBe(
      ['执行者', '预设：reviewer'].join('\n'),
    )
  })

  it('不生效时末尾说一句；没设执行者回 null', () => {
    expect(executorTip(t, CATALOG, { preset: 'reviewer' }, true)?.split('\n').at(-1)).toBe(
      zh['ins.executorIdle'],
    )
    expect(executorTip(t, CATALOG, { prompt: 'x' }, false)).toBeNull()
  })
})
