import { describe, expect, it } from 'vitest'
import {
  type Action,
  canApplyEdit,
  canEdit,
  canLayout,
  type EditorState,
  initialState,
  isDirty,
  reduce,
} from '../../src/client/model/editor.ts'
import { isResource, isStep } from '../../src/shared/model.ts'
import type {
  NodeData,
  ResourceNode,
  StepNode,
  WorkflowDocument,
  WorkflowNode,
} from '../../src/shared/types.ts'

const node = (id: string, data: NodeData = { prompt: `do ${id}` }, x = 100, y = 100): StepNode => ({
  id,
  type: 'wfNode',
  position: { x, y },
  data,
})

const file = (id: string, path: string, x = 300, y = 300): ResourceNode => ({
  id,
  type: 'wfResource',
  position: { x, y },
  data: { items: [{ kind: 'file', value: path }] },
})

const stepData = (item: WorkflowNode | undefined): NodeData | undefined =>
  item !== undefined && isStep(item) ? item.data : undefined

const edge = (source: string, target: string, when?: string) => ({
  id: when === undefined ? `${source}->${target}` : `${source}->${target}#${when}`,
  source,
  target,
  sourceHandle: null,
  targetHandle: null,
  ...(when === undefined ? {} : { data: { when } }),
})

const doc = (partial: Partial<WorkflowDocument> = {}): WorkflowDocument => ({
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  ...partial,
})

const loaded = (document: WorkflowDocument): EditorState =>
  reduce(initialState, { type: 'loaded', name: 'g', doc: document, baseHash: 'h0', problems: [] })

const run = (state: EditorState, ...actions: Action[]): EditorState => actions.reduce(reduce, state)

describe('载入与只读保护', () => {
  it('loaded 进干净就绪态，broken 只读拒绝对话一切编辑', () => {
    const ready = loaded(doc({ nodes: [node('a')] }))
    expect(ready.phase).toBe('ready')
    expect(isDirty(ready)).toBe(false)
    expect(ready.past).toEqual([])
    expect(ready.loadSeq).toBe(1)

    const broken = reduce(initialState, {
      type: 'broken',
      name: 'g',
      message: 'bad',
      raw: '{',
      problems: [],
    })
    const after = reduce(broken, { type: 'addNode', id: 'a', data: {}, position: { x: 1, y: 1 } })
    expect(after).toBe(broken)
    expect(isDirty(after)).toBe(false)
  })
})

