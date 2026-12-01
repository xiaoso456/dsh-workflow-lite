import { describe, expect, it } from 'vitest'
import { cutEnds } from '../../src/client/model/showCuts.ts'
import { chipWidth, markParts } from '../../src/client/model/showLanes.ts'
import {
  type DockWidth,
  packColumn,
  SHOW_GEO,
  SHOW_TYPES,
  type ShowLayout,
  type ShowPick,
  type ShowView,
  showLayout,
} from '../../src/client/model/showLayout.ts'
import { cachedShowLayout } from '../../src/client/model/showLayoutCache.ts'
import { orthPath } from '../../src/client/model/showPaths.ts'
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

function layout(d: WorkflowDocument, pick: ShowPick = ALL, view?: ShowView) {
  return showLayout(d, analyzeGraph(d), pick, dockWidth, view)
}

const center = (box: { y: number; h: number }): number => box.y + box.h / 2

describe('展示布局：骨架', () => {
  it('一条直线：列按先后，中线齐平，只有第一步有入口', () => {
    const out = layout(doc([step('a'), step('b'), step('c')], [edge('a', 'b'), edge('b', 'c')]))
    expect(out.order).toEqual(['a', 'b', 'c'])
    expect(out.steps.map((s) => s.num)).toEqual([1, 2, 3])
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

  it('相邻两列之间挂着长条件签时空隙放宽，签不压卡片；折行后各排同一位置一样宽', () => {
    const long = '没有可重写的提交'
    const d = doc(
      [step('a'), step('b'), step('c'), step('d'), step('e'), step('f')],
      [
        edge('a', 'b', long),
        edge('b', 'c'),
        edge('c', 'd'),
        edge('d', 'e'),
        edge('e', 'f', 'fail'),
      ],
    )
    const out = layout(d, FLOW)
    const at = (id: string) => out.steps.find((s) => s.id === id) as (typeof out.steps)[number]
    const chipW = chipWidth({ back: false, condition: long }) as number
    const chip = out.lines.find((l) => l.id === `a->b#${long}`)?.chip
    expect(chip).toBeTruthy()
    expect((chip?.x ?? 0) - chipW / 2).toBeGreaterThanOrEqual(at('a').x + at('a').w + 8)
    expect((chip?.x ?? 0) + chipW / 2).toBeLessThanOrEqual(at('b').x - 8)
    // 没挂签的空隙照旧。
    expect(at('c').x - at('b').x - at('b').w).toBe(SHOW_GEO.colGap)
    const pass = out.lines.find((l) => l.id === 'e->f#fail')?.chip
    const passW = chipWidth({ back: false, condition: 'fail' }) as number
    expect((pass?.x ?? 0) - passW / 2).toBeGreaterThanOrEqual(at('e').x + at('e').w + 8)
    expect((pass?.x ?? 0) + passW / 2).toBeLessThanOrEqual(at('f').x - 8)

    // 折成几排：各排同一位置的空隙也一样宽，上下对齐（只有一排那么多种 x）。
    const folded = layout(d, FLOW, { w: 700, h: 900 })
    expect(new Set(folded.steps.map((s) => s.y)).size).toBeGreaterThan(1)
    expect(new Set(folded.steps.map((s) => s.x)).size).toBe(folded.perRow)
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
      const stack = out.docks.filter((d) => d.step === s.id && !d.wide)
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
    // 全流程的框占最前面一个位置：和步骤一样宽，框底和第一步的底齐平，条都在框里。
    const first = out.steps.find((s) => s.id === 'a') as (typeof out.steps)[number]
    const box = out.wide as NonNullable<typeof out.wide>
    expect(box.w).toBe(SHOW_GEO.stepW)
    expect(box.y + box.h).toBe(first.y + first.h)
    for (const d of out.docks.filter((one) => one.wide)) {
      expect(d.x).toBeGreaterThanOrEqual(box.x + SHOW_GEO.groupPad)
      expect(d.x + d.w).toBeLessThanOrEqual(box.x + box.w - SHOW_GEO.groupPad)
      expect(d.y).toBeGreaterThanOrEqual(box.y + SHOW_GEO.groupTop)
      expect(d.y + d.h).toBeLessThanOrEqual(box.y + box.h - SHOW_GEO.groupPad)
    }
    // 触发卡占下一个位置，连到第一步的入口。
    const trigger = out.triggers[0] as (typeof out.triggers)[number]
    expect(out.triggers.map((t) => t.id)).toEqual(['cron'])
    expect(box.x + box.w + SHOW_GEO.colGap).toBe(trigger.x)
    expect(trigger.x + trigger.w + SHOW_GEO.colGap).toBe(first.x)
    expect(trigger.x + trigger.w).toBeLessThan(out.entries[0]?.x ?? 0)
    expect(trigger.feed).not.toBe('')
  })

  it('第一步自己读的停在它上方，全流程的框在它前面；没有全流程的就没有框', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), resource('own'), resource('loose1'), resource('loose2')],
        [edge('a', 'b'), edge('own', 'a')],
      ),
    )
    const own = out.docks.find((d) => d.id === 'own') as (typeof out.docks)[number]
    const a = out.steps.find((s) => s.id === 'a') as (typeof out.steps)[number]
    const box = out.wide as NonNullable<typeof out.wide>
    expect(own.wide).toBe(false)
    expect(own).toMatchObject({ x: a.x, y: a.y - SHOW_GEO.dockOff - SHOW_GEO.dockH })
    expect(box.x + box.w + SHOW_GEO.colGap).toBe(a.x)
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

  it('在原文件上更新的写线，悬停虚线是更新（停靠条停在第一个用它的步骤，虚线连其余的）', () => {
    const writeUpdate = { ...edge('b', 'out'), data: { update: true as const } }
    const d = doc(
      [step('a'), step('b'), step('c'), resource('out')],
      [edge('a', 'b'), edge('b', 'c'), edge('a', 'out'), writeUpdate, edge('out', 'c')],
    )
    const links = layout(d).links.map((link) => `${link.step}|${link.access}`)
    expect(links.sort()).toEqual(['b|update', 'c|read'])
  })

  it('线上记着交接：附了说明记下说明，只管先后标出来，缺省什么都没有', () => {
    const noted = { ...edge('a', 'b'), data: { handoff: { note: '  只看结论  ' } } }
    const quiet = { ...edge('b', 'c'), data: { handoff: false as const } }
    const blank = { ...edge('c', 'd'), data: { handoff: { note: '   ' } } }
    const out = layout(
      doc([step('a'), step('b'), step('c'), step('d')], [noted, quiet, blank, edge('a', 'd')]),
      FLOW,
    )
    const line = (id: string) =>
      out.lines.find((one) => one.id === id) as ShowLayout['lines'][number]
    expect(line('a->b').note).toBe('只看结论')
    expect(line('a->b').orderOnly).toBe(false)
    expect(line('b->c').orderOnly).toBe(true)
    expect(line('b->c').note).toBeUndefined()
    expect(line('c->d').note).toBeUndefined()
    expect(line('a->d').note).toBeUndefined()
    // 只有交接标记的线也挂牌子（缺省的线不挂）。
    expect(line('a->b').chip).not.toBeNull()
    expect(line('b->c').chip).not.toBeNull()
    expect(line('a->d').chip).toBeNull()
  })

  it('牌子的宽度算上交接气泡和「只管先后」', () => {
    const plain = chipWidth({ back: false, condition: 'pass' }) as number
    expect(chipWidth({ back: false, condition: 'pass', note: '说明' })).toBeGreaterThan(plain)
    expect(chipWidth({ back: false, note: '说明' })).not.toBeNull()
    expect(chipWidth({ back: false, orderOnly: true })).not.toBeNull()
    // 写了条件的只管先后线，牌子上还是条件的字，不另加。
    expect(chipWidth({ back: false, condition: 'pass', orderOnly: true })).toBe(plain)
    expect(chipWidth({ back: false })).toBeNull()
  })

  it('线上的小脸：通过、未通过的字折在脸后面，起了名字或回头就一直写着', () => {
    expect(markParts({ back: false, condition: 'pass' })).toEqual({ face: 'pass', fold: true })
    expect(markParts({ back: false, condition: 'fail' })).toEqual({ face: 'fail', fold: true })
    expect(markParts({ back: false, condition: '分数低于 80' })).toEqual({
      face: 'custom',
      fold: false,
    })
    expect(markParts({ back: false })).toEqual({ face: null, fold: false })
    expect(markParts({ back: true, condition: 'fail' }).fold).toBe(false)
    expect(markParts({ back: false, condition: 'pass', label: '复核' }).fold).toBe(false)
    // 字折着也按展开后的宽留位置（脸 20 + 「通过」），悬停展开时不压到旁边。
    const folded = chipWidth({ back: false, condition: 'pass' }) as number
    expect(folded).toBeGreaterThan(20 + 3.6 * 11)
  })

  it('悬停虚线顺着东西流动的方向画：读从资料到步骤，产出从步骤到资料', () => {
    const d = doc(
      [step('a'), step('b'), step('c'), resource('out')],
      [edge('a', 'b'), edge('b', 'c'), edge('a', 'out'), edge('b', 'out'), edge('out', 'c')],
    )
    const out = layout(d)
    const ends = (path: string): { from: [number, number]; to: [number, number] } => {
      const nums = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [
        Number(m[1]),
        Number(m[2]),
      ])
      return { from: nums[0] as [number, number], to: nums[nums.length - 1] as [number, number] }
    }
    const dockOf = (id: string) =>
      out.docks.find((dock) => dock.id === id) as ShowLayout['docks'][number]
    const stepOf = (id: string) =>
      out.steps.find((one) => one.id === id) as ShowLayout['steps'][number]
    const near = (
      p: [number, number],
      box: { x: number; y: number; w: number; h: number },
    ): boolean =>
      p[0] >= box.x - 1 && p[0] <= box.x + box.w + 1 && Math.abs(p[1] - (box.y + box.h / 2)) < 1
    const kinds = new Set(out.links.map((link) => link.access))
    expect([...kinds].sort()).toEqual(['produce', 'read'])
    for (const link of out.links) {
      const { from, to } = ends(link.path)
      const dock = dockOf(link.to)
      const one = stepOf(link.step)
      if (link.access === 'produce') {
        expect(near(from, one)).toBe(true)
        expect(near(to, dock)).toBe(true)
      } else {
        expect(near(from, dock)).toBe(true)
        expect(near(to, one)).toBe(true)
      }
    }
  })

  it('只看流程：都不停靠，步骤上留记号（记忆、写了几个文件）', () => {
    const out = layout(base(), FLOW)
    expect(out.docks).toEqual([])
    expect(out.triggers).toEqual([])
    expect(out.steps.find((s) => s.id === 'a')?.marks).toEqual({ memory: false, files: 1 })
    expect(out.steps.find((s) => s.id === 'b')?.marks).toEqual({ memory: true, files: 0 })
  })

  it('记忆藏起来时上沿骑一朵小云：上方的停靠条从小云顶上起', () => {
    const G = SHOW_GEO
    const lowest = (pick: ShowPick): number => {
      const out = layout(base(), pick)
      const b = out.steps.find((s) => s.id === 'b') as (typeof out.steps)[number]
      const above = out.docks.filter((d) => d.step === 'b' && d.side === 'above')
      return b.y - Math.max(...above.map((d) => d.y + d.h))
    }
    expect(lowest({ types: ['resource', 'input', 'memory'], desc: false, split: true })).toBe(
      G.dockOff,
    )
    expect(lowest({ types: ['resource', 'input'], desc: false, split: true })).toBe(
      G.dockOff + G.markRise,
    )
  })

  it('同一列上下两步：给上一步下沿的文件小猫、下一步上沿的记忆小云留出地方', () => {
    const G = SHOW_GEO
    const out = layout(
      doc(
        [
          step('a'),
          step('b', { x: 0, y: 0 }),
          step('c', { x: 0, y: 100 }),
          resource('out'),
          resource('lessons', {
            items: [],
            preset: { kind: 'memory', memory: 'lessons', type: 'step' },
          }),
        ],
        [edge('a', 'b'), edge('a', 'c'), edge('b', 'out'), edge('c', 'lessons')],
      ),
      FLOW,
    )
    const b = out.steps.find((s) => s.id === 'b') as (typeof out.steps)[number]
    const c = out.steps.find((s) => s.id === 'c') as (typeof out.steps)[number]
    expect(b.marks.files).toBe(1)
    expect(c.marks.memory).toBe(true)
    expect(c.y - (b.y + b.h)).toBe(G.markDrop + G.laneGap + G.markRise)
  })
})

