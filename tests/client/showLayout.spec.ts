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
import { analyzeGraph } from '../../src/shared/graph.ts'
import type {
  Point,
  ResourceData,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from '../../src/shared/types.ts'
import { need } from '../support/need.ts'

function laneOf(path: string): number {
  return Math.min(...[...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2])))
}

const ALL: ShowPick = { types: SHOW_TYPES, desc: false, split: true }
const FLOW: ShowPick = { types: [], desc: false, split: true }

const edge = (source: string, target: string, when?: string): WorkflowEdge => ({
  id: `${source}->${target}${when === undefined ? '' : `#${when}`}`,
  source,
  target,
  sourceHandle: null,
  targetHandle: null,
  ...(when === undefined ? {} : { data: { when } }),
})

const step = (id: string, at: Point = { x: 0, y: 0 }): WorkflowNode => ({
  id,
  type: 'wfNode',
  position: at,
  data: { prompt: id },
})

const resource = (id: string, data: Partial<ResourceData> = {}): WorkflowNode => ({
  id,
  type: 'wfResource',
  position: { x: 0, y: 0 },
  data: { items: [{ kind: 'file', value: `${id}.md` }], ...data },
})

const doc = (nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowDocument => ({
  nodes,
  edges,
  viewport: { x: 0, y: 0, zoom: 1 },
})

const dockWidth: DockWidth = ({ node, item }) => 60 + node.length * 8 + (item ?? 0) * 4
const layout = (d: WorkflowDocument, pick: ShowPick = ALL, view?: ShowView) =>
  showLayout(d, analyzeGraph(d), pick, dockWidth, view)
const center = (box: { y: number; h: number }): number => box.y + box.h / 2

describe('展示布局：骨架', () => {
  it('直线、扇出居中、孤立入口与空步骤文档', () => {
    const line = layout(doc([step('a'), step('b'), step('c')], [edge('a', 'b'), edge('b', 'c')]))
    expect(line.order).toEqual(['a', 'b', 'c'])
    expect(line.steps.map((s) => s.num)).toEqual([1, 2, 3])
    expect(line.steps.map((s) => s.column)).toEqual([0, 1, 2])
    expect(new Set(line.steps.map(center)).size).toBe(1)
    expect(line.entries.map((e) => e.step)).toEqual(['a'])
    expect(line.lines.every((l) => !l.back && l.chip === null)).toBe(true)

    const fanout = layout(
      doc(
        [step('a'), step('low', { x: 300, y: 200 }), step('high', { x: 300, y: -100 })],
        [edge('a', 'low'), edge('a', 'high')],
      ),
    )
    const [a, high, low] = ['a', 'high', 'low'].map((id) =>
      need(fanout.steps.find((s) => s.id === id)),
    )
    expect(fanout.order).toEqual(['a', 'high', 'low'])
    expect(high.y + high.h).toBeLessThanOrEqual(low.y - SHOW_GEO.laneGap)
    expect(center(a) - center(high)).toBeCloseTo(center(low) - center(a))

    const lone = layout(
      doc([step('a'), step('b'), step('lone', { x: 0, y: 400 })], [edge('a', 'b')]),
    )
    expect(lone.entries.map((e) => e.step).sort()).toEqual(['a', 'lone'])
    expect(need(lone.steps.find((s) => s.id === 'lone')).y).toBeGreaterThanOrEqual(
      need(lone.steps.find((s) => s.id === 'a')).y + need(lone.steps.find((s) => s.id === 'a')).h,
    )

    const empty = layout(doc([resource('x')], []))
    expect(empty.steps).toEqual([])
    expect(empty.docks).toEqual([])
  })

  it('单循环回边从上方绕回并挂牌，条件线标出 when', () => {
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
    const back = out.lines.filter((l) => l.back)
    expect(back.map((l) => l.id)).toEqual(['fix->review'])
    const top = Math.min(...out.steps.map((s) => s.y))
    const lane = laneOf(back[0]?.path ?? '')
    expect(lane).toBeLessThan(top)
    expect(back[0]?.chip?.y).toBe(lane)
    expect(out.lines.find((l) => l.id === 'review->fix#fail')).toMatchObject({ when: 'fail' })
    expect(out.bounds.y).toBeLessThan(lane)
  })

  it('嵌套循环、跨列前进线与多条件汇入均分道不重叠', () => {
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
          edge('a', 'e', 'skip'),
        ],
      ),
    )
    const chips = out.lines.flatMap((l) => (l.chip === null ? [] : [{ line: l, ...l.chip }]))
    for (const [i, a] of chips.entries()) {
      for (const b of chips.slice(i + 1)) {
        expect(
          Math.abs(a.y - b.y) >= 20 || Math.abs(a.x - b.x) >= 60,
          `${a.line.id}/${b.line.id}`,
        ).toBe(true)
      }
    }
    const tops = out.lines.filter((l) => laneOf(l.path) < Math.min(...out.steps.map((s) => s.y)))
    for (const [i, a] of tops.entries()) {
      for (const b of tops.slice(i + 1)) expect(laneOf(a.path) !== laneOf(b.path)).toBe(true)
    }

    const fanin = layout(
      doc(
        [step('a', { x: 0, y: 0 }), step('b', { x: 0, y: 200 }), step('c', { x: 300, y: 100 })],
        [edge('a', 'c', 'pass'), edge('b', 'c', 'fail')],
      ),
    )
    const [p, f] = ['a->c#pass', 'b->c#fail'].map(
      (id) => fanin.lines.find((l) => l.id === id)?.chip,
    )
    expect(p && f).toBeTruthy()
    expect(p?.x === f?.x && p?.y === f?.y).toBe(false)
  })

  it('跨列无条件线从中间卡片上方越过', () => {
    const out = layout(
      doc([step('a'), step('b'), step('c')], [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')]),
    )
    const skip = out.lines.find((l) => l.id === 'a->c')
    const ys = [...(skip?.path ?? '').matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) =>
      Number(m[2]),
    )
    expect(Math.min(...ys)).toBeLessThan(need(out.steps.find((s) => s.id === 'b')).y)
  })

  it('长条件签放宽列隙且不压卡片，折行后各排 x 对齐', () => {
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
    const at = (id: string) => need(out.steps.find((s) => s.id === id))
    const chipW = need(chipWidth({ back: false, condition: long }))
    const chip = out.lines.find((l) => l.id === `a->b#${long}`)?.chip
    expect(chip).toBeDefined()
    expect((chip?.x ?? 0) - chipW / 2).toBeGreaterThanOrEqual(at('a').x + at('a').w + 8)
    expect((chip?.x ?? 0) + chipW / 2).toBeLessThanOrEqual(at('b').x - 8)
    expect(at('c').x - at('b').x - at('b').w).toBe(SHOW_GEO.colGap)

    const folded = layout(d, FLOW, { w: 700, h: 900 })
    expect(new Set(folded.steps.map((s) => s.y)).size).toBeGreaterThan(1)
    expect(new Set(folded.steps.map((s) => s.x)).size).toBe(folded.perRow)
  })

  it('同对步骤之间的多条流转线竖向叠开且避开断线签', () => {
    const flat = layout(
      doc(
        [step('a'), step('b')],
        [edge('a', 'b', 'stop'), edge('a', 'b', 'abort'), edge('a', 'b', 'fallback')],
      ),
      FLOW,
    )
    const flatChips = flat.lines.flatMap((l) => (l.chip === null ? [] : [l.chip]))
    expect(flatChips).toHaveLength(3)
    for (const [i, a] of flatChips.entries()) {
      for (const b of flatChips.slice(i + 1)) {
        expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(26)
      }
    }
    const atA = flat.steps.find((s) => s.id === 'a')
    const atB = flat.steps.find((s) => s.id === 'b')
    expect(atA && atB).toBeTruthy()
    if (atA === undefined || atB === undefined) return
    for (const chip of flatChips) {
      expect(chip.x).toBe((atA.x + atA.w + atB.x) / 2)
      expect(chip.y - 11).toBeGreaterThanOrEqual(flat.bounds.y)
      expect(chip.y + 11).toBeLessThanOrEqual(flat.bounds.y + flat.bounds.h)
    }

    const withCut = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), step('e'), step('f')],
        [
          edge('a', 'b'),
          edge('b', 'c'),
          edge('c', 'd'),
          edge('d', 'e'),
          edge('e', 'b', 'continue'),
          edge('e', 'f', 'stop'),
          edge('e', 'f', 'abort'),
        ],
      ),
      FLOW,
      { w: 900, h: 900 },
    )
    const backChip = withCut.lines.find((l) => l.id === 'e->b#continue')?.chip ?? null
    const stopChips = ['e->f#stop', 'e->f#abort'].flatMap((id) => {
      const chip = withCut.lines.find((l) => l.id === id)?.chip ?? null
      return chip === null ? [] : [chip]
    })
    expect(backChip).not.toBeNull()
    expect(stopChips).toHaveLength(2)
    if (backChip === null || stopChips[0] === undefined || stopChips[1] === undefined) return
    expect(Math.abs(stopChips[0].y - stopChips[1].y)).toBeGreaterThanOrEqual(26)
    for (const chip of stopChips) {
      expect(Math.abs(chip.y - backChip.y)).toBeGreaterThanOrEqual(26)
    }
  })
})

