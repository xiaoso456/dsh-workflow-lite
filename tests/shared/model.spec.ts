import { describe, expect, it } from 'vitest'
import {
  canonicalResource,
  cloneDocument,
  displayName,
  findNode,
  idKey,
  incomingEdges,
  isResource,
  isStep,
  makeEdgeId,
  normalizeCoord,
  normalizeDocument,
  outgoingEdges,
  outputSpecs,
  readDocument,
  readNodeData,
  readResourceData,
  readView,
  sameNodeData,
  writeDocument,
} from '../../src/shared/model.ts'
import { mergePatch } from '../../src/shared/patch.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'

function doc(partial: Partial<WorkflowDocument> = {}): WorkflowDocument {
  return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, ...partial }
}

describe('基础助手与查询', () => {
  it('normalizeCoord / idKey / makeEdgeId / displayName', () => {
    expect(normalizeCoord(320.123456)).toBe(320.12)
    expect(normalizeCoord(320.125)).toBe(320.13)
    expect(normalizeCoord(-0.004)).toBe(-0)
    expect(idKey('Scan')).toBe(idKey('scan'))
    expect(makeEdgeId('scan', 'auth-review')).toBe('scan->auth-review')
    expect(makeEdgeId('auth-review', 'report', 'pass')).toBe('auth-review->report#pass')
    expect(makeEdgeId('a', 'b', '')).toBe(makeEdgeId('a', 'b'))
    expect(displayName('auth-review', '认证审查')).toBe('认证审查（auth-review）')
    expect(displayName('auth-review')).toBe('auth-review')
    expect(displayName('auth-review', '')).toBe('auth-review')
  })

  it('findNode / incomingEdges / outgoingEdges 大小写不敏感，cloneDocument 深拷贝不污染原件', () => {
    const d = doc({
      nodes: [
        { id: 'Scan', type: 'wfNode', position: { x: 1, y: 1 }, data: { prompt: 'P' } },
        { id: 'fix', type: 'wfNode', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'fix',
          target: 'Scan',
          sourceHandle: null,
          targetHandle: null,
          data: { when: 'pass' },
        },
        { id: 'e2', source: 'Scan', target: 'fix', sourceHandle: null, targetHandle: null },
      ],
    })
    expect(findNode(d, 'scan')?.id).toBe('Scan')
    expect(incomingEdges(d, 'scan').map((e) => e.id)).toEqual(['e1'])
    expect(outgoingEdges(d, 'SCAN').map((e) => e.id)).toEqual(['e2'])

    const copy = cloneDocument(d)
    const copiedNode = copy.nodes[0]
    if (copiedNode !== undefined && isStep(copiedNode)) {
      copiedNode.position.x = 99
      copiedNode.data.prompt = 'CHANGED'
    }
    if (copy.edges[0]?.data !== undefined) copy.edges[0].data.when = 'fail'
    expect(d.nodes[0]?.position.x).toBe(1)
    expect(isStep(d.nodes[0]!) ? d.nodes[0]!.data.prompt : null).toBe('P')
    expect(d.edges[0]?.data?.when).toBe('pass')
  })
})