describe('展示布局：折行', () => {
  const ids = 'abcdefghij'.split('')
  const chain = (extra: WorkflowEdge[] = [], more: WorkflowNode[] = []): WorkflowDocument =>
    doc(
      [...ids.map((id) => step(id)), ...more],
      [...ids.slice(1).map((id, i) => edge(ids[i] as string, id)), ...extra],
    )
  const view: ShowView = { w: 900, h: 900 }
  const scaleOf = (out: ReturnType<typeof layout>): number =>
    Math.min(1, view.w / out.bounds.w, view.h / out.bounds.h)
  const pitch = SHOW_GEO.stepW + SHOW_GEO.colGap
  /** 每排的步骤（按排的先后）。 */
  const rowsOf = (out: ReturnType<typeof layout>) => {
    const ys = [...new Set(out.steps.map((s) => s.y))].sort((p, q) => p - q)
    return ys.map((y) => out.steps.filter((s) => s.y === y))
  }
  /** 路径上所有点的 y。 */
  const ysOf = (path: string): number[] =>
    [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2]))

  it('不给视图大小就排成一排', () => {
    const out = layout(chain())
    expect(out.perRow).toBe(ids.length)
    expect(rowsOf(out)).toHaveLength(1)
  })

  it('一排放不下时按 Z 字折成几排，挑缩放最大的那种', () => {
    const out = layout(chain(), ALL, view)
    const one = layout(chain())
    expect(out.perRow).toBeLessThan(ids.length)
    expect(scaleOf(out)).toBeGreaterThan(scaleOf(one))
    const rows = rowsOf(out)
    expect(rows.length).toBeGreaterThan(1)
    // 每排从左往右按先后，位置一格一格。
    for (const row of rows) expect(row.map((s) => s.x)).toEqual(row.map((_, i) => i * pitch))
    expect(rows.flat().map((s) => s.id)).toEqual(ids)
    // 排和排之间不重叠。
    for (const [r, row] of rows.entries()) {
      const next = rows[r + 1]
      if (next === undefined) continue
      expect(Math.max(...row.map((s) => s.y + s.h)) + SHOW_GEO.rowGap).toBeLessThanOrEqual(
        Math.min(...next.map((s) => s.y)),
      )
    }
  })

  /** 路径的第一个点、最后一个点。 */
  const endsOf = (path: string): [[number, number], [number, number]] => {
    const pts = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
      (m) => [Number(m[1]), Number(m[2])] as [number, number],
    )
    return [pts[0] as [number, number], pts.at(-1) as [number, number]]
  }
  const near = (a: readonly number[], b: readonly number[]): void => {
    expect(a[0]).toBeCloseTo(b[0] as number, 0)
    expect(a[1]).toBeCloseTo(b[1] as number, 0)
  }

  it('换排时要从右往左走的线断开画：两头、中段首尾相接，整条线从两排之间过；回边跨排也一样', () => {
    const out = layout(chain([edge('j', 'a', 'fail')]), ALL, view)
    const rows = rowsOf(out)
    const bottom0 = Math.max(...(rows[0] ?? []).map((s) => s.y + s.h))
    const top1 = Math.min(...(rows[1] ?? []).map((s) => s.y))
    const last0 = (rows[0] ?? []).at(-1) as (typeof out.steps)[number]
    const first1 = (rows[1] ?? [])[0] as (typeof out.steps)[number]
    const wrap = out.lines.find((l) => l.source === last0.id && l.target === first1.id)
    const cut = wrap?.cut
    if (cut == null) throw new Error('上一排末尾接下一排开头的线应当断开')
    expect(ysOf(wrap?.path ?? '').some((y) => y > bottom0 && y < top1)).toBe(true)
    // 出发一头从出口起、到达一头进入口，端点就是两个空心点；整条线也从出口到入口，描出来的起头往卡片里多画一截。
    near(endsOf(cut.head)[0], [last0.x + last0.w, last0.y + last0.h / 2])
    near(endsOf(cut.tail)[1], [first1.x, first1.y + first1.h / 2])
    near(endsOf(cut.head)[1], cut.from)
    near(endsOf(cut.tail)[0], cut.to)
    near(endsOf(wrap?.path ?? '')[0], endsOf(cut.head)[0])
    near(endsOf(wrap?.drawn ?? '')[0], [last0.x + last0.w - SHOW_GEO.leadIn, last0.y + last0.h / 2])
    expect(wrap?.drawn.endsWith((wrap?.path ?? '').slice(1))).toBe(true)
    near(endsOf(wrap?.path ?? '')[1], endsOf(cut.tail)[1])
    // 换布局收回去画的路径只有两头：到达一头反着画在前、出发一头在后，描边从末尾往前收，两头都从端点缩回卡片。
    const [reversedTail = '', head = ''] = cut.retract.split(' M')
    near(endsOf(reversedTail)[0], [first1.x, first1.y + first1.h / 2])
    near(endsOf(reversedTail)[1], cut.to)
    near(endsOf(`M${head}`)[0], [last0.x + last0.w, last0.y + last0.h / 2])
    near(endsOf(`M${head}`)[1], cut.from)
    // 中段两半各从一个端点出发（往回多伸一点，和两头叠上），在中间碰头还叠过一点。
    const a = endsOf(cut.grow[0])
    const b = endsOf(cut.grow[1])
    const gap = (p: readonly number[], q: readonly number[]): number =>
      Math.hypot((p[0] as number) - (q[0] as number), (p[1] as number) - (q[1] as number))
    expect(gap(a[0], cut.from)).toBeCloseTo(2, 0)
    expect(gap(b[0], cut.to)).toBeCloseTo(2, 0)
    expect(gap(a[1], b[1])).toBeCloseTo(2, 0)
    // 跨排的回边：也断开，中段从后一排上方横过去，条件签挂在出发一头上（后一排上方）。
    const back = out.lines.find((l) => l.back)
    const lastRow = rows.at(-1) ?? []
    expect(back?.cut).not.toBeNull()
    const lastTop = Math.min(...lastRow.map((s) => s.y))
    const aboveBottom = Math.max(...(rows.at(-2) ?? []).map((s) => s.y + s.h))
    expect(ysOf(back?.path ?? '').some((y) => y > aboveBottom && y < lastTop)).toBe(true)
    expect(back?.chip?.y).toBeLessThan(lastTop)
  })

  it('两排之间从左往右的线照画（目标在它那一排里更靠右）', () => {
    const six = 'abcdef'.split('')
    const d = doc(
      six.map((id) => step(id)),
      [...six.slice(1).map((id, i) => edge(six[i] as string, id)), edge('a', 'e')],
    )
    const out = layout(d, ALL, { w: 700, h: 900 })
    expect(rowsOf(out).map((row) => row.map((s) => s.id))).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ])
    expect(out.lines.find((l) => l.source === 'a' && l.target === 'e')?.cut).toBeNull()
    expect(out.lines.find((l) => l.source === 'c' && l.target === 'd')?.cut).not.toBeNull()
  })

  it('每排几个位置在「均分 ±1」里挑，断开的线最少；缩放不能比均分小', () => {
    const eight = 'abcdefgh'.split('')
    const d = doc(
      eight.map((id) => step(id)),
      [...eight.slice(1).map((id, i) => edge(eight[i] as string, id)), edge('b', 'f')],
    )
    const ids = (out: ReturnType<typeof layout>) => rowsOf(out).map((row) => row.length)
    // 均分 4 + 4 要断 d→e、b→f 两条；3 + 5 只断 c→d（b→f 往右走，照画）。一屏放得下 5 格。
    const wide = layout(d, ALL, { w: 1200, h: 900 })
    expect(ids(wide)).toEqual([3, 5])
    expect(wide.perRow).toBe(5)
    expect(wide.lines.find((l) => l.source === 'b' && l.target === 'f')?.cut).toBeNull()
    expect(wide.lines.filter((l) => l.cut !== null).map((l) => l.source)).toEqual(['c'])
    // 放不下 5 格时宁可多断一条，也不缩小。
    expect(ids(layout(d, ALL, { w: 1000, h: 900 }))).toEqual([4, 4])
  })

  it('「全流程」框、触发卡和第一步留在第一排', () => {
    const extra: WorkflowNode[] = [
      resource('loose'),
      {
        id: 'cron',
        type: 'wfTrigger',
        position: { x: 0, y: 0 },
        data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 3600 } } },
      },
    ]
    const out = layout(chain([], extra), ALL, { w: 300, h: 2000 })
    const a = out.steps.find((s) => s.id === 'a') as (typeof out.steps)[number]
    expect(out.perRow).toBe(3)
    expect(out.wide?.x).toBe(0)
    expect(out.triggers[0]?.x).toBe(pitch)
    expect(a.x).toBe(2 * pitch)
  })

  it('看板一起算进缩放：展台在最后一排下面，一排不超过流程宽', () => {
    const board = resource('panel', {
      items: [{ kind: 'file', value: 'panel.md' }],
      view: { width: 400, height: 300 },
    })
    const out = layout(chain([edge('c', 'panel')], [board]), ALL, view)
    const b = out.boards[0] as (typeof out.boards)[number]
    expect(b.y).toBeGreaterThan(Math.max(...out.steps.map((s) => s.y + s.h)))
    expect(out.bounds.y + out.bounds.h).toBeGreaterThanOrEqual(b.y + b.h)
  })
})

