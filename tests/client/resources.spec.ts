/**
 * 资源在画布上的样子：卡片高度估算（`model/layout.ts`）、一项简称、路径查重与 Skill 展示（`ui/kit/resourceUi.ts`）。
 */

import { describe, expect, it } from 'vitest'
import { type LocaleKey, zh } from '../../src/client/i18n.ts'
import { freeFilePath } from '../../src/client/model/editor.ts'
import {
  cardSize,
  isCompactResource,
  RES_H,
  RES_W,
  resourceHeight,
  tidy,
} from '../../src/client/model/layout.ts'
import {
  addItems,
  fileMetadata,
  filterSkills,
  itemLocation,
  itemName,
  itemText,
  sameItem,
  skillSource,
} from '../../src/client/ui/kit/resourceUi.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import type { ResourceItem, WorkflowDocument } from '../../src/shared/types.ts'

const file = (value: string): ResourceItem => ({ kind: 'file', value })

describe('资源卡高度与排版', () => {
  it('紧凑与展开高度、上限裁剪一致，整理布局时不重叠', async () => {
    expect(isCompactResource({ items: [file('a.md')] })).toBe(true)
    expect(isCompactResource({ items: [] })).toBe(true)
    expect(isCompactResource({ label: '资料', items: [file('a.md')] })).toBe(false)
    expect(resourceHeight({ items: [file('a.md')] })).toBe(RES_H)
    expect(resourceHeight({ items: [file('a'), file('b')] })).toBeGreaterThan(RES_H)

    const many = Array.from({ length: 9 }, (_, index) => file(`${index}.md`))
    const capped = resourceHeight({ items: many })
    expect(capped).toBeGreaterThan(resourceHeight({ items: many.slice(0, 4) }))
    expect(resourceHeight({ items: [...many, file('10.md')] })).toBe(capped)
    expect(
      cardSize({ id: 'r', type: 'wfResource', position: { x: 0, y: 0 }, data: { items: many } }),
    ).toEqual({ w: RES_W, h: capped })

    const doc: WorkflowDocument = {
      nodes: [
        { id: 'a', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'a' } },
        {
          id: 'big',
          type: 'wfResource',
          position: { x: 0, y: 0 },
          data: { label: '一叠', items: [file('1'), file('2'), file('3')] },
        },
        { id: 'small', type: 'wfResource', position: { x: 0, y: 0 }, data: { items: [file('s')] } },
      ],
      edges: [
        { id: 'a->big', source: 'a', target: 'big', sourceHandle: null, targetHandle: null },
        { id: 'a->small', source: 'a', target: 'small', sourceHandle: null, targetHandle: null },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const placed = await tidy(doc, analyzeGraph(doc))
    expect(placed.big?.x).toBe(placed.small?.x)
    expect((placed.small?.y ?? 0) - (placed.big?.y ?? 0)).toBeGreaterThanOrEqual(
      resourceHeight(doc.nodes[1]?.data as never),
    )
  })
})

describe('资源项格式与查重', () => {
  it('卡片与清单行的简称和位置格式化正确', () => {
    expect(itemText(file('D:/x/docs/spec.md'))).toBe('spec.md')
    expect(itemText({ kind: 'folder', value: 'src/lib/' })).toBe('lib')
    expect(itemText({ kind: 'url', value: 'https://example.com/a/' })).toBe('example.com/a')
    expect(itemText({ kind: 'text', value: '## 规矩\n- 先读' })).toBe('规矩')
    expect(itemText({ kind: 'text', value: '- 先读再改' })).toBe('先读再改')

    expect(itemName({ kind: 'url', value: 'https://example.com/api/v1' })).toBe('example.com')
    expect(itemName({ kind: 'url', value: '' })).toBe('')
    expect(itemLocation(file('docs/a.md'), 'out', false)).toEqual({ text: 'docs/a.md', mono: true })
    expect(itemLocation(file('a.md'), 'out', true)).toEqual({ text: 'out/a.md', mono: true })
    expect(itemLocation(file('D:/p/a.md'), 'out', true)).toEqual({
      text: 'D:/p/a.md',
      mono: true,
    })
    expect(itemLocation({ kind: 'url', value: ' https://a.io/x ' }, undefined, false)).toEqual({
      text: 'https://a.io/x',
      mono: false,
    })
    expect(itemLocation({ kind: 'skill', value: 'pdf' }, undefined, false).text).toBe('')
    expect(itemLocation({ kind: 'text', value: 'x' }, undefined, false).text).toBe('')
  })

  it('同种类规范化判重、路径查重加序号、批量添加按上限截断', () => {
    expect(sameItem(file('./a.md'), file('A.md'))).toBe(true)
    expect(sameItem(file('a.md'), { kind: 'folder', value: 'a.md' })).toBe(false)
    const doc: WorkflowDocument = {
      nodes: [
        {
          id: 'r',
          type: 'wfResource',
          position: { x: 0, y: 0 },
          data: { items: [file('scan.md'), { kind: 'url', value: 'x.md' }] },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    expect(freeFilePath(doc, 'scan.md')).toBe('scan-2.md')
    expect(freeFilePath(doc, 'x.md')).toBe('x.md')

    const items = [file('a.md')]
    expect(addItems(items, [file('./a.md'), file('b.md')], 50)).toEqual([
      file('a.md'),
      file('b.md'),
    ])
    expect(addItems(items, [file(''), file('')], 50)).toHaveLength(3)
    expect(addItems(items, [file('b.md'), file('c.md')], 2)).toEqual([file('a.md'), file('b.md')])
  })

  it('Skill 头信息过滤内部字段、来源映射与搜索过滤', () => {
    expect(fileMetadata(undefined)).toEqual([])
    expect(
      fileMetadata({
        author: 'me',
        dshSkillsManager: { root: 'agents' },
        DSH_internal: 1,
        version: 2,
      }),
    ).toEqual([
      ['author', 'me'],
      ['version', 2],
    ])

    const t = (key: LocaleKey): string => zh[key]
    expect(skillSource('user-agents', t).short).not.toBe('user-agents')
    expect(skillSource('remote-hub', t)).toEqual({ short: 'remote-hub', full: 'remote-hub' })
    expect(skillSource('toString', t)).toEqual({ short: 'toString', full: 'toString' })

    const skills = [
      { name: 'pdf', description: 'Read PDF files', source: 'user-agents' },
      { name: 'brainstorming', description: '发散想法', source: 'user-agents' },
    ]
    expect(filterSkills(skills, '  ')).toBe(skills)
    expect(filterSkills(skills, 'PDF').map((entry) => entry.name)).toEqual(['pdf'])
    expect(filterSkills(skills, '想法').map((entry) => entry.name)).toEqual(['brainstorming'])
  })
})