describe('展示布局：停靠与标记', () => {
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

  it('读写/提问/记忆/全局停靠位置、触发卡前置与只看流程保留步骤记号', () => {
    const out = layout(base())
    const dock = (id: string) => out.docks.find((d) => d.id === id)
    expect(dock('out')).toMatchObject({ step: 'a', side: 'below', others: ['c'] })
    expect(dock('spec')).toMatchObject({ step: 'b', side: 'above', others: ['c'] })
    expect(dock('ask')).toMatchObject({ step: 'b', side: 'above', kind: 'input' })
    expect(dock('lessons')).toMatchObject({ step: 'b', side: 'above', kind: 'memory' })
    expect(dock('loose')).toMatchObject({ step: 'a', side: 'above', wide: true })
    expect(dock('team')).toMatchObject({ step: 'a', side: 'above', wide: true, kind: 'memory' })

    for (const s of out.steps) {
      const stack = out.docks.filter((d) => d.step === s.id && !d.wide)
      for (const d of stack) {
        expect(d.y + d.h <= s.y || d.y >= s.y + s.h).toBe(true)
        expect(d.x).toBeGreaterThanOrEqual(s.x)
        expect(d.x + d.w).toBeLessThanOrEqual(s.x + s.w)
      }
      for (const [i, d] of stack.entries()) {
        for (const e of stack.slice(i + 1)) {
          expect(d.x + d.w <= e.x || e.x + e.w <= d.x || d.y + d.h <= e.y || e.y + e.h <= d.y).toBe(
            true,
          )
        }
      }
    }

    const first = need(out.steps.find((s) => s.id === 'a'))
    const box = need(out.wide)
    expect(box.w).toBe(SHOW_GEO.stepW)
    expect(box.y + box.h).toBe(first.y + first.h)
    expect(out.triggers[0].x).toBe(box.x + box.w + SHOW_GEO.colGap)
    expect(out.triggers[0].x + out.triggers[0].w + SHOW_GEO.colGap).toBe(first.x)

    const plain = layout(doc([step('a'), resource('own')], [edge('own', 'a')]))
    expect(plain.wide).toBeNull()

    const flowOnly = layout(base(), FLOW)
    expect(flowOnly.docks).toEqual([])
    expect(flowOnly.triggers).toEqual([])
    expect(flowOnly.steps.find((s) => s.id === 'a')?.marks).toEqual({
      memory: false,
      files: 1,
      pause: false,
      executor: false,
    })
    expect(flowOnly.steps.find((s) => s.id === 'b')?.marks).toEqual({
      memory: true,
      files: 0,
      pause: false,
      executor: false,
    })
  })

  it('由插件派出执行者的步骤上沿骑小机器人：执行方式派得出才标，上方的停靠条从它顶上再起', () => {
    const reviewer: WorkflowNode = {
      id: 'b',
      type: 'wfNode',
      position: { x: 0, y: 0 },
      data: { prompt: 'b', preset: 'reviewer' },
    }
    const make = (mode: 'subagent' | 'team' | 'serial'): WorkflowDocument => ({
      ...doc([step('a'), reviewer, resource('spec')], [edge('a', 'b'), edge('spec', 'b')]),
      settings: { mode },
    })
    const on = layout(make('subagent'))
    const off = layout(make('serial'))
    const marks = (out: ShowLayout, id: string) => out.steps.find((s) => s.id === id)?.marks
    expect(marks(on, 'b')?.executor).toBe(true)
    expect(marks(layout(make('team')), 'b')?.executor).toBe(true)
    expect(marks(off, 'b')?.executor).toBe(false)
    expect(marks(on, 'a')?.executor).toBe(false)
    // 读的资源停在 b 上方：有小机器人时离卡片多出它冒出上沿的高。
    const gap = (out: ShowLayout): number => {
      const b = need(out.steps.find((s) => s.id === 'b'))
      const dock = need(out.docks.find((d) => d.node === 'spec'))
      return b.y - (dock.y + dock.h)
    }
    expect(gap(on) - gap(off)).toBe(SHOW_GEO.markRise)
  })

  it('开了微停的步骤右下角骑团子：记号里标出来，下面留出团子垂下去的地方', () => {
    const paused: WorkflowNode = {
      id: 'b',
      type: 'wfNode',
      position: { x: 0, y: 0 },
      data: { prompt: 'b', pauseAfter: true },
    }
    const out = layout(doc([step('a'), paused, step('c')], [edge('a', 'b'), edge('b', 'c')]), FLOW)
    expect(out.steps.find((s) => s.id === 'b')?.marks).toEqual({
      memory: false,
      files: 0,
      pause: true,
      executor: false,
    })
    expect(out.steps.find((s) => s.id === 'a')?.marks.pause).toBe(false)

    // 折成两排：从骑着团子的步骤往下换行的线，竖段再往右让开团子。
    const chain = (pauseB: boolean) =>
      doc(
        ['a', 'b', 'c', 'd'].map((id) => (id === 'b' && pauseB ? { ...paused } : step(id))),
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')],
      )
    const view = { w: 520, h: 900 }
    const xs = (d: WorkflowDocument): number[] => {
      const folded = layout(d, FLOW, view)
      const b = need(folded.steps.find((s) => s.id === 'b'))
      expect(need(folded.steps.find((s) => s.id === 'c')).y).toBeGreaterThan(b.y)
      const path = need(folded.lines.find((l) => l.id === 'b->c')).path
      return [...path.matchAll(/[ML]\s*(-?[\d.]+)/g)].map((m) => Number(m[1]) - (b.x + b.w))
    }
    expect(Math.max(...xs(chain(true)))).toBe(Math.max(...xs(chain(false))) + SHOW_GEO.pauseJog)
  })

  it('多排停靠窄宽码排与资源组拆开/合并开关', () => {
    const many = ['k1', 'kk2', 'kkkkkkkk3', 'kkkkk4', 'kkkkkkkkkkkkkk5']
    const stacked = layout(
      doc(
        [step('a'), ...many.map((id) => resource(id))],
        many.map((id) => edge(id, 'a')),
      ),
    )
    const a = stacked.steps[0]
    const ys = [...new Set(stacked.docks.map((d) => d.y))].sort((p, q) => q - p)
    const rows = ys.map((y) => stacked.docks.filter((d) => d.y === y).sort((p, q) => p.x - q.x))
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(row[0]?.x).toBe(a.x)
      expect(Math.max(...row.map((d) => d.x + d.w))).toBeLessThanOrEqual(a.x + a.w)
    }
    const heads = rows.map((r) => r[0]?.w ?? 0)
    expect(heads).toEqual([...heads].sort((x, y) => y - x))
    expect(stacked.bounds.y).toBeLessThanOrEqual(need(ys.at(-1)))

    const group = resource('kit', {
      items: [
        { kind: 'skill', value: 'debugging' },
        { kind: 'skill', value: 'verify' },
        { kind: 'file', value: 'notes.md' },
      ],
    })
    const gd = doc(
      [step('a'), step('b'), group],
      [edge('a', 'b'), edge('kit', 'a'), edge('kit', 'b')],
    )
    const split = layout(gd)
    expect(split.docks.map((d) => d.id).sort()).toEqual(['kit#0', 'kit#1', 'kit#2'])
    expect(split.links.filter((l) => l.step === 'b')).toHaveLength(3)
    expect(layout(gd, { ...ALL, split: false }).docks.map((d) => [d.id, d.item])).toEqual([
      ['kit', null],
    ])
  })

  it('悬停虚线按读写/更新方向与端点绘制', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), resource('out')],
        [
          edge('a', 'b'),
          edge('b', 'c'),
          edge('c', 'd'),
          edge('a', 'out'),
          edge('b', 'out'),
          { ...edge('c', 'out'), data: { update: true } },
          edge('out', 'd'),
        ],
      ),
    )
    expect(out.links.map((l) => `${l.step}|${l.access}`).sort()).toEqual([
      'b|produce',
      'c|update',
      'd|read',
    ])
    const ends = (path: string) => {
      const pts = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
        (m) => [Number(m[1]), Number(m[2])] as [number, number],
      )
      return { from: pts[0], to: need(pts.at(-1)) }
    }
    const near = (p: [number, number], box: { x: number; y: number; w: number; h: number }) =>
      p[0] >= box.x - 1 && p[0] <= box.x + box.w + 1 && Math.abs(p[1] - (box.y + box.h / 2)) < 1
    for (const link of out.links) {
      const { from, to } = ends(link.path)
      const dock = need(out.docks.find((d) => d.id === link.to))
      const s = need(out.steps.find((one) => one.id === link.step))
      if (link.access === 'produce') {
        expect(near(from, s)).toBe(true)
        expect(near(to, dock)).toBe(true)
      } else {
        expect(near(from, dock)).toBe(true)
        expect(near(to, s)).toBe(true)
      }
    }
  })

  it('交接说明/只管先后与条件小脸（markParts）', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d')],
        [
          { ...edge('a', 'b'), data: { handoff: { note: '  只看结论  ' } } },
          { ...edge('b', 'c'), data: { handoff: false } },
          { ...edge('c', 'd'), data: { handoff: { note: '   ' } } },
          edge('a', 'd'),
        ],
      ),
      FLOW,
    )
    const line = (id: string) => out.lines.find((l) => l.id === id) as ShowLayout['lines'][number]
    expect(line('a->b')).toMatchObject({ note: '只看结论', orderOnly: false })
    expect(line('b->c')).toMatchObject({ orderOnly: true })
    expect(line('b->c').note).toBeUndefined()
    expect(line('c->d').note).toBeUndefined()
    expect(line('a->b').chip).not.toBeNull()
    expect(line('b->c').chip).not.toBeNull()
    expect(line('a->d').chip).toBeNull()

    expect(markParts({ back: false, condition: 'pass' })).toEqual({ face: 'pass', fold: true })
    expect(markParts({ back: false, condition: 'fail' })).toEqual({ face: 'fail', fold: true })
    expect(markParts({ back: false, condition: '分数低于 80' })).toEqual({
      face: 'custom',
      fold: false,
    })
    expect(markParts({ back: false })).toEqual({ face: null, fold: false })
    expect(markParts({ back: true, condition: 'fail' }).fold).toBe(false)
    expect(markParts({ back: false, condition: 'pass', label: '复核' }).fold).toBe(false)
  })
})