describe('展示布局：展台', () => {
  const board = (id: string, width: number, height: number): WorkflowNode =>
    resource(id, { items: [{ kind: 'file', value: `${id}.md` }], view: { width, height } })

  it('保留编辑时的大小，按写它的步骤先后排在流程下面，顶端对齐', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), board('x', 200, 100), board('y', 100, 160)],
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('a', 'x'), edge('c', 'y')],
      ),
    )
    expect(out.boards.map((b) => b.id)).toEqual(['x', 'y'])
    const [x, y] = out.boards as [(typeof out.boards)[number], (typeof out.boards)[number]]
    expect([x.scale, y.scale]).toEqual([1, 1])
    expect(x.y).toBe(y.y)
    expect(x.w).toBe(200)
    const skBottom = Math.max(...out.steps.map((s) => s.y + s.h))
    expect(x.y).toBeGreaterThan(skBottom)
    expect(out.links.filter((link) => link.access === 'board').map((link) => link.to)).toEqual([
      'x',
      'y',
    ])
  })

  it('一排不超过流程宽（流程很窄时按最窄的一排），放不下折行；比一排还宽的等比缩小', () => {
    const out = layout(
      doc(
        [step('a'), board('p', 500, 300), board('q', 500, 300), board('r', 1200, 600)],
        [edge('a', 'p'), edge('a', 'q'), edge('a', 'r')],
      ),
    )
    const [p, q, r] = out.boards as [
      (typeof out.boards)[number],
      (typeof out.boards)[number],
      (typeof out.boards)[number],
    ]
    expect(q.y).toBeGreaterThan(p.y)
    expect(p.scale).toBe(1)
    expect(r.scale).toBeCloseTo(SHOW_GEO.stageMinW / 1200)
    expect(r.w).toBeCloseTo(SHOW_GEO.stageMinW)
  })

  it('看板关掉时当普通资源停靠；资源也关掉时只留记号', () => {
    const d = doc([step('a'), board('x', 200, 100)], [edge('a', 'x')])
    const asFile = layout(d, { types: ['resource'], desc: false, split: true })
    expect(asFile.boards).toEqual([])
    expect(asFile.docks.map((dock) => dock.id)).toEqual(['x'])
    expect(layout(d, FLOW).steps[0]?.marks.files).toBe(1)
  })

  describe('写看板的悬停虚线', () => {
    const ends = (path: string): [number, number][] =>
      [path.match(/^M([-\d.]+),([-\d.]+)/u), path.match(/([-\d.]+),([-\d.]+)$/u)].map((m) => [
        Number(m?.[1]),
        Number(m?.[2]),
      ])
    const boardLink = (out: ReturnType<typeof layout>) =>
      out.links.find((link) => link.access === 'board') as (typeof out.links)[number]

    it('从步骤下沿、停靠条旁边留着的竖缝出来，不悬在停靠条下面的空里', () => {
      const out = layout(
        doc([step('a'), resource('f'), board('x', 200, 100)], [edge('a', 'f'), edge('a', 'x')]),
      )
      const a = out.steps[0] as (typeof out.steps)[number]
      const f = out.docks.find((dock) => dock.node === 'f') as (typeof out.docks)[number]
      const [[x, y]] = ends(boardLink(out).path) as [[number, number]]
      expect(y).toBe(a.y + a.h)
      expect(x < f.x - SHOW_GEO.boardLinkPad || x > f.x + f.w + SHOW_GEO.boardLinkPad).toBe(true)
    })

    it('下方一排停靠条占满时，从最下面一排的正中、贴着它的下沿出来', () => {
      const out = layout(
        doc(
          [step('a'), resource('wide-name-fills-row'), board('x', 200, 100)],
          [edge('a', 'wide-name-fills-row'), edge('a', 'x')],
        ),
      )
      const f = out.docks[0] as (typeof out.docks)[number]
      const [[x, y]] = ends(boardLink(out).path) as [[number, number]]
      expect(y).toBe(f.y + f.h)
      expect(x).toBe(Math.round(f.x + f.w / 2))
    })

    it('接到看板画出来的上沿：有卡面的在卡边上，镂空的接到卡外的虚线框上；看板自己选的外观优先', () => {
      const d = (look?: 'card') =>
        doc(
          [
            step('a'),
            resource('x', {
              items: [{ kind: 'file', value: 'x.md' }],
              view: { width: 200, height: 100, ...(look ? { look } : {}) },
            }),
          ],
          [edge('a', 'x')],
        )
      const endY = (out: ReturnType<typeof layout>) =>
        (ends(boardLink(out).path)[1] as [number, number])[1]
      const card = layout(d())
      const top = (card.boards[0] as (typeof card.boards)[number]).y
      expect(endY(card)).toBe(top)
      const clear = showLayout(d(), analyzeGraph(d()), ALL, dockWidth, undefined, 'clear')
      expect(endY(clear)).toBe(top - SHOW_GEO.boardFrameOut)
      const own = showLayout(d('card'), analyzeGraph(d('card')), ALL, dockWidth, undefined, 'clear')
      expect(endY(own)).toBe(top)
    })
  })
})

