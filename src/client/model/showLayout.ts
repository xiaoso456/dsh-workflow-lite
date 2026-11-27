/**
 * dsh-workflow-lite — 展示模式的布局：步骤排成骨架，其余的停在步骤上下，看板在流程下面摆成一排展台。
 *
 * - 骨架：列按执行先后（回边不算，即执行批次），同一列按编辑画布上的上下顺序排；每一步尽量和它的前置齐平
 *   （直线最多），同一列里放不下时按顺序上下让开，挪动的总量最小。不存盘、每次现算。
 * - 停靠：读的停在步骤上方（执行前提问、只被读的资料、步骤记忆），写的停在下方；几步都用的停在第一个用它的步骤上，
 *   其余步骤悬停时连一条虚线过去。整个工作流都用的（工作流记忆、一条线都没连的资料）停在第一步上方，带「全流程」。
 *   停靠条宽度随名字，像码货一样码成几排（{@link packRows}）：宽的挨着步骤、靠左，一排不超过步骤宽。
 *   一个资源里有好几项时，缺省拆成一项一条（{@link ShowPick.split}）。
 * - 展台：看板按写它的步骤的先后排，保留编辑时的大小与相对大小，整排用同一个倍数放大；只有一排又比骨架窄时
 *   放大到骨架宽（最多 {@link SHOW_GEO.boardMaxScale} 倍），太宽才折行。
 * - 藏起来的类型在步骤上留记号：带着记忆、写了几个文件。
 *
 * 纯函数，不碰界面；坐标是画布坐标（缩放 100% 时的像素）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showLayout
 */

import { type Display, displayFootprint, displayOf } from '../../shared/display.ts'
import { edgeWhen, type GraphAnalysis } from '../../shared/graph.ts'
import { idKey, isInput, isResource, isStep, isTrigger } from '../../shared/model.ts'
import { edgeKind, nodeIndex, resourceGraph } from '../../shared/resources.ts'
import type { StepNode, WorkflowDocument, WorkflowNode } from '../../shared/types.ts'
import { DISPLAY_HEAD } from './display.ts'
import { packRows } from './packRows.ts'
import {
  CHIP_H,
  type ChipBox,
  chipWidth,
  type Lane,
  type LaneAsk,
  laneUp,
  placeChip,
} from './showLanes.ts'
import { type WhenKind, whenKind } from './whenKind.ts'

// ─────────────────────────────────────────────────────────────
// 显示哪些类型
// ─────────────────────────────────────────────────────────────

/** 展示模式里能开关的类型（步骤一直显示）。 */
export const SHOW_TYPES = ['resource', 'board', 'input', 'memory', 'trigger'] as const
export type ShowType = (typeof SHOW_TYPES)[number]

/** 展示模式显示什么：哪些类型、步骤卡上带不带一行说明、资源组拆不拆开。 */
export interface ShowPick {
  types: readonly ShowType[]
  desc: boolean
  /** 一个资源里有好几项时一项停一条（关掉 = 整个资源一条）。 */
  split: boolean
}

// ─────────────────────────────────────────────────────────────
// 尺寸
// ─────────────────────────────────────────────────────────────

export const SHOW_GEO = {
  stepW: 216,
  stepH: 48,
  /** 「步骤说明」开着时步骤卡多出来的一行。 */
  descH: 20,
  colGap: 112,
  laneGap: 36,
  dockH: 26,
  /** 停靠条之间（左右、上下）的缝。 */
  dockGap: 4,
  /** 停靠条与步骤卡之间的空（让得开步骤的选中环）。 */
  dockOff: 6,
  /** 停靠条最窄多宽（名字很短时）。 */
  dockMinW: 52,
  /** 「全流程」那一框（只在第一步上方）：和步骤自己的停靠条隔多远、框的内边距、框顶留给「全流程」几个字的高。 */
  groupGap: 10,
  groupPad: 6,
  groupTop: 14,
  /** 入口小圆圈在步骤左边多远（圆心）。 */
  entry: 52,
  /** 触发卡：和步骤卡一样宽，标题行下面一行写怎么触发。 */
  triggerW: 216,
  triggerH: 68,
  triggerGap: 12,
  /** 回边在骨架上方多高处横过去，几条回边之间再错开多少。 */
  loopGap: 30,
  loopStep: 14,
  /** 回边在目标左边多远处落下（前一列的空隙里，避开流程线的竖段）。 */
  loopDrop: 34,
  /** 展台离骨架多远、看板之间多宽、看板标题行多高（和编辑画布的展示卡同一行，不随看板放大）。 */
  stageGap: 72,
  boardGap: 32,
  capH: DISPLAY_HEAD,
  /** 看板最多放大到编辑时尺寸的几倍（再大图片发糊）。 */
  boardMaxScale: 1.6,
  /** 展台一排比骨架宽、又超过这么宽才折行。 */
  stageWrap: 1280,
  /** 线拐弯的圆角。 */
  radius: 10,
} as const

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

