import { describe, expect, it } from 'vitest'
import {
  orthPath,
  packColumn,
  SHOW_GEO,
  SHOW_TYPES,
  type ShowPick,
  showLayout,
} from '../../src/client/model/showLayout.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import type {
  Point,
  ResourceData,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from '../../src/shared/types.ts'

const ALL: ShowPick = { types: SHOW_TYPES, desc: false }
const FLOW: ShowPick = { types: [], desc: false }

function edge(source: string, target: string, when?: string): WorkflowEdge {
  return {
    id: `${source}->${target}${when === undefined ? '' : `#${when}`}`,
    source,
    target,
    sourceHandle: null,
    targetHandle: null,
    ...(when === undefined ? {} : { data: { when } }),
  }
}

function step(id: string, at: Point = { x: 0, y: 0 }): WorkflowNode {
  return { id, type: 'wfNode', position: at, data: { prompt: id } }
}

function resource(id: string, data: Partial<ResourceData> = {}): WorkflowNode {
  return {
    id,
    type: 'wfResource',
    position: { x: 0, y: 0 },
    data: { items: [{ kind: 'file', value: `${id}.md` }], ...data },
  }
}

function doc(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowDocument {
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } }
}

function layout(d: WorkflowDocument, pick: ShowPick = ALL) {
  return showLayout(d, analyzeGraph(d), pick)
}

const center = (box: { y: number; h: number }): number => box.y + box.h / 2

describe('展示布局：骨架', () => {
  it('一条直线：列按先后，中线齐平，只有第一步有入口', () => {
    const out = layout(doc([step('a'), step('b'), step('c')], [edge('a', 'b'), edge('b', 'c')]))
    expect(out.order).toEqual(['a', 'b', 'c'])
    expect(out.steps.map((s) => s.column)).toEqual([0, 1, 2])
    expect(new Set(out.steps.map(center)).size).toBe(1)
    expect(out.entries.map((e) => e.step)).toEqual(['a'])
    expect(out.lines).toHaveLength(2)
    expect(out.lines.every((line) => !line.back && line.chip === null)).toBe(true)
  })

  it('扇出：同一列的两步按编辑画布上的上下排，围着前置上下分开、不重叠', () => {
    const out = layout(
      doc(
        [step('a'), step('low', { x: 300, y: 200 }), step('high', { x: 300, y: -100 })],
        [edge('a', 'low'), edge('a', 'high')],
      ),
    )
    const [a, high, low] = ['a', 'high', 'low'].map(
      (id) => out.steps.find((s) => s.id === id) as (typeof out.steps)[number],
    )
    expect(out.order).toEqual(['a', 'high', 'low'])
    expect(high.y + high.h).toBeLessThanOrEqual(low.y - SHOW_GEO.laneGap)
    // 围着前置居中：一上一下，离 a 的中线一样远。
    expect(center(a) - center(high)).toBeCloseTo(center(low) - center(a))
  })

  it('循环：回边从骨架上方绕回去，小字在横段上；条件线写条件', () => {
    const out = layout(
      doc(
        [step('impl'), step('review'), step('fix', { x: 0, y: -100 }), step('sum')],
        [
          edge('impl', 'review'),
          edge('review', 'fix', 'fail'),
          edge('review', 'sum', 'pass'),
          edge('fix', 'review'),
        ],
      ),
    )
    const back = out.lines.filter((line) => line.back)
    expect(back.map((line) => line.id)).toEqual(['fix->review'])
    const top = Math.min(...out.steps.map((s) => s.y))
    expect((back[0]?.chip?.y ?? 0) < top).toBe(true)
    const fail = out.lines.find((line) => line.id === 'review->fix#fail')
    expect(fail?.when).toBe('fail')
    expect(fail?.chip).not.toBeNull()
    expect(out.bounds.y).toBeLessThan(back[0]?.chip?.y ?? 0)
  })

  it('嵌套循环：两条回边各走一条横段，不叠在一起', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d')],
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('c', 'b'), edge('d', 'a')],
      ),
    )
    const lanes = out.lines.filter((line) => line.back).map((line) => line.chip?.y)
    expect(lanes).toHaveLength(2)
    expect(new Set(lanes).size).toBe(2)
  })

  it('孤立的步骤：自己一个入口，和别的步骤不重叠', () => {
    const out = layout(
      doc([step('a'), step('b'), step('lone', { x: 0, y: 400 })], [edge('a', 'b')]),
    )
    expect(out.entries.map((e) => e.step).sort()).toEqual(['a', 'lone'])
    const a = out.steps.find((s) => s.id === 'a')
    const lone = out.steps.find((s) => s.id === 'lone')
    expect((lone?.y ?? 0) >= (a?.y ?? 0) + (a?.h ?? 0)).toBe(true)
  })

  it('跨列的线遇到中间一列挡着时从上面越过去', () => {
    const out = layout(
      doc([step('a'), step('b'), step('c')], [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')]),
    )
    const skip = out.lines.find((line) => line.id === 'a->c')
    const b = out.steps.find((s) => s.id === 'b')
    // 路径里有一段高过 b 的上沿。
    const ys = [...(skip?.path ?? '').matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) =>
      Number(m[2]),
    )
    expect(Math.min(...ys)).toBeLessThan(b?.y ?? 0)
  })

  it('步骤说明开着时步骤块高一行', () => {
    const d = doc([step('a')], [])
    expect(layout(d, { types: [], desc: true }).steps[0]?.h).toBe(SHOW_GEO.stepH + SHOW_GEO.descH)
    expect(layout(d, FLOW).steps[0]?.h).toBe(SHOW_GEO.stepH)
  })

  it('没有步骤：空布局', () => {
    const out = layout(doc([resource('x')], []))
    expect(out.steps).toEqual([])
    expect(out.docks).toEqual([])
  })
})

