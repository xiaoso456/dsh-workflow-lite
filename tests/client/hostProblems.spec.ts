/**
 * 「检查」里这台机器才有的问题：工作流设置、步骤的执行设置用不了时各报警告；
 * 执行方式用不上时步骤的不报，DSH 建不了执行者时只报一条；「跟随主 agent」不写现在是哪个。
 */

import { describe, expect, it } from 'vitest'
import { zh } from '../../src/client/i18n.ts'
import { hostProblems, needsCatalog } from '../../src/client/model/hostProblems.ts'
import { FOLLOW, presetOptions } from '../../src/client/model/sessionChoice.ts'
import {
  type ExecutionMode,
  NODE_TYPE,
  type NodeData,
  RESOURCE_TYPE,
  type WorkflowDocument,
  type WorkflowSettings,
} from '../../src/shared/types.ts'
import type { HostAgentsResponse } from '../../src/shared/wire/host.ts'

const t = (key: keyof typeof zh): string => zh[key]

const CATALOG: HostAgentsResponse = {
  presets: [{ id: 'standard', isDefault: true }],
  providers: [{ id: 'ds', name: 'DeepSeek', models: [{ id: 'v4', name: 'V4', efforts: [] }] }],
  failures: [],
  modelSelectable: true,
  executors: { available: true, preset: true, model: true },
} as HostAgentsResponse

function doc(steps: Record<string, NodeData>, settings?: WorkflowSettings): WorkflowDocument {
  return {
    nodes: Object.entries(steps).map(([id, data]) => ({
      id,
      type: NODE_TYPE,
      position: { x: 0, y: 0 },
      data: { prompt: id, ...data },
    })),
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    ...(settings === undefined ? {} : { settings }),
  }
}

/** 「自动」就是没设执行方式。 */
const mode = (value: ExecutionMode): WorkflowSettings => (value === 'auto' ? {} : { mode: value })

describe('hostProblems', () => {
  it('没设预设、模型时不读清单，也不报', () => {
    const plain = doc({ a: {} }, mode('team'))
    expect(needsCatalog(plain)).toBe(false)
    expect(needsCatalog(null)).toBe(false)
    expect(hostProblems(t, CATALOG, plain)).toEqual([])
    expect(needsCatalog(doc({ a: { preset: 'x' } }))).toBe(true)
  })

  it('工作流设置、步骤的执行设置用不了时各一条警告，步骤的那条能定位', () => {
    const problems = hostProblems(
      t,
      CATALOG,
      doc({ a: { label: '审查', preset: 'nope' } }, { mode: 'subagent', preset: 'gone' }),
    )
    expect(problems.map((item) => [item.level, item.node])).toEqual([
      ['warning', undefined],
      ['warning', 'a'],
    ])
    expect(problems[1]?.message).toContain('审查')
  })

  it('执行方式用不上时步骤的不报；清单没读到不报', () => {
    for (const value of ['serial', 'auto'] as const) {
      expect(hostProblems(t, CATALOG, doc({ a: { preset: 'nope' } }, mode(value)))).toEqual([])
    }
    expect(hostProblems(t, null, doc({ a: { preset: 'nope' } }, mode('team')))).toEqual([])
  })

  it('DSH 建不了执行者时，设了的步骤再多也只报一条', () => {
    const old = {
      ...CATALOG,
      executors: { available: false, preset: false, model: false },
    } satisfies HostAgentsResponse
    const problems = hostProblems(
      t,
      old,
      doc({ a: { preset: 'standard' }, b: { preset: 'standard' } }, mode('team')),
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]?.node).toBeUndefined()
  })

  it('「跟随主 agent」那一项不写现在用的是哪个', () => {
    const [follow] = presetOptions(t, CATALOG, undefined, 'lead', undefined)
    expect(follow).toEqual({ value: FOLLOW, label: t('session.followLead') })
    const [inherit] = presetOptions(t, CATALOG, undefined, 'default', undefined)
    expect(inherit?.desc).toBeDefined()
  })
})

describe('MCP 服务', () => {
  it('资源里写了这台 DSH 没配、停用的服务：各报一条，挂在资源卡上；清单没读到不报', () => {
    const document: WorkflowDocument = {
      nodes: [
        {
          id: 'tools',
          type: RESOURCE_TYPE,
          position: { x: 0, y: 0 },
          data: {
            label: '检索',
            items: [
              { kind: 'mcp', value: 'pubmed' },
              { kind: 'mcp', value: 'tmdb' },
              { kind: 'mcp', value: 'nope' },
            ],
          },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const mcp = {
      available: true,
      complete: true,
      servers: [
        { name: 'pubmed', enabled: true, source: 'manager' as const },
        { name: 'tmdb', enabled: false, source: 'manager' as const },
      ],
    }
    const problems = hostProblems(t, null, document, mcp)
    expect(problems.map((problem) => [problem.code, problem.node])).toEqual([
      ['mcp_unavailable', 'tools'],
      ['mcp_unavailable', 'tools'],
    ])
    expect(problems[0]?.message).toContain('tmdb')
    expect(problems[0]?.message).toContain('停用')
    expect(problems[1]?.message).toContain('nope')
    expect(hostProblems(t, null, document, null)).toEqual([])
  })
})