describe('展示布局：Z 字折行', () => {
  const ids = 'abcdefghij'.split('')
  const chain = (extra: WorkflowEdge[] = [], more: WorkflowNode[] = []): WorkflowDocument =>
    doc(
      [...ids.map((id) => step(id)), ...more],
      [...ids.slice(1).map((id, i) => edge(ids[i], id)), ...extra],
    )
  const view: ShowView = { w: 900, h: 900 }
  const scaleOf = (out: ReturnType<typeof layout>) =>
    Math.min(1, view.w / out.bounds.w, view.h / out.bounds.h)
  const pitch = SHOW_GEO.stepW + SHOW_GEO.colGap
  const rowsOf = (out: ReturnType<typeof layout>) =>
    [...new Set(out.steps.map((s) => s.y))]
      .sort((p, q) => p - q)
      .map((y) => out.steps.filter((s) => s.y === y))
  const ysOf = (path: string) =>
    [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2]))
  const endsOf = (path: string): [[number, number], [number, number]] => {
    const pts = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
      (m) => [Number(m[1]), Number(m[2])] as [number, number],
    )
    return [pts[0], need(pts.at(-1))]
  }
  const near = (a: readonly number[], b: readonly number[]) => {
    expect(a[0]).toBeCloseTo(b[0], 0)
    expect(a[1]).toBeCloseTo(b[1], 0)
  }

  it('无视图尺寸单排，给定视图折行选最大缩放、排间不重叠且全流程/触发卡留第一排', () => {
    expect(rowsOf(layout(chain()))).toHaveLength(1)

    const out = layout(chain(), ALL, view)
    expect(out.perRow).toBeLessThan(ids.length)
    expect(scaleOf(out)).toBeGreaterThan(scaleOf(layout(chain())))
    const rows = rowsOf(out)
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) expect(row.map((s) => s.x)).toEqual(row.map((_, i) => i * pitch))
    expect(rows.flat().map((s) => s.id)).toEqual(ids)
    for (const [r, row] of rows.entries()) {
      const next = rows[r + 1]
      if (next)
        expect(Math.max(...row.map((s) => s.y + s.h)) + SHOW_GEO.rowGap).toBeLessThanOrEqual(
          Math.min(...next.map((s) => s.y)),
        )
    }

    const pinned = layout(
      chain(
        [],
        [
          resource('loose'),
          {
            id: 'cron',
            type: 'wfTrigger',
            position: { x: 0, y: 0 },
            data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 3600 } } },
          },
        ],
      ),
      ALL,
      { w: 300, h: 2000 },
    )
    expect(pinned.perRow).toBe(3)
    expect(pinned.wide?.x).toBe(0)
    expect(pinned.triggers[0]?.x).toBe(pitch)
    expect(pinned.triggers[0]?.w).toBe(SHOW_GEO.triggerW)
    expect(pinned.steps.find((s) => s.id === 'a')?.x).toBe(
      pitch + SHOW_GEO.triggerW + SHOW_GEO.colGap,
    )
  })

  it('换排断线与跨排回边：head/tail/grow/retract 首尾相接，中段从两排之间穿过', () => {
    const out = layout(chain([edge('j', 'a', 'fail')]), ALL, view)
    const rows = rowsOf(out)
    const bottom0 = Math.max(...rows[0].map((s) => s.y + s.h))
    const top1 = Math.min(...rows[1].map((s) => s.y))
    const last0 = need(rows[0].at(-1))
    const first1 = rows[1][0]
    const wrap = need(out.lines.find((l) => l.source === last0.id && l.target === first1.id))
    const cut = need(wrap.cut)
    expect(cut).toBeTruthy()
    expect(ysOf(wrap.path).some((y) => y > bottom0 && y < top1)).toBe(true)
    near(endsOf(cut.head)[0], [last0.x + last0.w, last0.y + last0.h / 2])
    near(endsOf(cut.tail)[1], [first1.x, first1.y + first1.h / 2])
    near(endsOf(cut.head)[1], cut.from)
    near(endsOf(cut.tail)[0], cut.to)
    near(endsOf(wrap.drawn)[0], [last0.x + last0.w - SHOW_GEO.leadIn, last0.y + last0.h / 2])
    expect(wrap.drawn.endsWith(wrap.path.slice(1))).toBe(true)

    const [reversedTail = '', head = ''] = cut.retract.split(' M')
    near(endsOf(reversedTail)[0], [first1.x, first1.y + first1.h / 2])
    near(endsOf(`M${head}`)[0], [last0.x + last0.w, last0.y + last0.h / 2])

    const a = endsOf(cut.grow[0])
    const b = endsOf(cut.grow[1])
    expect(Math.hypot(a[0][0] - cut.from[0], a[0][1] - cut.from[1])).toBeCloseTo(2, 0)
    expect(Math.hypot(b[0][0] - cut.to[0], b[0][1] - cut.to[1])).toBeCloseTo(2, 0)
    expect(Math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1])).toBeCloseTo(2, 0)

    const back = need(out.lines.find((l) => l.back))
    expect(back.cut).not.toBeNull()
    expect(back.chip?.y).toBeLessThan(Math.min(...need(rows.at(-1)).map((s) => s.y)))
  })

  it('往右跨排不断线，每排长度在均分 ±1 挑断线最少且不缩小', () => {
    const eight = 'abcdefgh'.split('')
    const d = doc(
      eight.map((id) => step(id)),
      [...eight.slice(1).map((id, i) => edge(eight[i], id)), edge('b', 'f')],
    )
    const wide = layout(d, ALL, { w: 1200, h: 900 })
    expect(rowsOf(wide).map((r) => r.length)).toEqual([3, 5])
    expect(wide.lines.find((l) => l.source === 'b' && l.target === 'f')?.cut).toBeNull()
    expect(wide.lines.filter((l) => l.cut !== null).map((l) => l.source)).toEqual(['c'])
    expect(rowsOf(layout(d, ALL, { w: 1000, h: 900 })).map((r) => r.length)).toEqual([4, 4])
  })
})