describe('展示布局：停靠', () => {
  const base = (): WorkflowDocument =>
    doc(
      [
        step('a'),
        step('b'),
        step('c'),
        resource('out'),
        resource('spec'),
        resource('loose'),
        resource('lessons', {
          items: [],
          preset: { kind: 'memory', memory: 'lessons', type: 'step' },
        }),
        resource('team', {
          items: [],
          preset: { kind: 'memory', memory: 'team', type: 'workflow' },
        }),
        { id: 'ask', type: 'wfInput', position: { x: 0, y: 0 }, data: { question: '范围？' } },
        {
          id: 'cron',
          type: 'wfTrigger',
          position: { x: 0, y: 0 },
          data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 3600 } } },
        },
      ],
      [
        edge('a', 'b'),
        edge('b', 'c'),
        edge('a', 'out'),
        edge('out', 'c'),
        edge('spec', 'b'),
        edge('spec', 'c'),
        edge('b', 'lessons'),
        edge('ask', 'b'),
      ],
    )

  it('写的停在第一个写它的步骤下面，读的停在第一个读它的步骤上面，没连线的停在第一步上方', () => {
    const out = layout(base())
    const dock = (id: string) => out.docks.find((d) => d.id === id)
    expect(dock('out')).toMatchObject({ step: 'a', side: 'below', others: ['c'] })
    expect(dock('spec')).toMatchObject({ step: 'b', side: 'above', others: ['c'] })
    expect(dock('ask')).toMatchObject({ step: 'b', side: 'above', kind: 'input' })
    expect(dock('lessons')).toMatchObject({ step: 'b', side: 'above', kind: 'memory' })
    expect(dock('loose')).toMatchObject({ step: 'a', side: 'above', wide: true })
    expect(dock('team')).toMatchObject({ step: 'a', side: 'above', wide: true, kind: 'memory' })
    // 上方的停靠条：全流程的在最上，然后提问、资料、记忆。
    const above = (id: string) =>
      out.docks.filter((d) => d.step === id && d.side === 'above').map((d) => d.id)
    expect(above('b')).toEqual(['ask', 'spec', 'lessons'])
    // 不和步骤块、彼此重叠。
    const b = out.steps.find((s) => s.id === 'b')
    const stack = out.docks.filter((d) => d.step === 'b')
    for (const d of stack)
      expect(d.y + d.h <= (b?.y ?? 0) || d.y >= (b?.y ?? 0) + (b?.h ?? 0)).toBe(true)
    expect(out.triggers.map((t) => t.id)).toEqual(['cron'])
    expect(out.triggers[0]?.x ?? 0).toBeLessThan(out.entries[0]?.x ?? 0)
  })

  it('其他用到它的步骤悬停时有虚线；提问是回答色', () => {
    const out = layout(base())
    expect(out.links.map((link) => `${link.to}|${link.step}|${link.access}`).sort()).toEqual([
      'out|c|read',
      'spec|c|read',
    ])
  })

  it('只看流程：都不停靠，步骤上留记号（记忆、写了几个文件）', () => {
    const out = layout(base(), FLOW)
    expect(out.docks).toEqual([])
    expect(out.triggers).toEqual([])
    expect(out.steps.find((s) => s.id === 'a')?.marks).toEqual({ memory: false, files: 1 })
    expect(out.steps.find((s) => s.id === 'b')?.marks).toEqual({ memory: true, files: 0 })
  })
})