describe('normalizeDocument & readDocument', () => {
  it('结构或 JSON 错误返回保存级问题与 null 文档', () => {
    expect(readDocument('{ not json').problems[0]).toMatchObject({
      level: 'save',
      code: 'json_parse_failed',
    })
    expect(normalizeDocument([1, 2, 3])).toMatchObject({
      document: null,
      problems: [expect.objectContaining({ level: 'save', code: 'schema_invalid' })],
    })
    expect(normalizeDocument({ edges: [], viewport: {} }).problems[0]?.code).toBe('schema_invalid')
    expect(normalizeDocument({ nodes: [], viewport: {} })).toMatchObject({
      document: null,
      problems: [expect.objectContaining({ code: 'schema_invalid' })],
    })

    const badNode = normalizeDocument({ nodes: [{ type: 'wfNode' }], edges: [], viewport: {} })
    expect(badNode.document?.nodes).toEqual([])
    expect(badNode.problems[0]).toMatchObject({ level: 'save', code: 'node_id_missing' })

    const badEdge = normalizeDocument({
      nodes: [],
      edges: [{ id: 'e1', source: 'a' }],
      viewport: {},
    })
    expect(badEdge.document?.edges).toEqual([])
    expect(badEdge.problems[0]).toMatchObject({ level: 'save', code: 'edge_field_missing' })
  })

  it('缺省与非法字段回落：未知类型警告归一、缺 position 补零提示、非法 viewport 回落、空边 data 省略', () => {
    const out = normalizeDocument({
      nodes: [
        { id: 'a', type: 'mystery', position: { x: 1, y: 2 }, data: { prompt: 'x' } },
        { id: 'b', type: 'wfNode', data: {} },
      ],
      edges: [{ id: 'e', source: 'a', target: 'b', data: {} }],
      viewport: { x: 0, y: 0, zoom: 0 },
    })
    expect(out.document?.nodes[0]?.type).toBe('wfNode')
    expect(out.document?.nodes[1]?.position).toEqual({ x: 0, y: 0 })
    expect(out.document?.edges[0]?.data).toBeUndefined()
    expect(out.document?.viewport).toEqual({ x: 0, y: 0, zoom: 1 })
    expect(out.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ level: 'warning', code: 'unknown_node_type', node: 'a' }),
        expect.objectContaining({ level: 'hint', code: 'position_filled' }),
        expect.objectContaining({ level: 'hint' }),
      ]),
    )
    expect(out.problems.some((p) => p.level === 'save')).toBe(false)
  })

  it('资源节点读入与白名单：认不出的项丢掉，旧 wfFile 当未知类型', () => {
    const out = normalizeDocument({
      nodes: [
        {
          id: 'r',
          type: 'wfResource',
          position: { x: 1, y: 2 },
          data: {
            label: '资料',
            items: [
              { kind: 'folder', value: 'src' },
              { kind: 'x', value: 'y' },
            ],
          },
        },
        { id: 'g', type: 'wfResource', position: { x: 1, y: 2 }, data: {} },
        { id: 'old', type: 'wfFile', position: { x: 1, y: 2 }, data: { path: 'a.md' } },
      ],
      edges: [],
      viewport: {},
    })
    expect(out.document?.nodes.filter(isResource).map((n) => n.data)).toEqual([
      { label: '资料', items: [{ kind: 'folder', value: 'src' }] },
      { items: [] },
    ])
    expect(out.problems.some((p) => p.code === 'unknown_node_type')).toBe(true)
  })
})

