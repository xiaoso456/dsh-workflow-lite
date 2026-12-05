/**
 * 画布展示进计划：写它的步骤的任务描述里交代卡片看得到多少、展示约束（不钉具体文案）；
 * 读它的步骤、关了适配、导出成 skill（通用口径）都不提。另有工具 `display` 参数落成 `view` 的规则与看板版式。
 */
import { describe, expect, it } from 'vitest'
import { BOARD_STYLE } from '../../src/host/boardSkill.ts'
import { boardCardRoom, usesBoardTheme } from '../../src/shared/board.ts'
import { buildFullText, buildTaskTexts, type SkillPlan } from '../../src/shared/compile.ts'
import {
  applyDisplay,
  type Display,
  displayBrief,
  displayKindOf,
  displayOf,
  galleryGrid,
  galleryLayout,
  galleryTracks,
  ratioText,
  VIEW_SIZES,
} from '../../src/shared/display.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { makeEdgeId } from '../../src/shared/model.ts'
import {
  NODE_TYPE,
  type PlanFacts,
  RESOURCE_TYPE,
  type ResourceData,
  type WorkflowDocument,
  type WorkflowEdge,
} from '../../src/shared/types.ts'

function edge(source: string, target: string): WorkflowEdge {
  return { id: makeEdgeId(source, target), source, target, sourceHandle: null, targetHandle: null }
}

function doc(data: ResourceData): WorkflowDocument {
  return {
    nodes: [
      { id: 'board', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: '出看板。' } },
      { id: 'report', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt: '写报告。' } },
      { id: 'res-board', type: RESOURCE_TYPE, position: { x: 0, y: 0 }, data },
    ],
    edges: [edge('board', 'report'), edge('board', 'res-board'), edge('res-board', 'report')],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

function facts(document: WorkflowDocument): PlanFacts {
  const payloadPaths = new Map(['board', 'report'].map((id) => [id, `C:\\p\\${id}.md`]))
  return { name: 'demo', document, payloadPaths }
}

function tasks(document: WorkflowDocument, skill?: SkillPlan): Map<string, string> {
  return buildTaskTexts(
    facts(document),
    analyzeGraph(document),
    skill === undefined ? {} : { skill },
  )
}

const html = (view: ResourceData['view']): ResourceData => ({
  items: [{ kind: 'file', value: 'dashboard.html' }],
  ...(view === undefined ? {} : { view }),
})

describe('任务描述里的画布展示', () => {
  it('只有写它的步骤带画布展示；读步骤、未开启、adapt:false、导出 skill 都不提', () => {
    const shown = tasks(doc(html({ width: 480, height: 300, zoom: 50 })))
    const board = shown.get('board') ?? ''
    expect(board).toContain('**画布展示**：')
    expect(board).toContain('480×300')
    expect(board).toContain('`workflow-board`')
    expect(board).toContain('data-board="card"')
    expect(board).toContain('--board-*')
    expect(board).toContain('`data-drop`')
    expect(board).not.toContain('--k')
    expect(shown.get('report')).not.toContain('画布展示')

    expect(tasks(doc(html(undefined))).get('board')).not.toContain('画布展示')
    expect(tasks(doc(html({ width: 480, height: 300, adapt: false }))).get('board')).not.toContain(
      '画布展示',
    )

    const skill: SkillPlan = { bundled: new Set(), needs: [], absolute: [] }
    expect(
      [...tasks(doc(html({ width: 480, height: 300 })), skill).values()].join('\n'),
    ).not.toContain('画布')

    const multi = tasks(
      doc({
        items: [
          { kind: 'file', value: 'rounds.jsonl' },
          { kind: 'file', value: 'dashboard.html' },
        ],
        view: { item: 1, width: 480, height: 300 },
      }),
    ).get('board')
    expect(multi).toMatch(/\*\*画布展示\*\*（`[^`]*dashboard\.html`）：/u)
  })

  it.each([
    {
      name: 'html 缺省尺寸',
      data: html({ width: 480, height: 300 }),
      tokens: ['480×300'],
      absent: [],
    },
    {
      name: 'html 小卡',
      data: html({ width: 208, height: 128 }),
      tokens: ['.main'],
      absent: [],
    },
    {
      name: 'image 原大',
      data: {
        items: [{ kind: 'file' as const, value: 'latency.png' }],
        view: { width: 360, height: 240 },
      },
      tokens: ['720×480', '20 px'],
      absent: [],
    },
    {
      name: 'log 自动末尾与过滤',
      data: {
        items: [{ kind: 'file' as const, value: 'logs/train.log' }],
        view: { width: 320, height: 192, lines: { filter: { pattern: 'loss=' } } },
      },
      tokens: ['INFO / WARN / ERROR', '`loss=`'],
      absent: ['只露出开头'],
    },
    {
      name: 'log/code 开头模式',
      data: {
        items: [{ kind: 'file' as const, value: 'conf.yaml' }],
        view: { width: 320, height: 192 },
      },
      tokens: ['开头'],
      absent: [],
    },
    {
      name: 'csv 表格',
      data: {
        items: [{ kind: 'file' as const, value: 'metrics.csv' }],
        view: { width: 448, height: 256 },
      },
      tokens: ['448 px', '表格'],
      absent: [],
    },
    {
      name: 'folder 图墙与匹配',
      data: {
        items: [{ kind: 'folder' as const, value: 'shots/' }],
        view: { width: 320, height: 216, gallery: { match: '*.png' } },
      },
      tokens: ['`*.png`'],
      absent: [],
    },
  ])('$name：带出关键参数与约束', ({ data, tokens, absent }) => {
    const text = tasks(doc(data)).get('board') ?? ''
    for (const token of tokens) expect(text).toContain(token)
    for (const token of absent) expect(text).not.toContain(token)
  })

  it('整卷版：写它的资源下面挂一条画布展示', () => {
    const document = doc(html({ width: 480, height: 300 }))
    const full = buildFullText(facts(document), analyzeGraph(document))
    expect(full).toMatch(/- `res-board`：文件：`[^`]*dashboard\.html`\n {2}- \*\*画布展示\*\*：/u)
  })
})