describe('节点增删改与撤销重做', () => {
  it('addNode：大小写不敏感撞名加序号、接管选中、from 连线与模板产出展开', () => {
    const renamed = run(loaded(doc({ nodes: [node('Scan')] })), {
      type: 'addNode',
      id: 'scan',
      data: { prompt: 'x' },
      position: { x: 10.123, y: 20.456 },
    })
    expect(renamed.doc?.nodes.map((n) => n.id)).toEqual(['Scan', 'scan-2'])
    expect(renamed.doc?.nodes[1]?.position).toEqual({ x: 10.12, y: 20.46 })
    expect(renamed.selection).toEqual({ kind: 'node', id: 'scan-2' })
    expect(isDirty(renamed)).toBe(true)

    const linked = run(loaded(doc({ nodes: [node('a')] })), {
      type: 'addNode',
      id: 'b',
      data: {},
      position: { x: 400, y: 100 },
      from: 'a',
    })
    expect(linked.doc?.edges.map((e) => e.id)).toEqual(['a->b'])

    const withOutput = reduce(loaded(doc({ nodes: [file('file-r', 'review.md')] })), {
      type: 'addNode',
      id: 'review',
      data: { prompt: 'p', output: [{ path: 'review.md', rule: 'r' }, { path: 'notes.md' }] },
      position: { x: 100, y: 100 },
    })
    const addedRes = withOutput.doc?.nodes.filter(isResource).slice(1) ?? []
    expect(addedRes.map((i) => i.data)).toEqual([
      { items: [{ kind: 'file', value: 'review-2.md', note: 'r' }] },
      { items: [{ kind: 'file', value: 'notes.md' }] },
    ])
    expect(addedRes.every((i) => i.position.x > 100 && i.position.y > 100)).toBe(true)
    expect(stepData(withOutput.doc?.nodes.find((i) => i.id === 'review'))?.output).toBeUndefined()
    expect(withOutput.past).toHaveLength(1)
  })

  it('addGraph：重名重映射边端点并合并 settings 为单条撤销步', () => {
    const start = loaded(doc({ nodes: [node('plan')], settings: { mode: 'serial' } }))
    const state = run(start, {
      type: 'addGraph',
      settings: { runState: true },
      nodes: [node('scan'), node('plan')],
      edges: [{ source: 'scan', target: 'plan', when: 'pass' }],
    })
    expect(state.doc?.nodes.map((n) => n.id)).toEqual(['plan', 'scan', 'plan-2'])
    expect(state.doc?.edges.map((e) => e.id)).toEqual(['scan->plan-2#pass'])
    expect(state.doc?.settings).toEqual({ mode: 'serial', runState: true })
    expect(state.past).toHaveLength(1)
    expect(run(state, { type: 'undo' }).doc?.settings).toEqual({ mode: 'serial' })
  })

  it('removeNode：级联删边与清除失效选中，同时清理步骤记忆但保留全局记忆', () => {
    const start = loaded(
      doc({ nodes: [node('a'), node('b'), node('c')], edges: [edge('a', 'b'), edge('b', 'c')] }),
    )
    const removed = run(
      start,
      { type: 'select', selection: { kind: 'edge', id: 'a->b' } },
      { type: 'removeNode', id: 'B' },
    )
    expect(removed.doc?.nodes.map((n) => n.id)).toEqual(['a', 'c'])
    expect(removed.doc?.edges).toEqual([])
    expect(removed.selection).toBeNull()

    const withMem = run(
      loaded(doc({ nodes: [node('a'), node('b')] })),
      { type: 'setStepMemory', step: 'a', on: true, memory: { memory: 'g-a', type: 'step' } },
      { type: 'addGlobalMemory', memory: { memory: 'g', type: 'workflow' } },
      { type: 'removeNode', id: 'a' },
    )
    expect(withMem.doc?.nodes.map((n) => n.id)).toEqual(['b', 'mem-global'])
  })

  it('patchNode / merge / seal / historySeq / undo / redo / dropFuture / 静默 moveNodes', () => {
    const start = loaded(doc({ nodes: [node('a', { prompt: '', output: 'o.md', icon: 'bug' })] }))
    const typed = run(
      start,
      { type: 'patchNode', id: 'a', patch: { prompt: 'h' }, merge: 'a:prompt' },
      { type: 'patchNode', id: 'a', patch: { prompt: 'he' }, merge: 'a:prompt' },
      {
        type: 'patchNode',
        id: 'a',
        patch: { prompt: 'hey', output: undefined, icon: undefined },
        merge: 'a:prompt',
      },
    )
    expect(typed.past).toHaveLength(1)
    expect(stepData(typed.doc?.nodes[0])).toEqual({ prompt: 'hey' })
    expect(typed.historySeq - start.historySeq).toBe(1)

    const sealed = run(
      typed,
      { type: 'seal' },
      { type: 'patchNode', id: 'a', patch: { prompt: 'hey!' }, merge: 'a:prompt' },
    )
    expect(sealed.past).toHaveLength(2)
    expect(sealed.historySeq - start.historySeq).toBe(2)
    const undone = run(sealed, { type: 'undo' }, { type: 'undo' })
    expect(stepData(undone.doc?.nodes[0])?.prompt).toBe('')
    expect(undone.rev).toBe(sealed.rev + 2)
    expect(run(undone, { type: 'redo' }, { type: 'redo' }).historySeq).toBe(sealed.historySeq)

    const dropped = reduce(undone, { type: 'dropFuture' })
    expect(dropped.future).toEqual([])
    expect(dropped.doc).toBe(undone.doc)
    expect(
      reduce(undone, { type: 'loaded', name: 'x', doc: doc(), baseHash: 'h', problems: [] })
        .historySeq,
    ).toBe(undone.historySeq)

    const silentMoved = run(loaded(doc({ nodes: [node('a', {}, 0, 0)] })), {
      type: 'moveNodes',
      positions: { a: { x: 80, y: 80 } },
      silent: true,
    })
    expect(isDirty(silentMoved)).toBe(true)
    expect(silentMoved.past).toEqual([])
  })

  it('saveStarted/saveDone 并发编辑保留脏标记，external refreshed 重置基线与历史', () => {
    const edited = reduce(loaded(doc({ nodes: [node('a')] })), {
      type: 'patchNode',
      id: 'a',
      patch: { label: 'A' },
    })
    const saving = reduce(edited, { type: 'saveStarted', rev: edited.rev })
    const more = reduce(saving, { type: 'patchNode', id: 'a', patch: { label: 'AA' } })
    const done = reduce(more, { type: 'saveDone', baseHash: 'h1' })
    expect(done.baseHash).toBe('h1')
    expect(isDirty(done)).toBe(true)
    expect(isDirty(reduce(saving, { type: 'saveDone', baseHash: 'h1' }))).toBe(false)

    const synced = reduce(edited, {
      type: 'refreshed',
      problems: [],
      doc: doc({ nodes: [node('z')] }),
      baseHash: 'h9',
      external: true,
    })
    expect(synced.doc?.nodes.map((n) => n.id)).toEqual(['z'])
    expect(synced.baseHash).toBe('h9')
    expect(synced.past).toEqual([])
  })
})