// ─────────────────────────────────────────────────────────────
// 结果
// ─────────────────────────────────────────────────────────────

/** 藏起来的类型在步骤上留的记号。 */
export interface ShowMarks {
  /** 带着记忆（记忆没显示时）。 */
  memory: boolean
  /** 写了几个没显示出来的文件（资源、看板都没显示时）。 */
  files: number
}

export interface ShowStep extends Box {
  id: string
  column: number
  /** 没有前置（回边不算）：左边挂一个入口。 */
  entry: boolean
  marks: ShowMarks
}

export type DockKind = 'input' | 'resource' | 'memory'

export interface ShowDock extends Box {
  /** 这一条的 id：整个资源一条时就是节点 id，拆开的是 `节点 id#第几项`。 */
  id: string
  /** 它是哪张卡（节点 id）。 */
  node: string
  /** 拆开时是资源里的第几项；整个资源一条是 `null`。 */
  item: number | null
  kind: DockKind
  /** 停在哪一步上：上方（读）、下方（写）。 */
  side: 'above' | 'below'
  step: string
  /** 整个工作流都用的：停在第一步上方最外面，和别的「全流程」一起框在 {@link ShowLayout.wide} 里。 */
  wide: boolean
  /** 也用着它、但它没停在上面的步骤：悬停这些步骤时连虚线过来。 */
  others: string[]
}

export interface ShowBoard extends Box {
  id: string
  /** 写它的第一个步骤（没人写时第一个读它的）；都没有是 `null`。 */
  step: string | null
  /** 写它的步骤（悬停看板时高亮、连线）。 */
  writers: string[]
  display: Display
  /** 内容整体放大的倍数（编辑时的尺寸 × scale = 框的大小）。 */
  scale: number
  /** 框（不含标题行）的上沿。 */
  frameY: number
}

export interface ShowTrigger extends Box {
  id: string
}

export interface ShowEntry {
  step: string
  /** 圆心。 */
  x: number
  y: number
}

/** 步骤之间的流程线。 */
export interface ShowLine {
  id: string
  source: string
  target: string
  when: WhenKind
  /** 条件原文（`pass` / `fail` / 自定义）；无条件是 `undefined`。 */
  condition: string | undefined
  label: string | undefined
  back: boolean
  /** 只管先后、什么都不交（交接关掉了）：画成点划。 */
  orderOnly: boolean
  path: string
  /** 条件小字的中心；无条件又没标签的线不挂小字。 */
  chip: { x: number; y: number } | null
}

/** 悬停时才显出来的虚线：步骤 ↔ 没停在它上面的资料，步骤 → 它写的看板。 */
export interface ShowLink {
  id: string
  step: string
  /** 连到的停靠条或看板。 */
  to: string
  access: 'read' | 'produce' | 'ask' | 'board'
  path: string
}

export interface ShowLayout {
  steps: ShowStep[]
  docks: ShowDock[]
  boards: ShowBoard[]
  triggers: ShowTrigger[]
  entries: ShowEntry[]
  lines: ShowLine[]
  links: ShowLink[]
  /** 「全流程」那一框（第一步上方最外面，框住没有哪一步专门读写的停靠条）；没有就是 `null`。 */
  wide: Box | null
  /** 步骤按先后（列、再按列里的上下）：左右键按它走一遍。 */
  order: string[]
  bounds: Box
}

const EMPTY_MARKS: ShowMarks = { memory: false, files: 0 }

// ─────────────────────────────────────────────────────────────
// 分类：每样东西停在哪
// ─────────────────────────────────────────────────────────────

interface Placed {
  id: string
  node: string
  item: number | null
  kind: DockKind
  side: 'above' | 'below'
  step: string
  wide: boolean
  related: string[]
  writers: string[]
}