describe('卡片里看得到多少', () => {
  const base: Display = {
    item: 0,
    kind: 'html',
    width: 480,
    height: 300,
    zoom: 50,
    fit: 'contain',
    adapt: true,
    hideTitle: false,
    lines: {},
    table: {},
    gallery: {},
  }

  it('网页按大小、图片报比例/原大像素、文字报行数', () => {
    expect(displayBrief(base)).toEqual({
      kind: 'html',
      layoutWidth: 480,
      firstScreen: 300,
      room: { columns: 2, small: false, width: 209, height: 248, stats: 9, list: 12, bars: 11 },
    })
    expect(displayBrief({ ...base, kind: 'image', width: 360, height: 240, zoom: 100 })).toEqual({
      kind: 'image',
      ratio: '3:2',
      fit: 'contain',
      width: 360,
      height: 240,
    })
    expect(
      displayBrief({ ...base, kind: 'image', width: 360, height: 240, zoom: 50, fit: 'actual' }),
    ).toMatchObject({ visible: { width: 720, height: 480 } })
    expect(displayBrief({ ...base, kind: 'markdown', height: 260, zoom: 100 })).toEqual({
      kind: 'markdown',
      lines: 12,
    })
  })

  it('图墙与自适应排版：全尺寸 × 张数不留空格，小卡无大格，5 张起有大格', () => {
    expect(displayKindOf({ kind: 'folder', value: 'out/shots' })).toBe('gallery')
    expect(displayKindOf({ kind: 'folder', value: ' ' })).toBeNull()
    expect(
      displayOf({ items: [{ kind: 'folder', value: 'shots' }], view: { width: 320, height: 216 } }),
    ).toMatchObject({ kind: 'gallery', fit: 'cover' })
    expect(
      displayBrief({ ...base, kind: 'gallery', width: 320, height: 216, zoom: 100, fit: 'cover' }),
    ).toEqual({ kind: 'gallery', tiles: 9, hero: { width: 159, height: 143 }, fit: 'cover' })
    expect(galleryGrid(208, 136)).toMatchObject({ columns: 2, rows: 1, hero: false, slots: 2 })
    expect(galleryGrid(448, 296)).toMatchObject({ columns: 5, rows: 3, hero: true, slots: 12 })

    expect(galleryLayout(448, 296, 3)).toMatchObject({
      columns: 2,
      rows: 2,
      hero: false,
      spans: [2],
    })
    expect(galleryLayout(448, 296, 7)).toMatchObject({
      columns: 4,
      rows: 3,
      hero: true,
      spans: [2, 2],
    })
    expect(galleryLayout(320, 216, 30)).toMatchObject({ hero: true, slots: 9, spans: [] })

    for (const [w, h] of [
      [208, 136],
      [320, 216],
      [448, 296],
      [600, 200],
    ]) {
      for (let n = 1; n <= 30; n += 1) {
        const l = galleryLayout(w, h, n)
        const cells =
          Math.min(n, l.slots) + l.spans.reduce((a, b) => a + b - 1, 0) + (l.hero ? 3 : 0)
        expect(cells, `${w}×${h} ${n}`).toBe(l.columns * l.rows)
      }
    }
  })

  it('图墙模式设置：固定网格、禁用 hero、胶片与单张', () => {
    expect(galleryGrid(448, 296, { grid: { columns: 3, rows: 2 } })).toMatchObject({
      columns: 3,
      rows: 2,
      hero: true,
      slots: 3,
    })
    expect(galleryLayout(448, 296, 2, { grid: { columns: 4, rows: 2 } })).toMatchObject({
      columns: 4,
      rows: 2,
      spans: [],
    })
    for (let n = 1; n <= 20; n += 1) {
      expect(galleryLayout(448, 296, n, { hero: false }).hero).toBe(false)
    }
    const strip = galleryGrid(448, 296, { layout: 'strip' })
    expect(strip).toMatchObject({ rows: 2, hero: true, strip: 65 })
    expect(strip.heroSpan).toEqual({ columns: strip.columns, rows: 1 })
    expect(
      galleryLayout(448, 296, 3, { layout: 'strip', grid: { columns: 4, rows: 2 } }),
    ).toMatchObject({
      columns: 2,
      slots: 3,
    })
    expect(galleryTracks(strip).rows).toBe('minmax(0, 1fr) 65px')
    expect(galleryGrid(448, 296, { layout: 'single' })).toMatchObject({ slots: 1, hero: true })

    const shown = {
      ...base,
      kind: 'gallery' as const,
      width: 448,
      height: 296,
      zoom: 100,
      fit: 'cover' as const,
    }
    expect(displayBrief({ ...shown, gallery: { layout: 'strip' } })).toMatchObject({
      tiles: strip.slots,
      hero: { width: 448, height: 228 },
    })
    expect(displayBrief({ ...shown, gallery: { layout: 'single' } })).toMatchObject({
      tiles: 1,
      hero: { width: 448, height: 296 },
    })
  })

  it('比例文本：常见比例近似与小数兜底', () => {
    expect(ratioText(480, 300)).toBe('16:10')
    expect(ratioText(560, 372)).toBe('3:2')
    expect(ratioText(240, 400)).toBe('1:1.67')
    expect(ratioText(1000, 300)).toBe('3.33:1')
  })
})