describe('展台、断线标签避让、排一列与缓存', () => {
  const board = (id: string, width: number, height: number): WorkflowNode =>
    resource(id, { items: [{ kind: 'file', value: `${id}.md` }], view: { width, height } })

  it('展台位置、折行缩放、回落停靠与写看板虚线起止点', () => {
    const out = layout(
      doc(
        [step('a'), step('b'), step('c'), step('d'), board('x', 200, 100), board('y', 100, 160)],
        [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('a', 'x'), edge('c', 'y')],
      ),
    )
    expect(out.boards.map((b) => b.id)).toEqual(['x', 'y'])
    expect(out.boards[0].y).toBe(out.boards[1].y)
    expect(out.boards[0].y).toBeGreaterThan(Math.max(...out.steps.map((s) => s.y + s.h)))

    const narrow = layout(
      doc(
        [step('a'), board('p', 500, 300), board('q', 500, 300), board('r', 1200, 600)],
        [edge('a', 'p'), edge('a', 'q'), edge('a', 'r')],
      ),
    )
    expect(narrow.boards[1].y).toBeGreaterThan(narrow.boards[0].y)
    expect(narrow.boards[2].scale).toBeCloseTo(SHOW_GEO.stageMinW / 1200)

    expect(
      layout(doc([step('a'), board('x', 200, 100)], [edge('a', 'x')]), {
        types: ['resource'],
        desc: false,
        split: true,
      }).docks.map((d) => d.id),
    ).toEqual(['x'])

    const withGap = layout(
      doc([step('a'), resource('f'), board('x', 200, 100)], [edge('a', 'f'), edge('a', 'x')]),
    )
    const a = withGap.steps[0]
    const f = need(withGap.docks.find((d) => d.node === 'f'))
    const linkPath = need(withGap.links.find((l) => l.access === 'board')).path
    const mStart = need(linkPath.match(/^M([-\d.]+),([-\d.]+)/u))
    const mEnd = need(linkPath.match(/([-\d.]+),([-\d.]+)$/u))
    expect(Number(mStart[2])).toBe(a.y + a.h)
    expect(
      Number(mStart[1]) < f.x - SHOW_GEO.boardLinkPad ||
        Number(mStart[1]) > f.x + f.w + SHOW_GEO.boardLinkPad,
    ).toBe(true)

    const clearDoc = doc([step('a'), board('x', 200, 100)], [edge('a', 'x')])
    const clear = showLayout(clearDoc, analyzeGraph(clearDoc), ALL, dockWidth, undefined, 'clear')
    const clearEnd = need(
      need(clear.links.find((l) => l.access === 'board')).path.match(/([-\d.]+),([-\d.]+)$/u),
    )
    expect(Number(clearEnd[2])).toBe(clear.boards[0].y - SHOW_GEO.boardFrameOut)
    expect(Number(mEnd[2])).toBe(withGap.boards[0].y)
  })

  it('cutEnds 避让挡路图标，packColumn 保序挤开', () => {
    const plan = {
      s: { x: 0, y: 0, w: 168, h: 40 },
      t: { x: 0, y: 200, w: 168, h: 40 },
      outX: 180,
      inX: -12,
      down: true,
      chipW: 76,
    }
    const cat = { x: 109, y: 40, w: 46, h: 16 }
    const folded = cutEnds({ ...plan, fold: true }, [cat])
    expect(folded.chip?.[0]).toBe(plan.outX)
    expect((folded.chip?.[1] ?? 0) - 11).toBeGreaterThanOrEqual(cat.y + cat.h)
    const open = cutEnds({ ...plan, fold: false }, [cat])
    expect(open.chip?.[0]).not.toBe(plan.outX)
    expect(Math.abs((open.chip?.[0] ?? 0) - plan.outX)).toBeLessThan(plan.chipW / 2)

    expect(packColumn([0, 100], [50])).toEqual([0, 100])
    expect(packColumn([0, 0], [50])).toEqual([-25, 25])
    expect(packColumn([0, 0, 0], [10, 10])).toEqual([-10, 0, 10])
  })

  it('cachedShowLayout：相同输入命中同一引用，任一参数变化即重算', () => {
    const d = doc([step('a'), step('b'), resource('r')], [edge('a', 'b'), edge('a', 'r')])
    const analysis = analyzeGraph(d)
    const view: ShowView = { w: 1200, h: 800 }
    const first = cachedShowLayout({
      doc: d,
      analysis,
      pick: ALL,
      dockWidth,
      view,
      look: 'card',
      memories: undefined,
      answers: undefined,
    })
    expect(
      cachedShowLayout({
        doc: d,
        analysis,
        pick: { types: [...ALL.types], desc: ALL.desc, split: ALL.split },
        dockWidth,
        view: { w: 1200, h: 800 },
        look: 'card',
        memories: undefined,
        answers: undefined,
      }),
    ).toBe(first)
    expect(
      cachedShowLayout({
        doc: d,
        analysis,
        pick: FLOW,
        dockWidth,
        view,
        look: 'card',
        memories: undefined,
        answers: undefined,
      }),
    ).not.toBe(first)
    expect(
      cachedShowLayout({
        doc: d,
        analysis,
        pick: ALL,
        dockWidth,
        view: { w: 800, h: 600 },
        look: 'card',
        memories: undefined,
        answers: undefined,
      }),
    ).not.toBe(first)
    expect(
      cachedShowLayout({
        doc: d,
        analysis,
        pick: ALL,
        dockWidth,
        view,
        look: 'clear',
        memories: undefined,
        answers: undefined,
      }),
    ).not.toBe(first)
    expect(
      cachedShowLayout({
        doc: d,
        analysis,
        pick: ALL,
        dockWidth,
        view,
        look: 'card',
        memories: undefined,
        answers: { a: { value: 'ok' } as never },
      }),
    ).not.toBe(first)
  })
})