describe('断开画的线的条件签', () => {
  const s = { x: 0, y: 0, w: 168, h: 40 }
  const t = { x: 0, y: 200, w: 168, h: 40 }
  // 卡片下沿右边骑着的文件小猫。
  const cat = { x: 109, y: 40, w: 46, h: 16 }
  const plan = { s, t, outX: 180, inX: -12, down: true, chipW: 76 }

  it('折着的通过 / 未通过只露一张脸：旁边有东西时往下找，不离开竖线', () => {
    const ends = cutEnds({ ...plan, fold: true }, [cat])
    expect(ends.chip?.[0]).toBe(plan.outX)
    expect((ends.chip?.[1] ?? 0) - 11).toBeGreaterThanOrEqual(cat.y + cat.h)
  })

  it('展开的签可以左右挪一点，仍盖住竖线', () => {
    const ends = cutEnds({ ...plan, fold: false }, [cat])
    const x = ends.chip?.[0] ?? 0
    expect(x).not.toBe(plan.outX)
    expect(Math.abs(x - plan.outX)).toBeLessThan(plan.chipW / 2)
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
    ).toBe('M0,0 L32,0 Q40,0 40,8 L40,40')
  })
})

describe('cachedShowLayout', () => {
  it('同一份 doc 与参数命中缓存返回同一引用，任一参数变化后重算', () => {
    const d = doc([step('a'), step('b'), resource('r')], [edge('a', 'b'), edge('a', 'r')])
    const analysis = analyzeGraph(d)
    const view: ShowView = { w: 1200, h: 800 }
    const memories = undefined
    const answers = undefined

    const first = cachedShowLayout({
      doc: d,
      analysis,
      pick: ALL,
      dockWidth,
      view,
      look: 'card',
      memories,
      answers,
    })
    const second = cachedShowLayout({
      doc: d,
      analysis,
      pick: { types: [...ALL.types], desc: ALL.desc, split: ALL.split },
      dockWidth,
      view: { w: 1200, h: 800 },
      look: 'card',
      memories,
      answers,
    })
    expect(second).toBe(first)

    const diffPick = cachedShowLayout({
      doc: d,
      analysis,
      pick: FLOW,
      dockWidth,
      view,
      look: 'card',
      memories,
      answers,
    })
    expect(diffPick).not.toBe(first)

    const diffView = cachedShowLayout({
      doc: d,
      analysis,
      pick: ALL,
      dockWidth,
      view: { w: 800, h: 600 },
      look: 'card',
      memories,
      answers,
    })
    expect(diffView).not.toBe(first)

    const diffLook = cachedShowLayout({
      doc: d,
      analysis,
      pick: ALL,
      dockWidth,
      view,
      look: 'clear',
      memories,
      answers,
    })
    expect(diffLook).not.toBe(first)

    const diffAnswers = cachedShowLayout({
      doc: d,
      analysis,
      pick: ALL,
      dockWidth,
      view,
      look: 'card',
      memories,
      answers: { a: { value: 'ok' } as never },
    })
    expect(diffAnswers).not.toBe(first)
  })
})