describe('看板版式与主题检测', () => {
  it('预设档位与竖长卡布局', () => {
    const [s, m, l] = (['s', 'm', 'l'] as const).map((size) => {
      const [w, h] = VIEW_SIZES.html[size]
      return boardCardRoom(w, h)
    })
    expect(s).toMatchObject({ small: true, columns: 1 })
    expect(m).toMatchObject({ small: false, columns: 2, stats: 4 })
    expect(l).toMatchObject({ small: false, columns: 2 })
    expect(l.stats).toBeGreaterThan(m.stats)
    expect(boardCardRoom(224, 320)).toMatchObject({ small: false, columns: 1, width: 200 })
  })

  it('usesBoardTheme 区分真正使用的 --board-* 与纯颜色/纯文本', () => {
    expect(usesBoardTheme(BOARD_STYLE)).toBe(true)
    expect(usesBoardTheme('<style>body{color:var( --board-text, #222)}</style>')).toBe(true)
    expect(usesBoardTheme('<style>body{background:#fff;color:#222}</style>')).toBe(false)
    expect(usesBoardTheme('<p>主题变量叫 --board-bg</p>')).toBe(false)
  })
})

describe('工具的 display 落成 view', () => {
  const items = [
    { kind: 'file' as const, value: 'rounds.jsonl' },
    { kind: 'file' as const, value: 'dashboard.html' },
  ]

  it('新建、增量更新、换项重置、夹限与外观/标题清理', () => {
    expect(applyDisplay({ items: [{ kind: 'file', value: 'a.html' }] }, {})).toEqual({
      view: { width: 320, height: 176 },
    })
    expect(applyDisplay({ items }, { item: 1, size: 'l' })).toEqual({
      view: { item: 1, width: 448, height: 256 },
    })

    const data: ResourceData = { items, view: { item: 1, width: 600, height: 400, zoom: 75 } }
    expect(applyDisplay(data, { adapt: false })).toEqual({
      view: { item: 1, width: 600, height: 400, zoom: 75, adapt: false },
    })
    expect(applyDisplay(data, { item: 0 })).toEqual({ view: { item: 0, width: 320, height: 192 } })
    expect(applyDisplay(data, { show: false })).toEqual({ view: undefined })
    const huge = applyDisplay(data, { width: 99999 })
    expect('view' in huge && displayOf({ ...data, view: huge.view })?.width).toBe(1600)

    const log: ResourceData = {
      items: [{ kind: 'file', value: 'run.log' }],
      view: { width: 320, height: 192, lines: { from: 'start' } },
    }
    const filtered = applyDisplay(log, { lines: { filter: 'ERROR', context: 2 } })
    expect(filtered).toEqual({
      view: {
        width: 320,
        height: 192,
        lines: { from: 'start', filter: { pattern: 'ERROR', context: 2 } },
      },
    })
    const regex = applyDisplay(
      { ...log, view: 'view' in filtered ? filtered.view : undefined },
      { lines: { regex: true } },
    )
    expect(regex).toEqual({
      view: {
        width: 320,
        height: 192,
        lines: { from: 'start', filter: { pattern: 'ERROR', regex: true, context: 2 } },
      },
    })
    expect(
      applyDisplay(
        { ...log, view: 'view' in regex ? regex.view : undefined },
        { lines: { filter: '' } },
      ),
    ).toEqual({
      view: { width: 320, height: 192, lines: { from: 'start' } },
    })

    const csv: ResourceData = { items: [{ kind: 'file', value: 'metrics.csv' }] }
    const sorted = applyDisplay(csv, {
      table: { sort: 'score', desc: true, bars: true, hide: ['note'] },
    })
    expect(sorted).toEqual({
      view: {
        width: 320,
        height: 192,
        table: { hide: ['note'], bars: true, sort: { column: 'score', desc: true } },
      },
    })
    expect(
      applyDisplay(
        { ...csv, view: 'view' in sorted ? sorted.view : undefined },
        { table: { sort: '', bars: false, hide: [] } },
      ),
    ).toEqual({
      view: { width: 320, height: 192 },
    })

    const folder: ResourceData = { items: [{ kind: 'folder', value: 'shots/' }] }
    const wall = applyDisplay(folder, {
      folder: { layout: 'strip', order: 'name', match: '*.png' },
    })
    expect(wall).toEqual({
      view: {
        width: 320,
        height: 216,
        gallery: { layout: 'strip', order: 'name', match: '*.png' },
      },
    })
    expect(
      applyDisplay(
        { ...folder, view: 'view' in wall ? wall.view : undefined },
        { folder: { layout: 'wall', order: 'newest', match: '' } },
      ),
    ).toEqual({ view: { width: 320, height: 216 } })

    const image: ResourceData = { items: [{ kind: 'file', value: 'poster.png' }] }
    const look = applyDisplay(image, { look: 'bare', hideTitle: true })
    expect(look).toEqual({ view: { width: 320, height: 216, look: 'bare', hideTitle: true } })
    expect(
      applyDisplay(
        { ...image, view: 'view' in look ? look.view : undefined },
        { look: 'auto', hideTitle: false },
      ),
    ).toEqual({ view: { width: 320, height: 216 } })
  })

  it('非法种类、坏正则、无展示项、越界 item 与记忆卡均报错', () => {
    const log: ResourceData = { items: [{ kind: 'file', value: 'run.log' }] }
    const cases: Array<[ResourceData, Parameters<typeof applyDisplay>[1]]> = [
      [log, { table: { sort: 'a' } }],
      [log, { folder: { layout: 'strip' } }],
      [log, { lines: { filter: '(', regex: true } }],
      [log, { lines: { regex: true } }],
      [{ items: [{ kind: 'file', value: 'metrics.csv' }] }, { lines: { from: 'end' } }],
      [{ items: [{ kind: 'file', value: 'main.ts' }] }, { lines: { from: 'end' } }],
      [{ items: [{ kind: 'url', value: 'https://x.dev' }] }, {}],
      [{ items }, { item: 5 }],
      [{ items: [], preset: { kind: 'memory', memory: 'm', type: 'step' } }, { size: 'm' }],
    ]
    for (const [d, patch] of cases) expect(applyDisplay(d, patch)).toHaveProperty('error')
  })
})
