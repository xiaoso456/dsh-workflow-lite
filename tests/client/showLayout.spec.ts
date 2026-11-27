import { describe, expect, it } from 'vitest'
import {
  type DockWidth,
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

/** 一条线最高走到哪（路径里最小的 y）。 */
function laneOf(path: string): number {
  const ys = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2]))
  return Math.min(...ys)
}

const ALL: ShowPick = { types: SHOW_TYPES, desc: false, split: true }
const FLOW: ShowPick = { types: [], desc: false, split: true }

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

/** 停靠条的宽度：按 id 长短，像名字一样有长有短。 */
const dockWidth: DockWidth = ({ node, item }) => 60 + node.length * 8 + (item ?? 0) * 4

function layout(d: WorkflowDocument, pick: ShowPick = ALL) {
  return showLayout(d, analyzeGraph(d), pick, dockWidth)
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
    const lane = laneOf(back[0]?.path ?? '')
    expect(lane < top).toBe(true)
    // 没条件也没名字的回边也挂牌子（只有循环图标，和编辑画布一样），在横段上。
    expect(back[0]?.chip?.y).toBe(lane)
    const fail = out.lines.find((line) => line.id === 'review->fix#fail')
    expect(fail?.when).toBe('fail')
    expect(fail?.chip).not.toBeNull()
    expect(out.bounds.y).toBeLessThan(lane)
  })

  it('嵌套循环：两条回边各走一条横段，不叠在一起', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d')],
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('c', 'b'), edge('d', 'a')],
      ),
    )
    const lanes = out.lines.filter((line) => line.back).map((line) => laneOf(line.path))
    expect(lanes).toHaveLength(2)
    expect(Math.abs((lanes[0] ?? 0) - (lanes[1] ?? 0))).toBeGreaterThanOrEqual(SHOW_GEO.loopStep)
  })

  it('几条横过去的线带小字：左右重叠的不同道，小字不压小字', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), step('e')],
        [
          edge('a', 'b'),
          edge('b', 'c'),
          edge('c', 'd'),
          edge('d', 'e'),
          edge('e', 'b', 'fail'),
          edge('d', 'b', 'retry'),
          edge('c', 'a', 'fail'),
          // 跨过中间几列的前进线（中间几列在出发和目标的高度上都挡着）也一起分道。
          edge('a', 'e', 'skip'),
        ],
      ),
    )
    const chips = out.lines.flatMap((line) => (line.chip === null ? [] : [{ line, ...line.chip }]))
    for (const [i, a] of chips.entries()) {
      for (const b of chips.slice(i + 1)) {
        const apart = Math.abs(a.y - b.y) >= 20 || Math.abs(a.x - b.x) >= 60
        expect(apart, `${a.line.id} / ${b.line.id}`).toBe(true)
      }
    }
    const tops = out.lines.filter(
      (line) => laneOf(line.path) < Math.min(...out.steps.map((s) => s.y)),
    )
    for (const [i, a] of tops.entries()) {
      for (const b of tops.slice(i + 1)) {
        expect(laneOf(a.path) !== laneOf(b.path), `${a.id} / ${b.id}`).toBe(true)
      }
    }
  })

  it('几条带条件的线进同一步骤：小字各在各的那一段上', () => {
    const out = layout(
      doc(
        [step('a', { x: 0, y: 0 }), step('b', { x: 0, y: 200 }), step('c', { x: 300, y: 100 })],
        [edge('a', 'c', 'pass'), edge('b', 'c', 'fail')],
      ),
    )
    const [p, f] = ['a->c#pass', 'b->c#fail'].map((id) => out.lines.find((l) => l.id === id)?.chip)
    expect(p).toBeTruthy()
    expect(f).toBeTruthy()
    expect(p?.x === f?.x && p?.y === f?.y).toBe(false)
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
    expect(layout(d, { types: [], desc: true, split: true }).steps[0]?.h).toBe(
      SHOW_GEO.stepH + SHOW_GEO.descH,
    )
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
    // 码在步骤宽度以内，不和步骤块、彼此重叠。
    for (const s of out.steps) {
      const stack = out.docks.filter((d) => d.step === s.id)
      for (const d of stack) {
        expect(d.y + d.h <= s.y || d.y >= s.y + s.h).toBe(true)
        expect(d.x).toBeGreaterThanOrEqual(s.x)
        expect(d.x + d.w).toBeLessThanOrEqual(s.x + s.w)
      }
      for (const [i, d] of stack.entries())
        for (const e of stack.slice(i + 1))
          expect(d.x + d.w <= e.x || e.x + e.w <= d.x || d.y + d.h <= e.y || e.y + e.h <= d.y).toBe(
            true,
          )
    }
    // 全流程的框在一起：框和第一步一样宽，停在它上方，条都在框里。
    const first = out.steps.find((s) => s.id === 'a') as (typeof out.steps)[number]
    const box = out.wide as NonNullable<typeof out.wide>
    expect(box).toMatchObject({ x: first.x, w: SHOW_GEO.stepW })
    expect(box.y + box.h).toBeLessThanOrEqual(first.y - SHOW_GEO.dockOff)
    for (const d of out.docks.filter((one) => one.wide)) {
      expect(d.x).toBeGreaterThanOrEqual(box.x + SHOW_GEO.groupPad)
      expect(d.x + d.w).toBeLessThanOrEqual(box.x + box.w - SHOW_GEO.groupPad)
      expect(d.y).toBeGreaterThanOrEqual(box.y + SHOW_GEO.groupTop)
      expect(d.y + d.h).toBeLessThanOrEqual(box.y + box.h - SHOW_GEO.groupPad)
    }
    expect(out.triggers.map((t) => t.id)).toEqual(['cron'])
    expect(out.triggers[0]?.x ?? 0).toBeLessThan(out.entries[0]?.x ?? 0)
  })

  it('第一步自己读的挨着它，全流程的框在外面；没有全流程的就没有框', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), resource('own'), resource('loose1'), resource('loose2')],
        [edge('a', 'b'), edge('own', 'a')],
      ),
    )
    const own = out.docks.find((d) => d.id === 'own') as (typeof out.docks)[number]
    const box = out.wide as NonNullable<typeof out.wide>
    expect(own.wide).toBe(false)
    expect(box.y + box.h).toBeLessThanOrEqual(own.y - SHOW_GEO.groupGap)
    expect(
      out.docks
        .filter((d) => d.wide)
        .map((d) => d.id)
        .sort(),
    ).toEqual(['loose1', 'loose2'])
    const plain = layout(doc([step('a'), resource('own')], [edge('own', 'a')]))
    expect(plain.wide).toBeNull()
  })

  it('宽度随名字码成几排：宽的挨着步骤、靠左，一排不超过步骤宽', () => {
    const many = ['k1', 'kk2', 'kkkkkkkk3', 'kkkkk4', 'kkkkkkkkkkkkkk5']
    const out = layout(
      doc(
        [step('a'), ...many.map((id) => resource(id))],
        many.map((id) => edge(id, 'a')),
      ),
    )
    const a = out.steps[0] as (typeof out.steps)[number]
    const ys = [...new Set(out.docks.map((d) => d.y))].sort((y1, y2) => y2 - y1)
    const rows = ys.map((y) => out.docks.filter((d) => d.y === y).sort((p, q) => p.x - q.x))
    expect(rows.length).toBeGreaterThan(1)
    // 挨着步骤的那排在最下面，紧贴步骤上沿；往外一排一排码上去。
    expect(ys[0]).toBe(a.y - SHOW_GEO.dockOff - SHOW_GEO.dockH)
    ys.forEach((y, i) => {
      expect(y).toBe((ys[0] as number) - i * (SHOW_GEO.dockH + SHOW_GEO.dockGap))
    })
    for (const row of rows) {
      expect(row[0]?.x).toBe(a.x)
      expect(Math.max(...row.map((d) => d.x + d.w))).toBeLessThanOrEqual(a.x + a.w)
    }
    // 每排打头那块，从里往外越来越窄；名字不缩（放不下就自己一排）。
    const heads = rows.map((row) => row[0]?.w ?? 0)
    expect(heads).toEqual([...heads].sort((x, y) => y - x))
    for (const d of out.docks) expect(d.w).toBe(Math.min(SHOW_GEO.stepW, dockWidth(d)))
    // 整张图的范围包住最外一排。
    expect(out.bounds.y).toBeLessThanOrEqual(ys.at(-1) as number)
  })

  it('资源组缺省一项一条，停在同一个地方；关掉拆开就整个资源一条', () => {
    const group = resource('kit', {
      items: [
        { kind: 'skill', value: 'debugging' },
        { kind: 'skill', value: 'verify' },
        { kind: 'file', value: 'notes.md' },
      ],
    })
    const d = doc(
      [step('a'), step('b'), group],
      [edge('a', 'b'), edge('kit', 'a'), edge('kit', 'b')],
    )
    const split = layout(d).docks
    expect(split.map((dock) => dock.id).sort()).toEqual(['kit#0', 'kit#1', 'kit#2'])
    expect(
      split.every((dock) => dock.node === 'kit' && dock.step === 'a' && dock.side === 'above'),
    ).toBe(true)
    expect(split.map((dock) => dock.item).sort()).toEqual([0, 1, 2])
    // 每一条都连到另一个用它的步骤。
    expect(layout(d).links.filter((link) => link.step === 'b')).toHaveLength(3)
    const whole = layout(d, { ...ALL, split: false }).docks
    expect(whole.map((dock) => [dock.id, dock.item])).toEqual([['kit', null]])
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
    const asFile = layout(d, { types: ['resource'], desc: false, split: true })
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