describe('展示布局：展台', () => {
  const board = (id: string, width: number, height: number): WorkflowNode =>
    resource(id, { items: [{ kind: 'file', value: `${id}.md` }], view: { width, height } })

  it('只有一排、比骨架窄：同一个倍数放大到骨架宽，最多 1.6 倍，顶端对齐', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), board('x', 200, 100), board('y', 100, 160)],
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('a', 'x'), edge('c', 'y')],
      ),
    )
    expect(out.boards.map((b) => b.id)).toEqual(['x', 'y'])
    const [x, y] = out.boards as [(typeof out.boards)[number], (typeof out.boards)[number]]
    expect(x.scale).toBe(y.scale)
    expect(x.scale).toBeLessThanOrEqual(SHOW_GEO.boardMaxScale)
    expect(x.y).toBe(y.y)
    expect(x.w / y.w).toBeCloseTo(2)
    const skBottom = Math.max(...out.steps.map((s) => s.y + s.h))
    expect(x.y).toBeGreaterThan(skBottom)
    expect(out.links.filter((link) => link.access === 'board').map((link) => link.to)).toEqual([
      'x',
      'y',
    ])
  })

  it('太宽才折行；折了行就不再放大', () => {
    const out = layout(
      doc(
        [step('a'), board('p', 900, 300), board('q', 900, 300)],
        [edge('a', 'p'), edge('a', 'q')],
      ),
    )
    const [p, q] = out.boards as [(typeof out.boards)[number], (typeof out.boards)[number]]
    expect(q.y).toBeGreaterThan(p.y)
    expect(p.scale).toBe(1)
  })

  it('看板关掉时当普通资源停靠；资源也关掉时只留记号', () => {
    const d = doc([step('a'), board('x', 200, 100)], [edge('a', 'x')])
    const asFile = layout(d, { types: ['resource'], desc: false })
    expect(asFile.boards).toEqual([])
    expect(asFile.docks.map((dock) => dock.id)).toEqual(['x'])
    expect(layout(d, FLOW).steps[0]?.marks.files).toBe(1)
  })
})

describe('保序排一列', () => {
  it('放得下时各放各的；挤在一起时按顺序让开、围着平均位置', () => {
    expect(packColumn([0, 100], [50])).toEqual([0, 100])
    expect(packColumn([0, 0], [50])).toEqual([-25, 25])
    expect(packColumn([0, 0, 0], [10, 10])).toEqual([-10, 0, 10])
  })
})

describe('折线', () => {
  it('拐角画成圆角，两点之间是直线', () => {
    expect(
      orthPath([
        [0, 0],
        [10, 0],
      ]),
    ).toBe('M0,0 L10,0')
    expect(
      orthPath([
        [0, 0],
        [40, 0],
        [40, 40],
      ]),
    ).toBe('M0,0 L30,0 Q40,0 40,10 L40,40')
  })
})