describe('writeDocument（canonical writer）', () => {
  it('固定格式、键序、null 句柄、白名单剔除运行时字段，并保持数组顺序与幂等性', () => {
    const dirty = {
      nodes: [
        {
          id: 'z',
          type: 'wfNode',
          position: { x: 1.23456, y: 2 },
          measured: { width: 100, height: 40 },
          selected: true,
          dragging: false,
          data: { label: '甲', prompt: 'P', role: 'reviewer' },
        },
        { id: 'a', type: 'wfNode', position: { x: 3, y: 4 }, data: {} },
      ],
      edges: [
        { id: 'z->a', source: 'z', target: 'a', sourceHandle: null, targetHandle: null, data: {} },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      revision: 7,
    }
    const normalized = normalizeDocument(dirty).document ?? doc()
    const text = writeDocument(normalized)
    expect(text).toBe(writeDocument(normalized))
    expect(text.endsWith('\n')).toBe(true)
    expect(text.endsWith('\n\n')).toBe(false)
    expect(text).not.toContain('\r')
    expect(text).toContain('\n  "nodes"')
    expect(text).toContain('"sourceHandle": null')
    expect(text).toContain('"targetHandle": null')
    expect(JSON.parse(text).edges[0].data).toBeUndefined()
    for (const stripped of ['measured', 'selected', 'dragging', 'revision', 'reviewer']) {
      expect(text).not.toContain(stripped)
    }
    expect(text).toContain('"x": 1.23')
    expect(text.indexOf('"nodes"')).toBeLessThan(text.indexOf('"edges"'))
    expect(text.indexOf('"edges"')).toBeLessThan(text.indexOf('"viewport"'))
    expect(text.indexOf('"z"')).toBeLessThan(text.indexOf('"a"'))
    const nodeBlock = text.slice(text.indexOf('"id"'))
    expect(nodeBlock.indexOf('"id"')).toBeLessThan(nodeBlock.indexOf('"type"'))
    expect(nodeBlock.indexOf('"type"')).toBeLessThan(nodeBlock.indexOf('"position"'))
    expect(nodeBlock.indexOf('"position"')).toBeLessThan(nodeBlock.indexOf('"data"'))
  })

  it('round-trip 无损：写 → 读 → 写逐字节相同', () => {
    const d = doc({
      nodes: [
        {
          id: 'auth-review',
          type: 'wfNode',
          position: { x: 320, y: 180 },
          data: { label: '认证审查', prompt: '你是审查者。' },
        },
        { id: 'fix-auth', type: 'wfNode', position: { x: 320, y: 320 }, data: { prompt: '修' } },
        {
          id: 'file-findings',
          type: 'wfResource',
          position: { x: 400, y: 260 },
          data: {
            label: '问题清单',
            items: [{ kind: 'file', value: 'auth-findings.md', note: '问题清单' }],
          },
        },
      ],
      edges: [
        {
          id: 'auth-review->fix-auth#fail',
          source: 'auth-review',
          target: 'fix-auth',
          sourceHandle: null,
          targetHandle: null,
          data: { when: 'fail', handoff: { note: '逐条修' } },
        },
        {
          id: 'auth-review->file-findings',
          source: 'auth-review',
          target: 'file-findings',
          sourceHandle: null,
          targetHandle: null,
        },
        {
          id: 'fix-auth->file-findings',
          source: 'fix-auth',
          target: 'file-findings',
          sourceHandle: null,
          targetHandle: null,
          data: { update: true },
        },
      ],
      viewport: { x: 12, y: -8, zoom: 1 },
    })
    const once = writeDocument(d)
    const back = readDocument(once)
    expect(back.problems.filter((p) => p.level === 'save')).toEqual([])
    expect(writeDocument(back.document ?? doc())).toBe(once)
  })
})

describe('节点产出、图标颜色与资源视图', () => {
  it('readNodeData / outputSpecs / sameNodeData / icon & color 白名单', () => {
    expect(readNodeData({ output: [{ path: 'a.md' }] }).output).toBe('a.md')
    expect(readNodeData({ output: [{ path: 'a.md', rule: '  ' }] }).output).toBe('a.md')
    expect(
      readNodeData({ output: [{ path: 'a.md', rule: 'r' }, { path: 'b.md' }] }).output,
    ).toEqual([{ path: 'a.md', rule: 'r' }, { path: 'b.md' }])
    expect(readNodeData({ output: [] }).output).toBeUndefined()
    expect(readNodeData({ output: [{ nope: 1 }, { path: 'b.md' }] }).output).toBe('b.md')
    expect(readNodeData({ output: 'x.md', description: '做什么' }).description).toBe('做什么')
    expect(readNodeData({ prompt: 'p', icon: 'bug', color: 'teal' })).toEqual({
      prompt: 'p',
      icon: 'bug',
      color: 'teal',
    })
    expect(readNodeData({ prompt: 'p', icon: 'nope', color: '#fff' })).toEqual({ prompt: 'p' })

    const text = writeDocument({
      nodes: [
        {
          id: 'a',
          type: 'wfNode',
          position: { x: 0, y: 0 },
          data: { output: [{ path: 'a.md' }], prompt: 'p', description: 'd', label: 'L' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    })
    const data = JSON.parse(text).nodes[0].data
    expect(Object.keys(data)).toEqual(['label', 'description', 'prompt', 'output'])
    expect(data.output).toBe('a.md')

    expect(outputSpecs(false)).toEqual([])
    expect(outputSpecs('a.md')).toEqual([{ path: 'a.md' }])
    expect(sameNodeData({ output: 'a.md' }, { output: [{ path: 'a.md' }] })).toBe(true)
    expect(sameNodeData({ output: [{ path: 'a.md', rule: 'x' }] }, { output: 'a.md' })).toBe(false)
  })

  it('readView 与 canonicalResource：夹限、白名单字段、lines/table/gallery 归一与键序往返', () => {
    expect(readView({ width: 300 })).toBeUndefined()
    expect(readView('x')).toBeUndefined()
    expect(readView({ width: 99999, height: 3.6, zoom: 1, fit: 'contain', item: -1 })).toEqual({
      width: 1600,
      height: 100,
      zoom: 25,
      fit: 'contain',
    })
    expect(
      readView({ width: 480, height: 300, fit: 'nope', look: 'neon', hideTitle: 'yes' }),
    ).toEqual({
      width: 480,
      height: 300,
    })
    for (const look of ['card', 'clear', 'bare', 'glass']) {
      expect(readView({ width: 480, height: 300, look })).toEqual({ width: 480, height: 300, look })
    }
    expect(readView({ width: 480, height: 300, hideTitle: true })).toEqual({
      width: 480,
      height: 300,
      hideTitle: true,
    })

    const nested = readView({
      width: 320,
      height: 200,
      lines: {
        from: 'end',
        filter: { pattern: 'ERROR', regex: true, context: 99, junk: 1 },
        levels: false,
      },
      table: { hide: [' a ', 'a', 3, ''], bars: true, sort: { column: 'p99', desc: true } },
      gallery: {
        show: 'files',
        layout: 'wall',
        grid: { columns: 20, rows: 0 },
        order: 'size',
        match: ' *.json ',
        list: 'grid',
        time: true,
        hero: false,
      },
    })
    expect(nested).toEqual({
      width: 320,
      height: 200,
      lines: { from: 'end', filter: { pattern: 'ERROR', regex: true, context: 10 }, levels: false },
      table: { hide: ['a'], bars: true, sort: { column: 'p99', desc: true } },
      gallery: {
        show: 'files',
        grid: { columns: 8, rows: 1 },
        order: 'size',
        match: '*.json',
        list: 'grid',
        time: true,
        hero: false,
      },
    })
    expect(
      readView({
        width: 320,
        height: 200,
        lines: { filter: { pattern: '' } },
        gallery: { show: 'x', match: ' ', list: 'rows' },
      }),
    ).toEqual({ width: 320, height: 200 })

    const canonical = canonicalResource(
      readResourceData({
        view: { fit: 'actual', height: 240, width: 360, item: 0 },
        items: [{ kind: 'file', value: 'shot.png' }],
        label: '截图',
      }),
    )
    expect(Object.keys(canonical)).toEqual(['label', 'items', 'view'])
    expect(Object.keys(canonical.view ?? {})).toEqual(['item', 'width', 'height', 'fit'])
    expect(canonicalResource(readResourceData(canonical))).toEqual(canonical)
  })

  it('资源终态 final：只认 true、写盘带在末尾、往返不丢（派生图的完成态产物）', () => {
    expect(readResourceData({ items: [], final: true }).final).toBe(true)
    expect(readResourceData({ items: [], final: false }).final).toBeUndefined()
    expect(readResourceData({ items: [], final: 'yes' }).final).toBeUndefined()
    const canonical = canonicalResource(
      readResourceData({ items: [{ kind: 'file', value: 'review.md' }], final: true }),
    )
    expect(Object.keys(canonical)).toEqual(['items', 'final'])
    expect(canonicalResource(readResourceData(canonical))).toEqual(canonical)
  })
})

describe('工作流设置', () => {
  it('全缺省不写 settings 键，非法设置回落缺省，非缺省按固定键序写出', () => {
    expect(writeDocument(doc())).not.toContain('settings')
    expect(writeDocument(doc({ settings: { mode: 'auto' as never } }))).not.toContain('settings')

    const parsed = normalizeDocument({
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      settings: { outputRoot: ' out//run/ ', mode: 'team', extra: 1 },
    })
    expect(parsed.document?.settings).toEqual({ outputRoot: 'out/run', mode: 'team' })
    const text = writeDocument(parsed.document ?? doc())
    expect(text.indexOf('"viewport"')).toBeLessThan(text.indexOf('"settings"'))
    expect(
      normalizeDocument({
        nodes: [],
        edges: [],
        settings: { mode: 'warp', reuse: 'later', setGoal: 'no' },
      }).document?.settings,
    ).toBeUndefined()
    expect(
      normalizeDocument({ nodes: [], edges: [], settings: { reuse: 'auto', setGoal: true } })
        .document?.settings,
    ).toBeUndefined()

    const ordered = writeDocument(
      doc({ settings: { runState: true, setGoal: false, reuse: 'reuse', mode: 'team' } }),
    )
    const keys = ['"mode"', '"reuse"', '"setGoal"', '"runState"'].map((k) => ordered.indexOf(k))
    expect(keys.every((at, i) => at > 0 && (i === 0 || at > (keys[i - 1] ?? 0)))).toBe(true)
  })

  it('往返稳定，cloneDocument 不共用设置对象', () => {
    const original = doc({
      settings: { outputRoot: 'D:/out', mode: 'subagent', reuse: 'fresh', setGoal: false },
    })
    const again = readDocument(writeDocument(original)).document
    expect(again?.settings).toEqual(original.settings)
    const copy = cloneDocument(original)
    expect(copy.settings).toEqual(original.settings)
    expect(copy.settings).not.toBe(original.settings)
  })
})

describe('统一合并规则（mergePatch）', () => {
  it('按字段合并、数组/单值整个换、null 清除且不改入参', () => {
    const current = { a: 1, b: { c: 2, d: 3 } }
    expect(mergePatch(current, undefined)).toBe(current)
    expect(mergePatch(current, { b: { d: 4 } })).toEqual({ a: 1, b: { c: 2, d: 4 } })
    expect(current).toEqual({ a: 1, b: { c: 2, d: 3 } })
    expect(mergePatch({ list: [1, 2], n: 1 }, { list: [3], n: 2 })).toEqual({ list: [3], n: 2 })
    expect(mergePatch({ a: 1, b: { c: 2 } }, { b: null })).toEqual({ a: 1 })
    expect(mergePatch({ a: 1 }, null)).toBeUndefined()
  })

  it('带 kind 换了 kind 从空的起，叠到非对象上清理 null', () => {
    const listen = { kind: 'listen', command: 'node tail.mjs' }
    expect(mergePatch(listen, { kind: 'http' })).toEqual({ kind: 'http' })
    expect(mergePatch(listen, { kind: 'listen', command: 'x' })).toEqual({
      kind: 'listen',
      command: 'x',
    })
    expect(mergePatch({ kind: 'daily', time: '08:00', weekdays: [1] }, { time: '09:00' })).toEqual({
      kind: 'daily',
      time: '09:00',
      weekdays: [1],
    })
    expect(mergePatch(undefined, { a: 1, b: null })).toEqual({ a: 1 })
    expect(mergePatch('old', { a: 1 })).toEqual({ a: 1 })
  })
})
