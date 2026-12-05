/**
 * `src/client/model/connect.ts`：拖线时哪些连接点能连、连上会是什么线。
 */

import { describe, expect, it } from 'vitest'
import { dragKindOf, linkAllowed, previewLink } from '../../src/client/model/connect.ts'
import type { ResourceNode, StepNode, WorkflowDocument } from '../../src/shared/types.ts'

const step = (id: string): StepNode => ({
  id,
  type: 'wfNode',
  position: { x: 0, y: 0 },
  data: { prompt: id },
})

const file = (id: string, path: string): ResourceNode => ({
  id,
  type: 'wfResource',
  position: { x: 0, y: 0 },
  data: { items: [{ kind: 'file', value: path }] },
})

const doc: WorkflowDocument = {
  nodes: [
    step('review'),
    step('fix'),
    file('f', 'review.md'),
    file('g', 'notes.md'),
    { id: 'q', type: 'wfInput', position: { x: 0, y: 0 }, data: { question: '问' } },
  ],
  edges: [
    { id: 'review->f', source: 'review', target: 'f', sourceHandle: null, targetHandle: null },
  ],
  viewport: { x: 0, y: 0, zoom: 1 },
}

describe('connect', () => {
  it('dragKindOf 与 linkAllowed 区分节点、连接点（含底边总线）与禁连方向', () => {
    expect(dragKindOf('step', 'out')).toBe('flow')
    expect(dragKindOf('step', 'fileUp')).toBe('write')
    expect(dragKindOf('step', 'in')).toBe('back')
    expect(dragKindOf('step', 'readTop')).toBe('readBack')
    expect(dragKindOf('resource', 'outBus')).toBe('read')
    expect(dragKindOf('resource', 'inBus')).toBe('writeBack')
    expect(dragKindOf('resource', 'file')).toBeNull()
    expect(dragKindOf('input', 'outBus')).toBe('ask')
    expect(dragKindOf('input', 'in')).toBeNull()

    for (const [edge, ok] of [
      [{ source: 'review', sourceHandle: 'out', target: 'fix', targetHandle: 'in' }, true],
      [{ source: 'review', sourceHandle: 'file', target: 'g', targetHandle: 'in' }, true],
      [{ source: 'fix', sourceHandle: 'fileUp', target: 'g', targetHandle: 'inBus' }, true],
      [{ source: 'f', sourceHandle: 'outBus', target: 'fix', targetHandle: 'readTop' }, true],
      [{ source: 'q', sourceHandle: 'out', target: 'fix', targetHandle: 'read' }, true],
      [{ source: 'q', sourceHandle: 'out', target: 'fix', targetHandle: 'in' }, true],
      [{ source: 'fix', sourceHandle: 'out', target: 'fix', targetHandle: 'in' }, false],
      [{ source: 'review', sourceHandle: 'out', target: 'f', targetHandle: 'in' }, false],
      [{ source: 'review', sourceHandle: 'file', target: 'fix', targetHandle: 'in' }, false],
      [{ source: 'review', sourceHandle: 'out', target: 'fix', targetHandle: 'file' }, false],
      [{ source: 'fix', sourceHandle: 'out', target: 'q', targetHandle: 'out' }, false],
    ] as const) {
      expect(linkAllowed(doc, edge), JSON.stringify(edge)).toBe(ok)
    }
  })

  it('previewLink 区分流程、产出、更新、读取、提问，并标出已存在的连线', () => {
    expect(
      previewLink(doc, { source: 'review', sourceHandle: 'out', target: 'fix', targetHandle: 'in' })
        ?.kind,
    ).toBe('flow')
    expect(
      previewLink(doc, { source: 'fix', sourceHandle: 'file', target: 'g', targetHandle: 'in' })
        ?.kind,
    ).toBe('produce')
    expect(
      previewLink(doc, { source: 'fix', sourceHandle: 'file', target: 'f', targetHandle: 'in' })
        ?.kind,
    ).toBe('update')
    expect(
      previewLink(doc, {
        source: 'review',
        sourceHandle: 'file',
        target: 'f',
        targetHandle: 'in',
      }),
    ).toMatchObject({ kind: 'produce', exists: true })
    expect(
      previewLink(doc, { source: 'f', sourceHandle: 'out', target: 'fix', targetHandle: 'in' })
        ?.kind,
    ).toBe('read')
    expect(
      previewLink(doc, { source: 'q', sourceHandle: 'out', target: 'fix', targetHandle: 'read' })
        ?.kind,
    ).toBe('ask')
    expect(
      previewLink(doc, { source: 'f', sourceHandle: 'out', target: 'g', targetHandle: 'in' }),
    ).toBeNull()
  })
})