interface Sorted {
  docks: Placed[]
  boards: { id: string; step: string | null; writers: string[]; display: Display }[]
  triggers: string[]
  marks: Map<string, ShowMarks>
}

/** 一样宽时停靠条的先后：提问、资料、记忆。 */
const ABOVE_ORDER: Record<DockKind, number> = { input: 1, resource: 2, memory: 3 }

function sortNodes(
  doc: WorkflowDocument,
  pick: ShowPick,
  rank: ReadonlyMap<string, number>,
  first: string,
): Sorted {
  const shown = new Set(pick.types)
  const nodes = nodeIndex(doc)
  const graph = resourceGraph(doc)
  const sorted: Sorted = { docks: [], boards: [], triggers: [], marks: new Map() }
  const earliest = (ids: readonly string[]): string | undefined =>
    [...ids].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))[0]
  const mark = (step: string, change: (marks: ShowMarks) => ShowMarks): void => {
    sorted.marks.set(step, change(sorted.marks.get(step) ?? EMPTY_MARKS))
  }
  const dock = (
    node: WorkflowNode,
    kind: DockKind,
    writers: readonly string[],
    readers: readonly string[],
  ): void => {
    const related = [...new Set([...writers, ...readers])].filter((id) => rank.has(id))
    const writer = earliest(writers.filter((id) => rank.has(id)))
    const reader = earliest(readers.filter((id) => rank.has(id)))
    // 资源组拆开：一项一条，停在同一个地方。
    const count = kind === 'resource' && isResource(node) ? node.data.items.length : 0
    const pieces =
      pick.split && count > 1
        ? Array.from({ length: count }, (_, i) => ({ id: `${node.id}#${i}`, item: i }))
        : [{ id: node.id, item: null }]
    const push = (at: Pick<Placed, 'side' | 'step' | 'wide' | 'writers'>): void => {
      for (const piece of pieces)
        sorted.docks.push({ ...piece, node: node.id, kind, related, ...at })
    }
    if (writer !== undefined && kind === 'resource') {
      push({ side: 'below', step: writer, wide: false, writers: [...writers] })
      return
    }
    const step = kind === 'memory' ? earliest(related) : reader
    if (step === undefined) {
      push({ side: 'above', step: first, wide: true, writers: [] })
      return
    }
    push({ side: 'above', step, wide: false, writers: [] })
  }

  for (const node of doc.nodes) {
    if (isStep(node)) continue
    if (isTrigger(node)) {
      if (shown.has('trigger')) sorted.triggers.push(node.id)
      continue
    }
    if (isInput(node)) {
      if (!shown.has('input')) continue
      const readers = doc.edges
        .filter((edge) => idKey(edge.source) === idKey(node.id) && edgeKind(nodes, edge) === 'ask')
        .map((edge) => nodes.get(idKey(edge.target))?.id)
        .filter((id): id is string => id !== undefined)
      dock(node, 'input', [], readers)
      continue
    }
    if (!isResource(node)) continue
    const info = graph.get(node.id)
    const writers = info?.writers.map((writer) => writer.id) ?? []
    const readers = info?.readers ?? []
    if (node.data.preset?.kind === 'memory') {
      if (shown.has('memory')) dock(node, 'memory', writers, readers)
      else for (const id of [...writers, ...readers]) mark(id, (m) => ({ ...m, memory: true }))
      continue
    }
    const display = displayOf(node.data)
    if (display !== null && shown.has('board')) {
      const ranked = writers.filter((id) => rank.has(id))
      sorted.boards.push({
        id: node.id,
        step: earliest(ranked) ?? earliest(readers.filter((id) => rank.has(id))) ?? null,
        writers: ranked,
        display,
      })
      continue
    }
    if (shown.has('resource')) dock(node, 'resource', writers, readers)
    else for (const id of writers) mark(id, (m) => ({ ...m, files: m.files + 1 }))
  }
  return sorted
}

// ─────────────────────────────────────────────────────────────
// 骨架
// ─────────────────────────────────────────────────────────────

/**
 * 按顺序排的一列，每个想放在 `want`，相邻两个之间至少隔 `gaps[i]`：在不改顺序的前提下离想放的位置总体最近
 * （保序回归：把间隔先扣掉，变成"不降"的约束，再按相邻违序合并取平均）。
 */