describe('连线、设置、交接、资源、提问与记忆', () => {
  it('connect & setWhen：去重、选中新边、改条件搬运标注并拒绝对撞 id，限制非流程边', () => {
    const start = loaded(
      doc({
        nodes: [node('a'), node('b'), file('f', 'f.md'), file('g', 'g.md')],
        edges: [
          { ...edge('a', 'b'), data: { label: '备注', handoff: { note: 'n' } } },
          edge('a', 'f'),
        ],
      }),
    )
    expect(reduce(start, { type: 'connect', source: 'a', target: 'b' })).toBe(start)

    const added = reduce(start, { type: 'connect', source: 'a', target: 'b', when: 'fail' })
    expect(added.selection).toEqual({ kind: 'edge', id: 'a->b#fail' })
    expect(reduce(added, { type: 'setWhen', id: 'a->b', when: 'fail' })).toBe(added)

    const renamed = run(
      start,
      { type: 'select', selection: { kind: 'edge', id: 'a->b' } },
      { type: 'setWhen', id: 'a->b', when: 'pass' },
    )
    expect(renamed.doc?.edges[0]).toMatchObject({
      id: 'a->b#pass',
      data: { when: 'pass', label: '备注', handoff: { note: 'n' } },
    })
    expect(renamed.selection).toEqual({ kind: 'edge', id: 'a->b#pass' })
    expect(
      reduce(renamed, { type: 'setWhen', id: 'a->b#pass', when: undefined }).doc?.edges[0]?.id,
    ).toBe('a->b')

    const secondWriter = reduce(start, { type: 'connect', source: 'b', target: 'f', when: 'fail' })
    expect(secondWriter.doc?.edges.at(-1)).toMatchObject({ id: 'b->f', data: { update: true } })
    expect(reduce(start, { type: 'connect', source: 'f', target: 'g' })).toBe(start)
  })

  it('setSettings：规范化、全缺省清除、无变化幂等、可撤销', () => {
    const state = run(loaded(doc()), {
      type: 'setSettings',
      settings: { outputRoot: 'out//run/', mode: 'serial' },
    })
    expect(state.doc?.settings).toEqual({ outputRoot: 'out/run', mode: 'serial' })
    expect(run(state, { type: 'undo' }).doc?.settings).toBeUndefined()
    const cleared = run(state, { type: 'setSettings', settings: { outputRoot: ' ' } })
    expect(cleared.doc !== null && 'settings' in cleared.doc).toBe(false)

    const unchanged = loaded(doc({ settings: { mode: 'team' } }))
    expect(run(unchanged, { type: 'setSettings', settings: { mode: 'team' } })).toBe(unchanged)
  })

  it('setHandoff：连续输入合并、空白当缺省、false 只管先后', () => {
    const start = loaded(
      doc({ nodes: [node('review'), node('fix')], edges: [edge('review', 'fix')] }),
    )
    const typed = run(
      start,
      { type: 'setHandoff', id: 'review->fix', handoff: { note: '修' }, merge: 'm' },
      { type: 'setHandoff', id: 'review->fix', handoff: { note: '修完' }, merge: 'm' },
    )
    expect(typed.doc?.edges[0]?.data).toEqual({ handoff: { note: '修完' } })
    expect(typed.past).toHaveLength(1)
    const reset = reduce(typed, { type: 'setHandoff', id: 'review->fix', handoff: undefined })
    expect(reset.doc?.edges[0]?.data).toBeUndefined()
    expect(reduce(reset, { type: 'setHandoff', id: 'review->fix', handoff: { note: '  ' } })).toBe(
      reset,
    )
    expect(
      reduce(reset, { type: 'setHandoff', id: 'review->fix', handoff: false }).doc?.edges[0]?.data,
    ).toEqual({
      handoff: false,
    })
  })

  it('addResource / setUpdate / patchResource / removeNode 资源生命周期', () => {
    const start = loaded(doc({ nodes: [node('a'), node('b')] }))
    const created = reduce(start, {
      type: 'addResource',
      data: { items: [{ kind: 'file', value: 'x.md' }] },
      writer: 'a',
      reader: 'b',
    })
    expect(created.doc?.nodes.find(isResource)?.id).toBe('res-x')
    expect(created.doc?.edges.map((e) => e.id)).toEqual(['a->res-x', 'res-x->b'])
    expect(created.selection).toBeNull()
    expect(
      reduce(start, { type: 'addResource', data: { items: [] }, select: true }).selection,
    ).toEqual({
      kind: 'node',
      id: 'res-resource',
    })

    const upd = reduce(created, { type: 'setUpdate', id: 'a->res-x', update: true })
    expect(upd.doc?.edges[0]?.data).toEqual({ update: true })
    expect(
      reduce(upd, { type: 'setUpdate', id: 'a->res-x', update: false }).doc?.edges[0]?.data,
    ).toBeUndefined()

    const typed = run(
      created,
      { type: 'patchResource', id: 'res-x', patch: { label: '问' }, merge: 'f:label' },
      { type: 'patchResource', id: 'res-x', patch: { label: '问题 ' }, merge: 'f:label' },
    )
    expect(typed.doc?.nodes.find((n) => n.id === 'res-x')?.data).toEqual({
      items: [{ kind: 'file', value: 'x.md' }],
      label: '问题 ',
    })
    expect(typed.past).toHaveLength(2)
    expect(reduce(start, { type: 'patchResource', id: 'a', patch: { label: 'x' } })).toBe(start)

    const afterRemove = reduce(created, { type: 'removeNode', id: 'res-x' })
    expect(afterRemove.doc?.edges).toEqual([])
  })

  it('addInput / connect 限制 / patchInput 保留尾部空格并合并撤销', () => {
    const base = loaded(doc({ nodes: [node('scan', undefined, 500, 200), file('f', 'f.md')] }))
    const added = reduce(base, {
      type: 'addInput',
      id: 'ask',
      data: { question: '目标？' },
      reader: 'scan',
    })
    const askNode = added.doc?.nodes.find((n) => n.id === 'ask')
    expect(askNode?.type).toBe('wfInput')
    expect(askNode?.position.x).toBeLessThan(500)
    expect(added.doc?.edges.map((e) => e.id)).toEqual(['ask->scan'])
    expect(added.selection).toEqual({ kind: 'node', id: 'ask' })

    expect(run(added, { type: 'connect', source: 'scan', target: 'ask' }).doc?.edges).toEqual(
      added.doc?.edges,
    )
    expect(run(added, { type: 'connect', source: 'ask', target: 'f' }).doc?.edges).toEqual(
      added.doc?.edges,
    )

    const typed = run(
      added,
      { type: 'patchInput', id: 'ask', patch: { question: '目标 ' }, merge: 'q' },
      { type: 'patchInput', id: 'ask', patch: { question: '目标 是' }, merge: 'q' },
      { type: 'patchInput', id: 'ask', patch: { required: true } },
    )
    expect(typed.doc?.nodes.find((n) => n.id === 'ask')?.data).toEqual({
      question: '目标 是',
      required: true,
    })
    expect(typed.past).toHaveLength(3)
    expect(
      reduce(typed, {
        type: 'patchInput',
        id: 'ask',
        patch: { required: undefined },
      }).doc?.nodes.find((n) => n.id === 'ask')?.data,
    ).toEqual({ question: '目标 是' })
  })

  it('微停：勾上写 true，取消把这一项去掉', () => {
    const start = loaded(doc({ nodes: [node('a', { prompt: 'p' })] }))
    const on = reduce(start, { type: 'patchNode', id: 'a', patch: { pauseAfter: true } })
    expect(stepData(on.doc?.nodes[0])).toEqual({ prompt: 'p', pauseAfter: true })
    const off = reduce(on, { type: 'patchNode', id: 'a', patch: { pauseAfter: undefined } })
    expect(stepData(off.doc?.nodes[0])).toEqual({ prompt: 'p' })
  })

  it('记忆：步骤记忆开关、连向记忆卡默认更新、资源↔记忆互换', () => {
    const on = { memory: { memory: 'g-a', type: 'step' } } as const
    const opened = run(loaded(doc({ nodes: [node('a')] })), {
      type: 'setStepMemory',
      step: 'a',
      on: true,
      ...on,
    })
    expect(opened.doc?.nodes.map((n) => n.id)).toEqual(['a', 'mem-a'])
    expect(opened.doc?.edges).toEqual([{ ...edge('a', 'mem-a'), data: { update: true } }])
    const off = run(opened, { type: 'setStepMemory', step: 'a', on: false })
    expect(off.doc?.nodes.map((n) => n.id)).toEqual(['a'])
    expect(run(off, { type: 'undo' }).doc?.nodes.map((n) => n.id)).toEqual(['a', 'mem-a'])

    const globalConnected = run(
      loaded(doc({ nodes: [node('a'), node('b')] })),
      { type: 'addGlobalMemory', memory: { memory: 'g', type: 'workflow' } },
      { type: 'connect', source: 'b', target: 'mem-global' },
    )
    expect(globalConnected.doc?.edges.find((e) => e.source === 'b')?.data).toEqual({ update: true })

    const resState = run(loaded(doc({ nodes: [node('a')] })), {
      type: 'addResource',
      data: { items: [] },
      writer: 'a',
    })
    const resId = resState.doc!.nodes[1]!.id
    const asMem = run(resState, { type: 'setPreset', id: resId, preset: 'memory', ...on })
    expect(asMem.doc?.nodes[1]?.data).toEqual({
      items: [{ kind: 'folder', value: '{memory}/g-a' }],
      preset: { kind: 'memory', memory: 'g-a', type: 'step' },
    })
    expect(asMem.doc?.edges[0]?.data).toEqual({ update: true })
    const backPlain = run(asMem, { type: 'setPreset', id: resId, preset: null })
    expect(backPlain.doc?.nodes[1]?.data).toEqual({
      items: [{ kind: 'folder', value: '{memory}/g-a' }],
    })
  })
})

