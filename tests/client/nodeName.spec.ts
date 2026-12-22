import { describe, expect, it } from 'vitest'
import { duplicateEdit } from '../../src/client/app/addStep.ts'
import { copyTitle } from '../../src/client/model/nodeName.ts'
import { nodeTitle } from '../../src/shared/nodeTitle.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

const doc = {
  nodes: [
    { id: 'a', type: 'wfNode', position: { x: 10, y: 20 }, data: { label: '写周报', prompt: 'x' } },
    { id: 'b', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: 'y' } },
    {
      id: 'r',
      type: 'wfResource',
      position: { x: 0, y: 0 },
      data: { label: '周报', items: [{ kind: 'file', value: 'out/weekly.md' }] },
    },
    { id: 'i', type: 'wfInput', position: { x: 0, y: 0 }, data: { question: '写给谁？' } },
  ],
  edges: [],
} as unknown as WorkflowDocument

describe('节点标题与复制命名', () => {
  it('nodeTitle 按标题/id/问题取值并截断过长文本；copyTitle 追加副本序号不叠缀', () => {
    expect(nodeTitle(doc.nodes[0] as never)).toBe('写周报')
    expect(nodeTitle(doc.nodes[1] as never)).toBe('b')
    expect(nodeTitle(doc.nodes[2] as never)).toBe('周报')
    expect(nodeTitle(doc.nodes[3] as never)).toBe('写给谁？')
    expect(nodeTitle({ ...doc.nodes[0], data: { label: 'x'.repeat(60) } } as never)).toHaveLength(
      28,
    )

    expect(copyTitle('写周报', '副本', new Set(['写周报']))).toBe('写周报 副本')
    expect(copyTitle('写周报 副本', '副本', new Set(['写周报', '写周报 副本']))).toBe(
      '写周报 副本 2',
    )
    expect(copyTitle('a.b', 'copy', new Set())).toBe('a.b copy')
  })

  it('duplicateEdit 给有标题步骤与资源追加副本名，保留无标题步骤和输入节点，不存在返回 null', () => {
    expect(duplicateEdit(doc, 'a', '副本')).toMatchObject({
      type: 'addNode',
      data: { label: '写周报 副本' },
    })
    expect(duplicateEdit(doc, 'a')).toMatchObject({ data: { label: '写周报' } })
    expect(duplicateEdit(doc, 'b', '副本')).toMatchObject({ data: { prompt: 'y' } })
    expect(duplicateEdit(doc, 'r', '副本')).toMatchObject({
      type: 'addResource',
      data: { label: '周报 副本' },
    })
    expect(duplicateEdit(doc, 'i', '副本')).toMatchObject({
      type: 'addInput',
      data: { question: '写给谁？' },
    })
    expect(duplicateEdit(doc, 'zzz', '副本')).toBeNull()
  })
})