export function packColumn(want: readonly number[], gaps: readonly number[]): number[] {
  const offsets: number[] = []
  let sum = 0
  for (let i = 0; i < want.length; i += 1) {
    offsets.push(sum)
    sum += gaps[i] ?? 0
  }
  const blocks: { total: number; count: number }[] = []
  for (let i = 0; i < want.length; i += 1) {
    blocks.push({ total: (want[i] as number) - (offsets[i] as number), count: 1 })
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1] as { total: number; count: number }
      const prev = blocks[blocks.length - 2] as { total: number; count: number }
      if (prev.total / prev.count <= last.total / last.count) break
      blocks.pop()
      prev.total += last.total
      prev.count += last.count
    }
  }
  const out: number[] = []
  for (const block of blocks) {
    const mean = block.total / block.count
    for (let k = 0; k < block.count; k += 1) out.push(mean + (offsets[out.length] as number))
  }
  return out
}

/** 一个停靠条显示出来大约多宽（名字、回答、「全流程」）；布局按它码排，不量 DOM。 */
export type DockWidth = (dock: Pick<ShowDock, 'node' | 'item'>) => number

/**
 * 一步一侧码好的停靠条：每条离步骤边多远（`off`，往外量到它靠步骤的那条边）、离步骤左边多远、多宽；
 * 整摞多高（含和步骤之间的空）；「全流程」那一框的位置（同样往外量）。
 */
interface Stack {
  slots: { item: Placed; off: number; x: number; w: number }[]
  height: number
  group: { off: number; h: number } | null
}

const NO_STACK: Stack = { slots: [], height: 0, group: null }

/**
 * 码一步一侧的停靠条：步骤自己的挨着步骤，按宽窄码；「全流程」的在外面另码一框（框和步骤一样宽，
 * 框顶写一次「全流程」）。名字放不下就一条一排，不缩。
 */
function stackDocks(list: readonly Placed[], widthOf: DockWidth): Stack {
  const G = SHOW_GEO
  const slots: Stack['slots'] = []
  let off = G.dockOff
  let height = 0
  const lay = (items: readonly Placed[], maxW: number, left: number): void => {
    const widths = items.map((item) => Math.max(G.dockMinW, widthOf(item)))
    for (const row of packRows(widths, maxW, G.dockGap)) {
      for (const one of row) {
        slots.push({ item: items[one.index] as Placed, off, x: left + one.x, w: one.w })
      }
      height = off + G.dockH
      off = height + G.dockGap
    }
  }
  const own = list.filter((item) => !item.wide)
  const wide = list.filter((item) => item.wide)
  lay(own, G.stepW, 0)
  if (wide.length === 0) return { slots, height, group: null }
  // 框只会在上方：挨着步骤的一边留内边距，外边（框顶）多留一点给「全流程」几个字。
  const start = own.length === 0 ? G.dockOff : height + G.groupGap
  off = start + G.groupPad
  lay(wide, G.stepW - 2 * G.groupPad, G.groupPad)
  height += G.groupTop
  return { slots, height, group: { off: start, h: height - start } }
}

// ─────────────────────────────────────────────────────────────
// 线
// ─────────────────────────────────────────────────────────────

type Pt = [number, number]

/** 直角折线，拐角处画成圆角（半径不超过两边各一半）。 */
export function orthPath(points: readonly Pt[], radius: number = SHOW_GEO.radius): string {
  const pts = points.filter(
    (p, i) => i === 0 || p[0] !== (points[i - 1] as Pt)[0] || p[1] !== (points[i - 1] as Pt)[1],
  )
  if (pts.length === 0) return ''
  const r1 = (n: number): string => String(Math.round(n * 10) / 10)
  let d = `M${r1((pts[0] as Pt)[0])},${r1((pts[0] as Pt)[1])}`
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [px, py] = pts[i - 1] as Pt
    const [x, y] = pts[i] as Pt
    const [nx, ny] = pts[i + 1] as Pt
    const inLen = Math.hypot(x - px, y - py)
    const outLen = Math.hypot(nx - x, ny - y)
    const r = Math.min(radius, inLen / 2, outLen / 2)
    const ax = x - (Math.sign(x - px) * r || 0)
    const ay = y - (Math.sign(y - py) * r || 0)
    const bx = x + (Math.sign(nx - x) * r || 0)
    const by = y + (Math.sign(ny - y) * r || 0)
    d += ` L${r1(ax)},${r1(ay)} Q${r1(x)},${r1(y)} ${r1(bx)},${r1(by)}`
  }
  const last = pts[pts.length - 1] as Pt
  d += ` L${r1(last[0])},${r1(last[1])}`
  return d
}