describe('派生图只读（R1-7）', () => {
  const doc: WorkflowDocument = {
    nodes: [node('a')],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }

  it('loaded 带 readOnly：画布进只读态，内容编辑禁用、布局可改', () => {
    const state = reduce(initialState, {
      type: 'loaded',
      name: '跟随图',
      doc,
      baseHash: '',
      problems: [],
      readOnly: true,
    })
    expect(state.readOnly).toBe(true)
    expect(canEdit(state)).toBe(false)
    expect(canLayout(state)).toBe(true)
  })

  it('派生图：只放行 moveNodes，内容编辑（增删改 / 连线）一律不放行', () => {
    const state = reduce(initialState, {
      type: 'loaded',
      name: '跟随图',
      doc,
      baseHash: '',
      problems: [],
      readOnly: true,
    })
    expect(canApplyEdit(state, { type: 'moveNodes', positions: { a: { x: 10, y: 20 } } })).toBe(
      true,
    )
    expect(canApplyEdit(state, { type: 'moveNodes', positions: {}, silent: true })).toBe(true)
    expect(canApplyEdit(state, { type: 'removeNode', id: 'a' })).toBe(false)
    expect(canApplyEdit(state, { type: 'patchNode', id: 'a', patch: { label: '改文案' } })).toBe(
      false,
    )
    expect(canApplyEdit(state, { type: 'connect', source: 'a', target: 'b' })).toBe(false)
    // 资源卡的展示设置（view）随布局存，放行；内容（label 等）仍只读（R1-10）。
    expect(
      canApplyEdit(state, {
        type: 'patchResource',
        id: 'a',
        patch: { view: { width: 1, height: 1 } },
      }),
    ).toBe(true)
    expect(canApplyEdit(state, { type: 'patchResource', id: 'a', patch: { label: '改' } })).toBe(
      false,
    )
    expect(
      canApplyEdit(state, {
        type: 'patchResource',
        id: 'a',
        patch: { label: '改', view: { width: 1, height: 1 } },
      }),
    ).toBe(false)
    expect(
      canApplyEdit(state, {
        type: 'addNode',
        id: 'b',
        data: { prompt: 'x' },
        position: { x: 0, y: 0 },
      }),
    ).toBe(false)
  })

  it('没打开图（idle / broken）时布局也不能改', () => {
    expect(canLayout(initialState)).toBe(false)
    const broken = reduce(initialState, {
      type: 'broken',
      name: '坏图',
      message: '读不了',
      raw: null,
      problems: [],
    })
    expect(canLayout(broken)).toBe(false)
    expect(canApplyEdit(broken, { type: 'moveNodes', positions: { a: { x: 1, y: 2 } } })).toBe(
      false,
    )
  })

  it('文件图（不带 readOnly）仍可编辑；切回文件图恢复可编辑', () => {
    const follow = reduce(initialState, {
      type: 'loaded',
      name: '跟随图',
      doc,
      baseHash: '',
      problems: [],
      readOnly: true,
    })
    const file = reduce(follow, {
      type: 'loaded',
      name: '我的图',
      doc,
      baseHash: '',
      problems: [],
    })
    expect(file.readOnly).toBe(false)
    expect(canEdit(file)).toBe(true)
  })
})