describe('展示布局：触发卡一列与顶带', () => {
  const trigger = (id: string): WorkflowNode => ({
    id,
    type: 'wfTrigger',
    position: { x: 0, y: 0 },
    data: { source: { kind: 'schedule', schedule: { kind: 'every', seconds: 3600 } } },
  })
  const triggers = (n: number) => Array.from({ length: n }, (_, i) => trigger(`t${i}`))
  const line = (more: WorkflowNode[] = [], extra: WorkflowEdge[] = []) =>
    doc([step('a'), step('b'), step('c'), ...more], [edge('a', 'b'), edge('b', 'c'), ...extra])
  /** 第一步上方叠一摞读的资料（名字长，一条一排），骨架就高了。 */
  const reads = (n: number) => Array.from({ length: n }, (_, i) => resource(`longresource${i}`))
  const readEdges = (n: number) => reads(n).map((r) => edge(r.id, 'a'))
  const flowTop = (out: ShowLayout) =>
    Math.min(
      ...[...out.steps, ...out.docks].map((box) => box.y),
      ...out.lines.map((l) => laneOf(l.path)),
    )
  const overlap = (p: { x: number; y: number; w: number; h: number }, q: typeof p) =>
    p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h

  it('骨架矮时 4 张以内照旧在第一步左边一列，各自连线', () => {
    const out = layout(line(triggers(4)))
    const first = out.steps[0]
    expect(out.triggerBand).toBeNull()
    expect(out.triggers).toHaveLength(4)
    for (const box of out.triggers) {
      expect(box.x + box.w + SHOW_GEO.colGap).toBe(first.x)
      expect(box.feed).not.toBe('')
    }
    // 围着第一步的中线
    const top = out.triggers[0].y
    const bottom = need(out.triggers.at(-1)).y + SHOW_GEO.triggerH
    expect((top + bottom) / 2).toBeCloseTo(center(first), 5)
  })

  it('再多就排到流程上方：带宽跟流程、一根线落到入口、不压流程', () => {
    const out = layout(line(triggers(5)))
    const band = need(out.triggerBand)
    expect(band).not.toBeNull()
    expect(out.triggers.every((box) => box.feed === '')).toBe(true)
    // 骨架里不再给触发卡留位置：第一步还在最左边
    expect(out.steps[0].x).toBe(0)
    // 三步宽的流程放得下三列：5 张排成 3 + 2
    expect(new Set(out.triggers.map((box) => box.y)).size).toBe(2)
    expect(new Set(out.triggers.map((box) => box.x)).size).toBe(3)
    for (const [i, box] of out.triggers.entries()) {
      expect(box.x).toBeGreaterThanOrEqual(band.box.x)
      expect(box.x + box.w).toBeLessThanOrEqual(band.box.x + band.box.w)
      expect(box.y).toBeGreaterThanOrEqual(band.box.y)
      expect(box.y + box.h).toBeLessThanOrEqual(band.box.y + band.box.h)
      for (const other of out.triggers.slice(i + 1)) expect(overlap(box, other)).toBe(false)
    }
    expect(band.box.x + band.box.w).toBeLessThanOrEqual(need(out.steps.at(-1)).x + SHOW_GEO.stepW)
    expect(band.box.y + band.box.h + SHOW_GEO.bandOff).toBeLessThanOrEqual(flowTop(out))
    // 线从框底落下，停在入口左边
    const entry = out.entries[0]
    const pts = [...band.feed.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ])
    expect(pts[0][1]).toBe(band.box.y + band.box.h)
    expect(pts.at(-1)).toEqual([entry.x - 5, entry.y])
    // 整张图的范围包住框（连同框顶的小字）
    expect(out.bounds.y).toBeLessThanOrEqual(band.box.y - 8)
  })

  it('骨架本身够高时多几张也留在左边，整列在骨架上下沿之间、不加高度', () => {
    const tall = layout(line([...reads(7), ...triggers(5)], readEdges(7)))
    expect(tall.triggerBand).toBeNull()
    const top = Math.min(...tall.docks.map((d) => d.y), ...tall.steps.map((s) => s.y))
    const bottom = Math.max(...tall.steps.map((s) => s.y + s.h))
    expect(tall.triggers[0].y).toBeGreaterThanOrEqual(top)
    expect(need(tall.triggers.at(-1)).y + SHOW_GEO.triggerH).toBeLessThanOrEqual(bottom)

    // 比骨架还高就上去
    const more = layout(line([...reads(7), ...triggers(8)], readEdges(7)))
    expect(more.triggerBand).not.toBeNull()
    expect(need(more.triggerBand).box.y + need(more.triggerBand).box.h).toBeLessThan(
      Math.min(...more.docks.map((d) => d.y)),
    )
  })

  it('有「全流程」框时，落下的线走在框和第一步之间，带子压在框上方', () => {
    const out = layout(line([resource('loose'), ...triggers(6)]))
    const wide = need(out.wide)
    const band = need(out.triggerBand)
    const first = out.steps[0]
    const dropX = Number(/^M(-?[\d.]+)/.exec(band.feed)?.[1])
    expect(dropX).toBeGreaterThan(wide.x + wide.w)
    expect(dropX).toBeLessThan(first.x)
    expect(band.box.y + band.box.h).toBeLessThan(wide.y - 8)
  })
})
