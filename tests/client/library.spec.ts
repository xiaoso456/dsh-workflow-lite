import { describe, expect, it } from 'vitest'
import type { LocaleKey } from '../../src/client/i18n.ts'
import { en, zh } from '../../src/client/i18n.ts'
import {
  decodeStepSource,
  encodeStepSource,
  INPUT_KIND_OPTIONS,
  PRESETS,
  presetData,
  starterGraph,
} from '../../src/client/model/library.ts'
import { isInput, isResource, makeEdgeId, outputSpecs } from '../../src/shared/model.ts'
import { checkLabel, checkName, checkText } from '../../src/shared/naming.ts'
import { INPUT_KINDS, type WorkflowDocument } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

const t = (key: LocaleKey): string => zh[key]

describe('拖放载荷', () => {
  it('编码后能原样解回来，非法或原型污染载荷返回 null', () => {
    for (const source of [
      { kind: 'blank' },
      { kind: 'resource' },
      { kind: 'input' },
      { kind: 'preset', id: 'scan' },
      { kind: 'template', name: 'my-check' },
    ] as const) {
      expect(decodeStepSource(encodeStepSource(source))).toEqual(source)
    }
    for (const raw of [
      null,
      undefined,
      '',
      'hello',
      '42',
      '[]',
      '{"kind":"preset"}',
      '{"kind":"preset","id":""}',
      '{"kind":"template","name":7}',
      '{"kind":"other"}',
      '{"__proto__":{"kind":"blank"}}',
    ]) {
      expect(decodeStepSource(raw)).toBeNull()
    }
  })
})

describe('内置步骤与词典', () => {
  it('id、双语显示名与输出规则都合法，输入类型齐全', () => {
    expect(INPUT_KIND_OPTIONS.map((option) => option.kind)).toEqual([...INPUT_KINDS])
    for (const preset of PRESETS) {
      expect(checkName(preset.id)).toBeNull()
      expect(checkLabel(t(preset.labelKey))).toBeNull()
      expect(checkLabel(en[preset.labelKey])).toBeNull()
      const data = presetData(preset, t)
      expect(data.prompt).not.toBe('')
      if (preset.output === false) {
        expect(data.output).toBe(false)
      } else {
        const specs = outputSpecs(data.output)
        expect(specs).toHaveLength(1)
        expect(specs[0]?.path).toBe(preset.output)
        expect(checkText(specs[0]?.rule ?? '', 'rule')).toBeNull()
        if (preset.ruleKey !== undefined) expect(en[preset.ruleKey]).not.toBe('')
      }
    }
  })

  it('中英文词典键完全一致', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

describe('示例流程', () => {
  it('连线、资源交接与提问齐全，且整张图零警告通过校验', () => {
    const { nodes, edges, settings } = starterGraph(t)
    const ids = new Set(nodes.map((node) => node.id))
    for (const edge of edges) {
      expect(ids.has(edge.source)).toBe(true)
      expect(ids.has(edge.target)).toBe(true)
    }
    expect(settings).toEqual({ runState: true })
    expect(nodes.filter(isInput).length).toBeGreaterThanOrEqual(2)
    expect(nodes.filter(isResource).length).toBeGreaterThanOrEqual(4)
    expect(edges.some((edge) => edge.update === true)).toBe(true)
    expect(edges.some((edge) => edge.handoff !== undefined)).toBe(true)

    const document: WorkflowDocument = {
      nodes,
      edges: edges.map((edge) => ({
        id: makeEdgeId(edge.source, edge.target, edge.when),
        source: edge.source,
        target: edge.target,
        sourceHandle: null,
        targetHandle: null,
        data: {
          ...(edge.when === undefined ? {} : { when: edge.when }),
          ...(edge.handoff === undefined ? {} : { handoff: edge.handoff }),
          ...(edge.update === true ? { update: true as const } : {}),
        },
      })),
      viewport: { x: 0, y: 0, zoom: 1 },
      settings,
    }
    const report = validateDocument(document, { workflowName: 'starter', maxNodes: 200 })
    expect(report.save).toEqual([])
    expect(report.warning).toEqual([])
    expect(report.compile).toEqual([])
  })
})