/** 两点之间横着出、横着进的一段三次曲线（悬停虚线用）。 */
function curve(a: Pt, b: Pt, bulge?: number): string {
  const r = (n: number): string => String(Math.round(n * 10) / 10)
  if (bulge !== undefined) {
    return `M${r(a[0])},${r(a[1])} C${r(a[0] + bulge)},${r(a[1])} ${r(b[0] + bulge)},${r(b[1])} ${r(b[0])},${r(b[1])}`
  }
  const mid = (a[0] + b[0]) / 2
  return `M${r(a[0])},${r(a[1])} C${r(mid)},${r(a[1])} ${r(mid)},${r(b[1])} ${r(b[0])},${r(b[1])}`
}

// ─────────────────────────────────────────────────────────────
// 展台
// ─────────────────────────────────────────────────────────────

/** 展台：保持比例，一排放不下（比骨架宽又超过折行宽度）才折行；只有一排又比骨架窄时放大到骨架宽。 */
function placeStage(
  boards: Sorted['boards'],
  left: number,
  width: number,
  top: number,
): ShowBoard[] {
  const { boardGap, capH, boardMaxScale, stageWrap } = SHOW_GEO
  const maxRow = Math.max(width, stageWrap)
  const out: ShowBoard[] = []
  let x = left
  let y = top
  let rowH = 0
  let rows = 1
  for (const board of boards) {
    const base = displayFootprint(board.display)
    if (x > left && x + base.width > left + maxRow) {
      x = left
      y += rowH + boardGap
      rowH = 0
      rows += 1
    }
    out.push({
      id: board.id,
      step: board.step,
      writers: board.writers,
      display: board.display,
      scale: 1,
      x,
      y,
      w: base.width,
      h: base.height + capH,
      frameY: y + capH,
    })
    rowH = Math.max(rowH, base.height + capH)
    x += base.width + boardGap
  }
  if (rows === 1 && out.length > 0) {
    const gaps = boardGap * (out.length - 1)
    const rowW = x - boardGap - left
    if (rowW < width) {
      const k = Math.min((width - gaps) / (rowW - gaps), boardMaxScale)
      let cx = left
      for (const board of out) {
        board.scale = k
        board.w *= k
        board.h = (board.h - capH) * k + capH
        board.x = cx
        cx += board.w + boardGap
      }
    }
  }
  return out
}

// ─────────────────────────────────────────────────────────────
// 主函数
// ─────────────────────────────────────────────────────────────

/** 算展示布局。`dockWidth` 给出每个停靠条显示出来要多宽（按它码排）。 */
export function showLayout(
  doc: WorkflowDocument,
  analysis: GraphAnalysis,
  pick: ShowPick,
  dockWidth: DockWidth,
): ShowLayout {
  const G = SHOW_GEO
  const stepNodes = doc.nodes.filter(isStep)
  const byKey = new Map<string, StepNode>(stepNodes.map((node) => [idKey(node.id), node]))
  const column = new Map<string, number>()
  analysis.batches.forEach((batch, index) => {
    for (const id of batch.nodes) {
      const node = byKey.get(idKey(id))
      if (node !== undefined) column.set(node.id, index)
    }
  })
  for (const node of stepNodes) if (!column.has(node.id)) column.set(node.id, 0)
  const order = [...stepNodes]
    .sort(
      (a, b) =>
        (column.get(a.id) ?? 0) - (column.get(b.id) ?? 0) ||
        a.position.y - b.position.y ||
        a.position.x - b.position.x ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((node) => node.id)
  const rank = new Map(order.map((id, index) => [id, index]))
  const first = order[0]
  if (first === undefined) {
    return {
      steps: [],
      docks: [],
      boards: [],
      triggers: [],
      entries: [],
      lines: [],
      links: [],
      wide: null,
      order: [],
      bounds: { x: 0, y: 0, w: 0, h: 0 },
    }
  }

  const sorted = sortNodes(doc, pick, rank, first)
  const above = new Map<string, Placed[]>()
  const below = new Map<string, Placed[]>()
  for (const item of sorted.docks) {
    const into = item.side === 'above' ? above : below
    into.set(item.step, [...(into.get(item.step) ?? []), item])
  }
  for (const list of above.values()) list.sort((a, b) => ABOVE_ORDER[a.kind] - ABOVE_ORDER[b.kind])
  const aboveStack = new Map([...above].map(([id, list]) => [id, stackDocks(list, dockWidth)]))
  const belowStack = new Map([...below].map(([id, list]) => [id, stackDocks(list, dockWidth)]))

  // 流程线（回边单独画）。
  const nodes = nodeIndex(doc)
  const flow = doc.edges
    .filter((edge) => edgeKind(nodes, edge) === 'flow')
    .map((edge) => ({
      edge,
      source: nodes.get(idKey(edge.source))?.id ?? edge.source,
      target: nodes.get(idKey(edge.target))?.id ?? edge.target,
      back: analysis.backEdges.has(edge.id),
    }))
    .filter((line) => rank.has(line.source) && rank.has(line.target))
  const preds = new Map<string, string[]>()
  for (const line of flow) {
    if (line.back) continue
    preds.set(line.target, [...(preds.get(line.target) ?? []), line.source])
  }

  // 骨架：一列一列排，每一步想和前置的中线齐平。
  const tileH = G.stepH + (pick.desc ? G.descH : 0)
  const aboveH = (id: string): number => (aboveStack.get(id) ?? NO_STACK).height
  const belowH = (id: string): number => (belowStack.get(id) ?? NO_STACK).height
  const center = new Map<string, number>()
  const columns: string[][] = []
  for (const id of order) {
    const c = column.get(id) ?? 0
    while (columns.length <= c) columns.push([])
    columns[c]?.push(id)
  }
  for (const ids of columns) {
    const want = ids.map((id) => {
      const ys = (preds.get(id) ?? []).map((p) => center.get(p)).filter((y) => y !== undefined)
      return ys.length === 0 ? 0 : ys.reduce((a, b) => a + b, 0) / ys.length
    })
    const gaps = ids
      .slice(0, -1)
      .map((id, i) => tileH + belowH(id) + G.laneGap + aboveH(ids[i + 1] as string))
    packColumn(want, gaps).forEach((y, i) => {
      center.set(ids[i] as string, y)
    })
  }
  const colX = (c: number): number => c * (G.stepW + G.colGap)

  const steps: ShowStep[] = order.map((id) => {
    const c = column.get(id) ?? 0
    return {
      id,
      column: c,
      x: colX(c),
      y: (center.get(id) ?? 0) - tileH / 2,
      w: G.stepW,
      h: tileH,
      entry: (preds.get(id) ?? []).length === 0,
      marks: sorted.marks.get(id) ?? EMPTY_MARKS,
    }
  })
  const stepOf = new Map(steps.map((step) => [step.id, step]))

  const docks: ShowDock[] = []
  let wideBox: Box | null = null
  for (const step of steps) {
    for (const side of ['above', 'below'] as const) {
      const stack = (side === 'above' ? aboveStack : belowStack).get(step.id) ?? NO_STACK
      // 往外量的距离换成画布上的 y：上方从步骤上沿往上，下方从下沿往下。
      const yOf = (off: number, h: number): number =>
        side === 'above' ? step.y - off - h : step.y + step.h + off
      if (stack.group !== null) {
        const { off, h } = stack.group
        wideBox = { x: step.x, y: yOf(off, h), w: G.stepW, h }
      }
      for (const { item, off, x, w } of stack.slots) {
        docks.push({
          id: item.id,
          node: item.node,
          item: item.item,
          kind: item.kind,
          side,
          step: step.id,
          wide: item.wide,
          others: item.related.filter((id) => id !== step.id),
          x: step.x + x,
          y: yOf(off, G.dockH),
          w,
          h: G.dockH,
        })
      }
    }
  }

  // 每一列占的上下范围（线绕开它们）。
  const blockTop = (step: ShowStep): number => step.y - aboveH(step.id)
  const blockBottom = (step: ShowStep): number => step.y + step.h + belowH(step.id)
  const colSpan = columns.map((ids) => {
    const list = ids.map((id) => stepOf.get(id) as ShowStep)
    return list.map((step) => [blockTop(step), blockBottom(step)] as const)
  })
  const skTop = Math.min(...steps.map(blockTop))
  const skBottom = Math.max(...steps.map(blockBottom))
  const skRight = Math.max(...steps.map((step) => step.x + step.w))

  // 流程线。从骨架上方横过去的（回边、跨过中间几列的）先记下要走的范围，最后一起分道（showLanes）。
  const lines: ShowLine[] = []
  const asks: LaneAsk[] = []
  /** 分好道之后补上路径和小字。 */
  const pending: { line: ShowLine; ask: number; points: (y: number) => Pt[] }[] = []
  const backs = flow
    .filter((line) => line.back)
    .sort(
      (a, b) =>
        (column.get(a.source) ?? 0) -
          (column.get(a.target) ?? 0) -
          ((column.get(b.source) ?? 0) - (column.get(b.target) ?? 0)) ||
        (rank.get(a.target) ?? 0) - (rank.get(b.target) ?? 0),
    )
  const spanTopOf = (from: number, to: number): number =>
    Math.min(...colSpan.slice(from, to).flatMap((spans) => spans.map((span) => span[0])))
  backs.forEach((line, index) => {
    const s = stepOf.get(line.source) as ShowStep
    const t = stepOf.get(line.target) as ShowStep
    const lo = Math.min(s.column, t.column)
    const hi = Math.max(s.column, t.column)
    const sx = s.x + s.w
    const sy = s.y + s.h / 2
    const ty = t.y + t.h / 2
    // 几条回边的竖段错开一点，不叠在一起。
    const outX = sx + 18 + index * 6
    const dropX = t.x - G.loopDrop + index * 6
    const shown: ShowLine = {
      id: line.edge.id,
      source: line.source,
      target: line.target,
      when: whenKind(edgeWhen(line.edge)),
      condition: edgeWhen(line.edge),
      label: line.edge.data?.label,
      back: true,
      orderOnly: line.edge.data?.handoff === false,
      path: '',
      chip: null,
    }
    asks.push({
      x1: Math.min(dropX, outX),
      x2: Math.max(dropX, outX),
      floor: spanTopOf(lo, hi + 1) - G.loopGap,
      chipW: chipWidth(shown),
    })
    pending.push({
      line: shown,
      ask: asks.length - 1,
      points: (ly) => [
        [sx, sy],
        [outX, sy],
        [outX, ly],
        [dropX, ly],
        [dropX, ty],
        [t.x, ty],
      ],
    })
    lines.push(shown)
  })
  const chipsPlaced: ChipBox[] = []
  const freeAt = (y: number, from: number, to: number): boolean =>
    colSpan
      .slice(from, to)
      .every((spans) => spans.every(([top, bottom]) => y < top - 10 || y > bottom + 10))
  for (const line of flow) {
    if (line.back) continue
    const s = stepOf.get(line.source) as ShowStep
    const t = stepOf.get(line.target) as ShowStep
    const sx = s.x + s.w
    const sy = s.y + s.h / 2
    const tx = t.x
    const ty = t.y + t.h / 2
    const half = G.colGap / 2
    const when = edgeWhen(line.edge)
    const shown: ShowLine = {
      id: line.edge.id,
      source: line.source,
      target: line.target,
      when: whenKind(when),
      condition: when,
      label: line.edge.data?.label,
      back: false,
      orderOnly: line.edge.data?.handoff === false,
      path: '',
      chip: null,
    }
    const chipW = chipWidth(shown)
    lines.push(shown)
    // 横 → 竖 → 横。小字依次试：进目标前那一小段、出发那一小段、竖段中间
    // （几条进同一步骤时末段共用，小字换到各自那一段上）；齐平的直线先试正中。
    const bend = (mx: number): void => {
      shown.path = orthPath([
        [sx, sy],
        [mx, sy],
        [mx, ty],
        [tx, ty],
      ])
      const tail = { x: (mx + tx) / 2, y: ty }
      const head = { x: (sx + mx) / 2, y: sy }
      const candidates =
        sy === ty
          ? [{ x: (sx + tx) / 2, y: ty }, tail, head]
          : [tail, head, ...(Math.abs(sy - ty) > CHIP_H + 8 ? [{ x: mx, y: (sy + ty) / 2 }] : [])]
      if (chipW !== null) shown.chip = placeChip(candidates, chipW, chipsPlaced)
    }
    if (t.column === s.column + 1 || freeAt(sy, s.column + 1, t.column)) {
      // 相邻两列，或中间几列在出发的高度上是空的：横着走到目标前的空隙里再拐。
      bend(tx - half)
    } else if (freeAt(ty, s.column + 1, t.column)) {
      bend(sx + half)
    } else {
      // 中间几列都挡着：从它们上方越过去（和回边一起分道）。
      asks.push({
        x1: sx + half,
        x2: tx - half,
        floor: spanTopOf(s.column + 1, t.column) - 24,
        chipW,
      })
      pending.push({
        line: shown,
        ask: asks.length - 1,
        points: (ly) => [
          [sx, sy],
          [sx + half, sy],
          [sx + half, ly],
          [tx - half, ly],
          [tx - half, ty],
          [tx, ty],
        ],
      })
    }
  }
  const lanes = laneUp(asks, G.loopStep)
  let loopTop = skTop
  for (const { line, ask, points } of pending) {
    const lane = lanes[ask] as Lane
    loopTop = Math.min(loopTop, lane.y)
    line.path = orthPath(points(lane.y))
    line.chip = asks[ask]?.chipW === null ? null : { x: lane.chipX, y: lane.y }
  }

  // 入口与触发。
  const entries: ShowEntry[] = steps
    .filter((step) => step.entry)
    .map((step) => ({ step: step.id, x: step.x - G.entry, y: step.y + step.h / 2 }))
  const head = entries[0]
  const triggers: ShowTrigger[] = []
  if (head !== undefined && sorted.triggers.length > 0) {
    const total = sorted.triggers.length * G.triggerH + (sorted.triggers.length - 1) * G.triggerGap
    const right = head.x - 14
    sorted.triggers.forEach((id, i) => {
      triggers.push({
        id,
        x: right - G.triggerW,
        y: head.y - total / 2 + i * (G.triggerH + G.triggerGap),
        w: G.triggerW,
        h: G.triggerH,
      })
    })
  }

  // 展台。
  const boards = placeStage(
    [...sorted.boards].sort(
      (a, b) =>
        (a.step === null ? Number.MAX_SAFE_INTEGER : (rank.get(a.step) ?? 0)) -
        (b.step === null ? Number.MAX_SAFE_INTEGER : (rank.get(b.step) ?? 0)),
    ),
    0,
    skRight,
    skBottom + G.stageGap,
  )

  // 悬停虚线。
  const links: ShowLink[] = []
  const placedOf = new Map(sorted.docks.map((item) => [item.id, item]))
  for (const dock of docks) {
    for (const other of dock.others) {
      const step = stepOf.get(other)
      if (step === undefined) continue
      const sy = step.y + step.h / 2
      const dy = dock.y + dock.h / 2
      let path: string
      if (step.x > dock.x) path = curve([dock.x + dock.w, dy], [step.x, sy])
      else if (step.x < dock.x) path = curve([dock.x, dy], [step.x + step.w, sy])
      else path = curve([dock.x + dock.w, dy], [step.x + step.w, sy], 44)
      const access =
        dock.kind === 'input'
          ? 'ask'
          : placedOf.get(dock.id)?.writers.includes(other) === true
            ? 'produce'
            : 'read'
      links.push({ id: `${dock.id}|${other}`, step: other, to: dock.id, access, path })
    }
  }
  for (const board of boards) {
    for (const writer of board.writers.length > 0
      ? board.writers
      : board.step === null
        ? []
        : [board.step]) {
      const step = stepOf.get(writer)
      if (step === undefined) continue
      const cx = step.x + step.w / 2
      const from = blockBottom(step)
      const midY = board.y - 18
      const bx = board.x + 14
      links.push({
        id: `${board.id}|${writer}`,
        step: writer,
        to: board.id,
        access: 'board',
        path: orthPath([
          [cx, from + 4],
          [cx, midY],
          [bx, midY],
          [bx, board.y + 4],
        ]),
      })
    }
  }
  const xs = [
    ...steps.map((step) => step.x),
    ...entries.map((entry) => entry.x - 8),
    ...triggers.map((trigger) => trigger.x),
  ]
  const right = Math.max(
    skRight + 30,
    ...boards.map((board) => board.x + board.w),
    ...lines.filter((line) => line.back).map(() => skRight + 40),
  )
  const top = Math.min(loopTop - 12, ...triggers.map((trigger) => trigger.y))
  const bottom = Math.max(
    skBottom,
    ...boards.map((board) => board.y + board.h),
    ...triggers.map((trigger) => trigger.y + trigger.h),
  )
  const left = Math.min(...xs)
  return {
    steps,
    docks,
    boards,
    triggers,
    entries,
    lines,
    links,
    wide: wideBox,
    order,
    bounds: { x: left, y: top, w: right - left, h: bottom - top },
  }
}
