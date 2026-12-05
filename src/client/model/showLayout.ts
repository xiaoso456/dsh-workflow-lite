/**
 * dsh-workflow-lite — 展示模式的布局：步骤排成骨架，其余的停在步骤上下，看板在流程下面摆成展台。
 *
 * - 位置：从左往右一个个位置，先是「全流程」框、触发卡（有才占；多了排到流程上方，见 showTriggers），再是一列列步骤。列按执行先后（回边不算，
 *   即执行批次），同一列按编辑画布上的上下顺序排；每一步尽量和它的前置齐平（直线最多），
 *   同一列里放不下时按顺序上下让开，挪动的总量最小。相邻两列之间的线挂着条件签时，那道空隙按签放宽
 *   （折行后各排同一位置一样宽，上下仍对齐）。
 * - 折行：位置太多一排放不下时按 Z 字折成几排，排数按画布的宽高比挑：连同展台一起，缩放最大的那种
 *   （一样大时排数少的优先）。换排的线在两排之间那一段从左往右走的，从后一排上方横过去；要从右往左走的
 *   （横穿大半个画面的大回环）断开画，平时只画两头，悬停才补上中段。每排几个位置在「均分 ±1」里挑，
 *   让断开的线最少（缩放不能比均分小）。
 * - 停靠：读的停在步骤上方（执行前提问、只被读的资料、步骤记忆），写的停在下方；几步都用的停在第一个用它的步骤上，
 *   其余步骤悬停时连一条虚线过去。整个工作流都用的（工作流记忆、一条线都没连的资料）框在「全流程」里。
 *   停靠条宽度随名字码成几排，一排不超过步骤宽；资源组缺省拆成一项一条（{@link ShowPick.split}）。
 * - 展台：看板按写它的步骤的先后排，保留编辑时的大小，一排不超过流程宽，放不下就折行。
 * - 藏起来的类型在步骤上留记号：带着记忆、写了几个文件。
 *
 * 纯函数，不碰界面；坐标是画布坐标（缩放 100% 时的像素）。不存盘、每次现算。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showLayout
 */

import type { Display } from '../../shared/display.ts'
import { edgeWhen, type GraphAnalysis } from '../../shared/graph.ts'
import { idKey, isStep } from '../../shared/model.ts'
import { edgeKind, nodeIndex } from '../../shared/resources.ts'
import type {
  Handoff,
  StepNode,
  ViewLook,
  WorkflowDocument,
  WorkflowEdge,
} from '../../shared/types.ts'
import { type CutEnds, cutEnds, cutPaths, type ShowCut } from './showCuts.ts'
import {
  ABOVE_ORDER,
  EMPTY_MARKS,
  NO_STACK,
  type Placed,
  type Sorted,
  type Stack,
  sortNodes,
  stackDocks,
} from './showDocks.ts'
import { type FoldLine, folds, isCut, rowAt } from './showFold.ts'
import { type Box, SHOW_GEO } from './showGeo.ts'
import {
  CHIP_H,
  type ChipBox,
  chipWidth,
  type Lane,
  type LaneAsk,
  laneUp,
  markParts,
  placeChipStack,
} from './showLanes.ts'
import { curve, leadPath, orthPath, type Pt, polyLength } from './showPaths.ts'
import { placeStage } from './showStage.ts'
import {
  bandTriggers,
  planTriggers,
  type ShowTrigger,
  type ShowTriggerBand,
  sideTriggers,
  type TriggerPlan,
  triggerStackH,
} from './showTriggers.ts'
import { type WhenKind, whenKind } from './whenKind.ts'

export type { ShowCut } from './showCuts.ts'
export { type Box, SHOW_GEO } from './showGeo.ts'
export type { ShowTrigger, ShowTriggerBand } from './showTriggers.ts'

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

/** 摆在多大的视图里（屏幕像素，去掉四周让开的浮层）：按它挑折成几排。 */
export interface ShowView {
  w: number
  h: number
}

/** 视图不限大小：不折行。 */
const UNBOUNDED: ShowView = { w: Number.POSITIVE_INFINITY, h: Number.POSITIVE_INFINITY }

// ─────────────────────────────────────────────────────────────
// 结果
// ─────────────────────────────────────────────────────────────

/** 藏起来的类型在步骤上留的记号。 */
export interface ShowMarks {
  /** 带着记忆（记忆没显示时）。 */
  memory: boolean
  /** 写了几个没显示出来的文件（资源、看板都没显示时）。 */
  files: number
  /** 开了「微停」：右下角骑一只团子。 */
  pause: boolean
  /** 由插件派出指定的执行者（执行方式派得出、设了预设或模型）：上沿骑一只小机器人。 */
  executor: boolean
}

/** 上沿骑着记号（记忆小云、小机器人）：上方要多留出它们冒出来的高。 */
function rides(marks: ShowMarks): boolean {
  return marks.memory || marks.executor
}

export interface ShowStep extends Box {
  id: string
  /** 第几步（从 1 数，按 {@link ShowLayout.order}）。 */
  num: number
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
  /** 整个工作流都用的：框在 {@link ShowLayout.wide} 里（`step` 记第一步）。 */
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
  /** 内容整体缩放的倍数（编辑时的尺寸 × scale = 框的大小）。 */
  scale: number
  /** 框（不含标题行）的上沿。 */
  frameY: number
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
  /** 交接说明（线上附了一句话交代给下游）；没附是 `undefined`。 */
  note: string | undefined
  /** 整条线，从出口到入口（断开画的线悬停时就是它；光带沿它走）。 */
  path: string
  /** 描出来的线：同 `path`，起头往出发的卡片里多画一截（藏在卡片底下，见 `leadPath`）。 */
  drawn: string
  /** 条件小字的中心；无条件又没标签的线不挂小字。 */
  chip: { x: number; y: number } | null
  /** 断开画（换排时要从右往左横穿的线）：平时只画两头；照常画是 `null`。 */
  cut: ShowCut | null
}

/** 悬停时才显出来的虚线：东西从哪流向哪，线就从哪画向哪。 */
export interface ShowLink {
  id: string
  step: string
  /** 连到的停靠条或看板。 */
  to: string
  access: 'read' | 'produce' | 'update' | 'ask' | 'board'
  /** 从流出的一头到流入的一头：读、提问从停靠条到步骤，产出、写看板从步骤到停靠条（看板）。 */
  path: string
  /** 两头大约隔多远（画布像素）：长出来、收回去的时长按它定，短线不会一闪而过。 */
  reach: number
}

export interface ShowLayout {
  steps: ShowStep[]
  docks: ShowDock[]
  boards: ShowBoard[]
  triggers: ShowTrigger[]
  /** 触发卡排到流程上方时框住它们的那一框和整组的线；排在左边一列时是 `null`。 */
  triggerBand: ShowTriggerBand | null
  entries: ShowEntry[]
  lines: ShowLine[]
  links: ShowLink[]
  /** 「全流程」那一框（第一个位置，框住没有哪一步专门读写的停靠条）；没有就是 `null`。 */
  wide: Box | null
  /** 步骤按先后（列、再按列里的上下）：左右键按它走一遍。 */
  order: string[]
  /** 最长的一排放几个位置（「全流程」框、触发卡、一列步骤各占一个）。 */
  perRow: number
  bounds: Box
}

/** 一个停靠条显示出来大约多宽（名字、回答）；布局按它码排，不量 DOM。 */
export type DockWidth = (dock: Pick<ShowDock, 'node' | 'item'>) => number

// ─────────────────────────────────────────────────────────────
// 骨架：和折不折行无关的部分
// ─────────────────────────────────────────────────────────────

/** 一个位置：「全流程」框、触发卡、一列步骤，各自带着画布宽度。 */
type Slot =
  | { kind: 'wide'; width: number }
  | { kind: 'trigger'; width: number }
  | { kind: 'column'; column: number; width: number }

interface FlowLine {
  edge: WorkflowEdge
  source: string
  target: string
  back: boolean
}

interface Skeleton {
  order: string[]
  rank: Map<string, number>
  column: Map<string, number>
  sorted: Sorted
  above: Map<string, Stack>
  below: Map<string, Stack>
  /** 「全流程」框里的停靠条（框顶往下量）；没有是 `null`。 */
  wide: Stack | null
  flow: FlowLine[]
  preds: Map<string, string[]>
  /** 每一步的上沿（骨架坐标：各列围着前置齐平，和折行无关）。 */
  top: Map<string, number>
  tileH: number
  slots: Slot[]
  /** 步骤列之前有几个位置（「全流程」、排在左边一列的触发）。 */
  lead: number
  /** 触发卡怎么摆；没有触发卡是 `null`。 */
  triggers: TriggerPlan | null
  /** 每个位置占的上下范围（骨架坐标），线绕开它们。 */
  spans: (readonly [number, number])[][]
  /** 看板自己没选外观时按哪种画（悬停虚线接到它画出来的边上）。 */
  look: ViewLook
}

function skeleton(
  doc: WorkflowDocument,
  analysis: GraphAnalysis,
  pick: ShowPick,
  dockWidth: DockWidth,
  look: ViewLook,
): Skeleton | null {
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
  if (first === undefined) return null

  const sorted = sortNodes(doc, pick, rank, first)
  const above = new Map<string, Placed[]>()
  const below = new Map<string, Placed[]>()
  const wideList: Placed[] = []
  for (const item of sorted.docks) {
    if (item.wide) {
      wideList.push(item)
      continue
    }
    const into = item.side === 'above' ? above : below
    into.set(item.step, [...(into.get(item.step) ?? []), item])
  }
  for (const list of [...above.values(), wideList]) {
    list.sort((a, b) => ABOVE_ORDER[a.kind] - ABOVE_ORDER[b.kind])
  }
  const marksOf = (id: string): ShowMarks => sorted.marks.get(id) ?? EMPTY_MARKS
  // 上沿骑着记忆小云、小机器人的步骤，上方的停靠条从它们顶上再起。
  const stack = (list: Placed[], start: number): Stack =>
    stackDocks(list, dockWidth, G.stepW, start)
  const aboveStack = new Map(
    [...above].map(([id, list]) => [
      id,
      stack(list, G.dockOff + (rides(marksOf(id)) ? G.markRise : 0)),
    ]),
  )
  const belowStack = new Map([...below].map(([id, list]) => [id, stack(list, G.dockOff)]))
  const wide =
    wideList.length === 0
      ? null
      : stackDocks(wideList, dockWidth, G.stepW - 2 * G.groupPad, G.groupTop)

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

  // 一列一列排，每一步想和前置的中线齐平。
  const tileH = G.stepH + (pick.desc ? G.descH : 0)
  // 骑在卡边上的记号也占地方：没有停靠条时，上下至少留出小云、小猫的高。
  const aboveH = (id: string): number =>
    Math.max((aboveStack.get(id) ?? NO_STACK).height, rides(marksOf(id)) ? G.markRise : 0)
  const belowH = (id: string): number =>
    Math.max(
      (belowStack.get(id) ?? NO_STACK).height,
      marksOf(id).files > 0 ? G.markDrop : 0,
      marksOf(id).pause ? G.pauseDrop : 0,
    )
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
  const top = new Map(order.map((id) => [id, (center.get(id) ?? 0) - tileH / 2]))

  // 「全流程」框底和第一步的底齐平（高了往上长）；触发卡对着第一步的中线（摆法见 showTriggers）。
  const headTop = top.get(first) ?? 0
  const columnSpans = columns.map((ids) =>
    ids.map((id) => {
      const y = top.get(id) ?? 0
      return [y - aboveH(id), y + tileH + belowH(id)] as const
    }),
  )
  const wideSpan =
    wide === null
      ? null
      : ([headTop + tileH - (wide.height + G.groupPad), headTop + tileH] as const)
  const flowSpans = [...columnSpans.flat(), ...(wideSpan === null ? [] : [wideSpan])]
  const triggers =
    sorted.triggers.length === 0
      ? null
      : planTriggers(
          sorted.triggers.length,
          {
            top: Math.min(...flowSpans.map((span) => span[0])),
            bottom: Math.max(...flowSpans.map((span) => span[1])),
          },
          headTop + tileH / 2,
        )
  const slots: Slot[] = []
  const spans: (readonly [number, number])[][] = []
  if (wideSpan !== null) {
    slots.push({ kind: 'wide', width: G.stepW })
    spans.push([wideSpan])
  }
  if (triggers?.kind === 'side') {
    slots.push({ kind: 'trigger', width: G.triggerW })
    spans.push([[triggers.top, triggers.top + triggerStackH(sorted.triggers.length)]])
  }
  const lead = slots.length
  columns.forEach((_, c) => {
    slots.push({ kind: 'column', column: c, width: G.stepW })
    spans.push(columnSpans[c] ?? [])
  })
  return {
    order,
    rank,
    column,
    sorted,
    above: aboveStack,
    below: belowStack,
    wide,
    flow,
    preds,
    top,
    tileH,
    slots,
    lead,
    triggers,
    spans,
    look,
  }
}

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

// ─────────────────────────────────────────────────────────────
// 按一排几个位置摆出来
// ─────────────────────────────────────────────────────────────

/**
 * 一条线怎么走：骨架里横竖横（`bend`，同一排），从某一排上方的横段过去（`lane`），
 * 或断开画（`cut`，换排时要从右往左横穿的）。
 */
type Route =
  | { kind: 'bend'; line: ShowLine; mx: number }
  | {
      kind: 'lane'
      line: ShowLine
      row: number
      ask: number
      points(ly: number, s: Box, t: Box): Pt[]
    }
  | { kind: 'cut'; line: ShowLine; cut: CutRoute }

/** 断开画的线：两头竖着走的位置、往哪走、两头停在哪（骨架坐标）。 */
interface CutRoute {
  outX: number
  inX: number
  down: boolean
  /** 中段从哪两排之间横过去：这一排的上方。 */
  gapRow: number
  ends: CutEnds
}

/** 画布上占的范围：一边摆一边记。 */
class Extent {
  x1 = Number.POSITIVE_INFINITY
  y1 = Number.POSITIVE_INFINITY
  x2 = Number.NEGATIVE_INFINITY
  y2 = Number.NEGATIVE_INFINITY
  add(x: number, y: number, w = 0, h = 0): void {
    this.x1 = Math.min(this.x1, x)
    this.y1 = Math.min(this.y1, y)
    this.x2 = Math.max(this.x2, x + w)
    this.y2 = Math.max(this.y2, y + h)
  }
  box(): Box {
    return { x: this.x1, y: this.y1, w: this.x2 - this.x1, h: this.y2 - this.y1 }
  }
}

/** 交接说明（空白不算）；没附、或交接关掉了是 `undefined`。 */
function handoffNote(handoff: Handoff | false | undefined): string | undefined {
  const note = handoff === undefined || handoff === false ? '' : handoff.note.trim()
  return note === '' ? undefined : note
}

function makeLine(line: FlowLine): ShowLine {
  const when = edgeWhen(line.edge)
  return {
    id: line.edge.id,
    source: line.source,
    target: line.target,
    when: whenKind(when),
    condition: when,
    label: line.edge.data?.label,
    back: line.back,
    orderOnly: line.edge.data?.handoff === false,
    note: handoffNote(line.edge.data?.handoff),
    path: '',
    drawn: '',
    chip: null,
    cut: null,
  }
}

const slotOfIn = (sk: Skeleton, id: string): number => sk.lead + (sk.column.get(id) ?? 0)

/** 均分：每排 `perRow` 个，最后一排放剩下的。 */
const evenStarts = (count: number, perRow: number): number[] =>
  Array.from({ length: Math.ceil(count / perRow) }, (_, row) => row * perRow)

/** 条件签两边离卡片至少多远（目标那边还有箭头）。 */
const CHIP_SIDE = 12

/**
 * 每排第几个位置左边的空隙多宽（下标 0 不用）：同一排相邻两列之间的线，条件签就挂在这道空隙里，
 * 放不下时把空隙放宽到签的宽度。按排里第几个位置算、各排一样，折出来的几排上下仍对齐。
 */
function columnGaps(sk: Skeleton, starts: readonly number[], widest: number): number[] {
  const gaps = Array.from({ length: widest }, (): number => SHOW_GEO.colGap)
  for (const flow of sk.flow) {
    if (flow.back) continue
    const ss = slotOfIn(sk, flow.source)
    const ts = slotOfIn(sk, flow.target)
    const row = rowAt(starts, ts)
    if (ts !== ss + 1 || rowAt(starts, ss) !== row) continue
    const chipW = chipWidth(makeLine(flow))
    if (chipW === null) continue
    const pos = ts - (starts[row] ?? 0)
    gaps[pos] = Math.max(gaps[pos] ?? 0, chipW + 2 * CHIP_SIDE)
  }
  return gaps
}

/** 按 `starts`（每排从第几个位置起）摆出来。 */
function arrange(sk: Skeleton, starts: readonly number[]): ShowLayout {
  const G = SHOW_GEO
  const rowOf = (slot: number): number => rowAt(starts, slot)
  /** 在这一排里是第几个位置。 */
  const posOf = (slot: number): number => slot - (starts[rowOf(slot)] ?? 0)
  const slotOf = (id: string): number => slotOfIn(sk, id)
  const rows = starts.length
  const widest = Math.max(...starts.map((from, row) => (starts[row + 1] ?? sk.slots.length) - from))
  const gaps = columnGaps(sk, starts, widest)
  const slotW = (slot: number): number => sk.slots[slot]?.width ?? G.stepW
  const colW = (pos: number): number =>
    Math.max(
      ...starts.map((from, row) => {
        const end = starts[row + 1] ?? sk.slots.length
        return from + pos < end ? slotW(from + pos) : G.stepW
      }),
    )
  const colX: number[] = [0]
  for (let pos = 1; pos < widest; pos += 1) {
    colX.push((colX[pos - 1] as number) + colW(pos - 1) + (gaps[pos] as number))
  }
  const xOf = (slot: number): number => colX[posOf(slot)] ?? 0
  /** 这个位置左边那道空隙的一半（竖段走在空隙正中）。 */
  const halfBefore = (slot: number): number => (gaps[posOf(slot)] ?? G.colGap) / 2
  const slotsOfRow = (row: number): number[] =>
    sk.slots.map((_, i) => i).filter((i) => rowOf(i) === row)

  /** 骨架坐标里的步骤卡（x 已经是最终的）。 */
  const raw = (id: string): Box => {
    const slot = slotOf(id)
    return {
      x: xOf(slot),
      y: sk.top.get(id) ?? 0,
      w: slotW(slot),
      h: sk.tileH,
    }
  }
  const spanTop = (from: number, to: number): number =>
    Math.min(...sk.spans.slice(from, to).flatMap((spans) => spans.map((span) => span[0])))
  /** 断开画的线两头占的地方（骨架坐标），按排记：排距、上方横段都要让开。 */
  const stubs: { x1: number; x2: number; top: number; bottom: number }[][] = Array.from(
    { length: rows },
    () => [],
  )
  /** 某一排里左右和 [x1, x2] 重叠的位置的最高处（都不重叠就是整排的最高处）。 */
  const rowTopOver = (row: number, x1: number, x2: number): number => {
    const all = slotsOfRow(row)
    const hit = all.filter((i) => xOf(i) < x2 && xOf(i) + slotW(i) > x1)
    return Math.min(
      ...(hit.length > 0 ? hit : all).flatMap((i) => sk.spans[i]?.map((s) => s[0]) ?? []),
      ...(stubs[row] ?? []).filter((s) => s.x1 < x2 && s.x2 > x1).map((s) => s.top),
    )
  }
  /** 某一排里已经摆了东西的地方（骨架坐标）：步骤卡、停靠条、「全流程」框、触发卡。断线的条件签避开它们。 */
  const busyOf = (row: number): Box[] => {
    const out: Box[] = []
    for (const slot of slotsOfRow(row)) {
      if (sk.slots[slot]?.kind === 'column') continue
      for (const [top, bottom] of sk.spans[slot] ?? []) {
        out.push({ x: xOf(slot), y: top, w: slotW(slot), h: bottom - top })
      }
    }
    for (const id of sk.order) {
      if (rowOf(slotOf(id)) !== row) continue
      const box = raw(id)
      out.push(box)
      for (const { off, x, w } of (sk.above.get(id) ?? NO_STACK).slots) {
        out.push({ x: box.x + x, y: box.y - off - G.dockH, w, h: G.dockH })
      }
      for (const { off, x, w } of (sk.below.get(id) ?? NO_STACK).slots) {
        out.push({ x: box.x + x, y: box.y + box.h + off, w, h: G.dockH })
      }
      const marks = sk.sorted.marks.get(id) ?? EMPTY_MARKS
      if (marks.memory) {
        out.push({ x: box.x + G.memoryLeft, y: box.y - G.markRise, w: G.memoryW, h: G.markRise })
      }
      if (marks.executor) {
        const x = box.x + G.executorLeft
        out.push({ x, y: box.y - G.markRise, w: G.executorW, h: G.markRise })
      }
      if (marks.files > 0) {
        const x = box.x + box.w - G.markRight - G.markW
        out.push({ x, y: box.y + box.h, w: G.markW, h: G.markDrop })
      }
      if (marks.pause) {
        out.push({ x: box.x + box.w - G.pauseIn, y: box.y + box.h, w: G.pauseW, h: G.pauseDrop })
      }
    }
    return out
  }
  const freeAt = (y: number, from: number, to: number): boolean =>
    sk.spans
      .slice(from, to)
      .every((spans) => spans.every(([top, bottom]) => y < top - 10 || y > bottom + 10))

  // 1. 每条线怎么走（骨架坐标里定，和每排上下挪多少无关）；横段按排收起来分道。
  const lines: ShowLine[] = []
  const routes: Route[] = []
  const asks: LaneAsk[][] = Array.from({ length: rows }, () => [])
  const ask = (row: number, one: LaneAsk): number => {
    asks[row]?.push(one)
    return (asks[row]?.length ?? 1) - 1
  }
  const backs = sk.flow
    .filter((line) => line.back)
    .sort(
      (a, b) =>
        (sk.column.get(a.source) ?? 0) -
          (sk.column.get(a.target) ?? 0) -
          ((sk.column.get(b.source) ?? 0) - (sk.column.get(b.target) ?? 0)) ||
        (sk.rank.get(a.target) ?? 0) - (sk.rank.get(b.target) ?? 0),
    )
  // 几条回边的竖段错开一点，不叠在一起。
  const nudgeOf = (index: number): number => (index % 3) * 5
  // 往下换行的线在出发步骤右边竖着走：右下角骑着「微停」团子的，再往右让开它。
  const downJog = (id: string): number =>
    G.wrapJog + (sk.sorted.marks.get(id)?.pause === true ? G.pauseJog : 0)

  // 断开画的线先定下来：两头占的地方要算进排距，上方的横段也要让开它们。
  const cutOf = new Map<FlowLine, CutRoute>()
  const busy = new Map<number, Box[]>()
  const outs = new Map<string, number>()
  const ins = new Map<string, number>()
  const planCut = (flow: FlowLine, nudge: number): void => {
    const ss = slotOf(flow.source)
    const ts = slotOf(flow.target)
    if (!isCut(starts, ss, ts)) return
    const s = raw(flow.source)
    const t = raw(flow.target)
    // 同一步出去、进来的几条断线竖段错开。
    const no = outs.get(flow.source) ?? 0
    const ni = ins.get(flow.target) ?? 0
    outs.set(flow.source, no + 1)
    ins.set(flow.target, ni + 1)
    const outX = flow.back ? s.x + s.w + 18 + nudge : s.x + s.w + downJog(flow.source) + no * 10
    const inX = flow.back ? t.x - G.loopDrop + nudge : t.x - G.wrapJog - ni * 10
    const row = rowOf(ss)
    const rowBusy = busy.get(row) ?? busyOf(row)
    busy.set(row, rowBusy)
    const line = makeLine(flow)
    const chipW = chipWidth(line)
    const { fold } = markParts(line)
    const ends = cutEnds({ s, t, outX, inX, down: !flow.back, chipW, fold }, rowBusy)
    const reach = chipW === null ? 4 : chipW / 2 + 40
    stubs[row]?.push({
      x1: outX - reach,
      x2: outX + reach,
      top: Math.min(s.y, ends.headEnd),
      bottom: Math.max(s.y + s.h, ends.headEnd),
    })
    stubs[rowOf(ts)]?.push({
      x1: inX - 4,
      x2: inX + 4,
      top: Math.min(t.y, ends.tailStart),
      bottom: Math.max(t.y + t.h, ends.tailStart),
    })
    cutOf.set(flow, {
      outX,
      inX,
      down: !flow.back,
      gapRow: flow.back ? row : rowOf(ts),
      ends,
    })
  }
  backs.forEach((flow, index) => {
    planCut(flow, nudgeOf(index))
  })
  for (const flow of sk.flow) if (!flow.back) planCut(flow, 0)

  backs.forEach((flow, index) => {
    const line = makeLine(flow)
    const cut = cutOf.get(flow)
    if (cut !== undefined) {
      routes.push({ kind: 'cut', line, cut })
      lines.push(line)
      return
    }
    const s = raw(flow.source)
    const t = raw(flow.target)
    const ss = slotOf(flow.source)
    const ts = slotOf(flow.target)
    const nudge = nudgeOf(index)
    const outX = s.x + s.w + 18 + nudge
    const dropX = t.x - G.loopDrop + nudge
    const x1 = Math.min(dropX, outX)
    const x2 = Math.max(dropX, outX)
    // 同一排：从两头之间的几列上方绕回去；不同排：从后一排上方横过去。
    const row = Math.max(rowOf(ss), rowOf(ts))
    const floor =
      rowOf(ss) === rowOf(ts)
        ? spanTop(Math.min(ss, ts), Math.max(ss, ts) + 1)
        : rowTopOver(row, x1, x2)
    routes.push({
      kind: 'lane',
      line,
      row,
      ask: ask(row, { x1, x2, floor: floor - G.loopGap, chipW: chipWidth(line) }),
      points: (ly, sb, tb) => [
        [sb.x + sb.w, sb.y + sb.h / 2],
        [outX, sb.y + sb.h / 2],
        [outX, ly],
        [dropX, ly],
        [dropX, tb.y + tb.h / 2],
        [tb.x, tb.y + tb.h / 2],
      ],
    })
    lines.push(line)
  })
  for (const flow of sk.flow) {
    if (flow.back) continue
    const line = makeLine(flow)
    lines.push(line)
    const cut = cutOf.get(flow)
    if (cut !== undefined) {
      routes.push({ kind: 'cut', line, cut })
      continue
    }
    const s = raw(flow.source)
    const t = raw(flow.target)
    const ss = slotOf(flow.source)
    const ts = slotOf(flow.target)
    const sx = s.x + s.w
    const sy = s.y + s.h / 2
    const ty = t.y + t.h / 2
    const chipW = chipWidth(line)
    if (rowOf(ss) !== rowOf(ts)) {
      // 换排（两排之间从左往右）：出发步骤右边竖下去，在目标那一排上方横过去，再从目标左边落下。
      const outX = sx + downJog(flow.source)
      const inX = t.x - G.wrapJog
      const row = rowOf(ts)
      const x1 = Math.min(outX, inX)
      const x2 = Math.max(outX, inX)
      routes.push({
        kind: 'lane',
        line,
        row,
        ask: ask(row, { x1, x2, floor: rowTopOver(row, x1, x2) - 24, chipW }),
        points: (ly, sb, tb) => [
          [sb.x + sb.w, sb.y + sb.h / 2],
          [outX, sb.y + sb.h / 2],
          [outX, ly],
          [inX, ly],
          [inX, tb.y + tb.h / 2],
          [tb.x, tb.y + tb.h / 2],
        ],
      })
    } else if (ts === ss + 1 || freeAt(sy, ss + 1, ts)) {
      // 相邻两列，或中间几列在出发的高度上是空的：横着走到目标前的空隙里再拐。
      routes.push({ kind: 'bend', line, mx: t.x - halfBefore(ts) })
    } else if (freeAt(ty, ss + 1, ts)) {
      routes.push({ kind: 'bend', line, mx: sx + halfBefore(ss + 1) })
    } else {
      // 中间几列都挡着：从它们上方越过去（和回边一起分道）。
      const x1 = sx + halfBefore(ss + 1)
      const x2 = t.x - halfBefore(ts)
      routes.push({
        kind: 'lane',
        line,
        row: rowOf(ss),
        ask: ask(rowOf(ss), { x1, x2, floor: spanTop(ss + 1, ts) - 24, chipW }),
        points: (ly, sb, tb) => [
          [sb.x + sb.w, sb.y + sb.h / 2],
          [x1, sb.y + sb.h / 2],
          [x1, ly],
          [x2, ly],
          [x2, tb.y + tb.h / 2],
          [tb.x, tb.y + tb.h / 2],
        ],
      })
    }
  }
  const lanes: Lane[][] = asks.map((list) => laneUp(list, G.loopStep))

  // 2. 每排上下挪多少：上一排的底往下隔一段，是这一排（连同上方横段、小字）的顶。
  //    断开画的线的中段（悬停才露出来）从两排之间的正中横过去，不占道。
  const shift: number[] = []
  const gapMid: number[] = []
  let floorY = 0
  for (let row = 0; row < rows; row += 1) {
    const spans = [
      ...slotsOfRow(row).flatMap((i) => sk.spans[i] ?? []),
      ...(stubs[row] ?? []).map((s) => [s.top, s.bottom] as const),
    ]
    const laneTops = (lanes[row] ?? []).map((lane, i) =>
      asks[row]?.[i]?.chipW === null ? lane.y - 4 : lane.y - CHIP_H / 2 - 2,
    )
    const top = Math.min(...spans.map((span) => span[0]), ...laneTops)
    const bottom = Math.max(...spans.map((span) => span[1]))
    const dy = row === 0 ? 0 : floorY + G.rowGap - top
    shift.push(dy)
    gapMid.push(floorY + G.rowGap / 2)
    floorY = bottom + dy
  }
  const flowBottom = floorY
  const shiftOf = (slot: number): number => shift[rowOf(slot)] ?? 0
  const extent = new Extent()

  // 3. 步骤、停靠条。
  const steps: ShowStep[] = sk.order.map((id, index) => {
    const box = raw(id)
    const slot = slotOf(id)
    return {
      id,
      num: index + 1,
      column: sk.column.get(id) ?? 0,
      ...box,
      y: box.y + shiftOf(slot),
      entry: (sk.preds.get(id) ?? []).length === 0,
      marks: sk.sorted.marks.get(id) ?? EMPTY_MARKS,
    }
  })
  const stepOf = new Map(steps.map((step) => [step.id, step]))
  const docks: ShowDock[] = []
  const pushDock = (item: Placed, side: 'above' | 'below', step: string, box: Box): void => {
    docks.push({
      id: item.id,
      node: item.node,
      item: item.item,
      kind: item.kind,
      side,
      step,
      wide: item.wide,
      others: item.related.filter((id) => id !== step),
      ...box,
    })
    extent.add(box.x, box.y, box.w, box.h)
  }
  for (const step of steps) {
    extent.add(step.x, step.y, step.w, step.h)
    for (const side of ['above', 'below'] as const) {
      const stack = (side === 'above' ? sk.above : sk.below).get(step.id) ?? NO_STACK
      for (const { item, off, x, w } of stack.slots) {
        // 往外量的距离换成画布上的 y：上方从步骤上沿往上，下方从下沿往下。
        const y = side === 'above' ? step.y - off - G.dockH : step.y + step.h + off
        pushDock(item, side, step.id, { x: step.x + x, y, w, h: G.dockH })
      }
    }
  }
  const head = steps[0] as ShowStep

  // 4. 「全流程」框、排在左边一列的触发卡、入口。
  let wide: Box | null = null
  const wideSlot = sk.slots.findIndex((slot) => slot.kind === 'wide')
  if (sk.wide !== null && wideSlot >= 0) {
    const h = sk.wide.height + G.groupPad
    const w = slotW(wideSlot)
    wide = { x: xOf(wideSlot), y: head.y + head.h - h, w, h }
    extent.add(wide.x, wide.y - 8, wide.w, wide.h + 8)
    for (const { item, off, x, w } of sk.wide.slots) {
      pushDock(item, 'above', head.id, {
        x: wide.x + G.groupPad + x,
        y: wide.y + off,
        w,
        h: G.dockH,
      })
    }
  }
  const entries: ShowEntry[] = steps
    .filter((step) => step.entry)
    .map((step) => ({ step: step.id, x: step.x - G.entry, y: step.y + step.h / 2 }))
  for (const entry of entries) extent.add(entry.x - 8, entry.y - 8, 16, 16)
  const first = entries[0]
  const into: Pt | undefined = first === undefined ? undefined : [first.x, first.y]
  let triggers: ShowTrigger[] = []
  const triggerSlot = sk.slots.findIndex((slot) => slot.kind === 'trigger')
  if (sk.triggers?.kind === 'side' && triggerSlot >= 0) {
    const top = sk.triggers.top + shiftOf(triggerSlot)
    triggers = sideTriggers(sk.sorted.triggers, xOf(triggerSlot), slotW(triggerSlot), top, into)
    for (const box of triggers) extent.add(box.x, box.y, box.w, box.h)
  }

  // 5. 线：横段换成画布上的高度，补上路径和小字。
  const chipsPlaced: ChipBox[] = []
  // 断线的条件签已经定了位置：先记上，骨架里的线的小字让开它们。
  for (const route of routes) {
    if (route.kind !== 'cut' || route.cut.ends.chip === null) continue
    const [x, y] = route.cut.ends.chip
    const w = chipWidth(route.line) ?? 0
    chipsPlaced.push({ x, y: y + (shift[rowOf(slotOf(route.line.source))] ?? 0), w })
  }
  interface BendItem {
    line: ShowLine
    chipW: number
    sx: number
    sy: number
    tx: number
    ty: number
    mx: number
  }
  const bendBundles = new Map<string, BendItem[]>()
  for (const route of routes) {
    const line = route.line
    const s = stepOf.get(line.source) as ShowStep
    const t = stepOf.get(line.target) as ShowStep
    if (route.kind === 'cut') {
      const { outX, inX, ends, gapRow } = route.cut
      const shiftS = shift[rowOf(slotOf(line.source))] ?? 0
      const shiftT = shift[rowOf(slotOf(line.target))] ?? 0
      const { full, cut } = cutPaths(
        s,
        t,
        outX,
        inX,
        ends.headEnd + shiftS,
        ends.tailStart + shiftT,
        gapMid[gapRow] ?? 0,
      )
      for (const [x, y] of full) extent.add(x, y)
      line.path = orthPath(full)
      line.drawn = leadPath(full, G.leadIn)
      line.cut = cut
      if (ends.chip !== null) {
        line.chip = { x: ends.chip[0], y: ends.chip[1] + shiftS }
        const w = chipWidth(line) ?? 0
        extent.add(line.chip.x - w / 2, line.chip.y - CHIP_H / 2, w, CHIP_H)
      }
      continue
    }
    if (route.kind === 'lane') {
      const lane = lanes[route.row]?.[route.ask] as Lane
      const ly = lane.y + (shift[route.row] ?? 0)
      const points = route.points(ly, s, t)
      for (const [x, y] of points) extent.add(x, y)
      line.path = orthPath(points)
      line.drawn = leadPath(points, G.leadIn)
      const chipW = asks[route.row]?.[route.ask]?.chipW ?? null
      if (chipW !== null) {
        line.chip = { x: lane.chipX, y: ly }
        chipsPlaced.push({ x: lane.chipX, y: ly, w: chipW })
        extent.add(lane.chipX - chipW / 2, ly - CHIP_H / 2, chipW, CHIP_H)
      }
      continue
    }
    // 横 → 竖 → 横。小字依次试：进目标前那一小段、出发那一小段、竖段中间
    // （几条进同一步骤时末段共用，小字换到各自那一段上）；齐平的直线先试正中。
    // 列间空隙窄，横的两小段放不下小字时先试竖段（放在横段上会压到卡片）。
    const sx = s.x + s.w
    const sy = s.y + s.h / 2
    const tx = t.x
    const ty = t.y + t.h / 2
    const mx = route.mx
    const bend: Pt[] = [
      [sx, sy],
      [mx, sy],
      [mx, ty],
      [tx, ty],
    ]
    line.path = orthPath(bend)
    line.drawn = leadPath(bend, G.leadIn)
    const chipW = chipWidth(line)
    if (chipW === null) continue
    const key = `${line.source}\0${line.target}`
    const item: BendItem = { line, chipW, sx, sy, tx, ty, mx }
    const bundle = bendBundles.get(key)
    if (bundle === undefined) bendBundles.set(key, [item])
    else bundle.push(item)
  }
  for (const bundle of bendBundles.values()) {
    const { sx, sy, tx, ty, mx } = bundle[0] as BendItem
    const maxW = Math.max(...bundle.map((item) => item.chipW))
    const tail = { x: (mx + tx) / 2, y: ty }
    const headAt = { x: (sx + mx) / 2, y: sy }
    const fits = (length: number): boolean => maxW + 8 <= length
    // 竖段短时小字也盖住两个拐角，总比压到卡片好（空隙按小字放宽过）。
    const upright = { x: mx, y: (sy + ty) / 2 }
    const candidates =
      sy === ty
        ? [
            { x: (sx + tx) / 2, y: ty },
            ...(fits(tx - mx) ? [tail] : []),
            ...(fits(mx - sx) ? [headAt] : []),
          ]
        : [
            ...(fits(tx - mx) ? [tail] : []),
            ...(fits(mx - sx) ? [headAt] : []),
            upright,
            tail,
            headAt,
          ]
    const spots = placeChipStack(
      candidates,
      bundle.map((item) => item.chipW),
      chipsPlaced,
    )
    bundle.forEach((item, index) => {
      const spot = spots[index] as { x: number; y: number }
      item.line.chip = spot
      extent.add(spot.x - item.chipW / 2, spot.y - CHIP_H / 2, item.chipW, CHIP_H)
    })
  }

  // 6. 触发卡多了：流程（连同线和小字）都摆好了，排到它上方。
  let triggerBand: ShowTriggerBand | null = null
  if (sk.triggers?.kind === 'band') {
    const placed = bandTriggers(sk.sorted.triggers, extent.box(), into)
    triggers = placed.triggers
    triggerBand = placed.band
    const box = placed.band.box
    // 框顶压着「触发」几个字，往上多算一点。
    extent.add(box.x, box.y - 8, box.w, box.h + 8)
  }

  // 7. 展台：流程下面，一排不超过流程宽。
  const flowW = (colX[widest - 1] ?? 0) + colW(widest - 1)
  const boards = placeStage(
    [...sk.sorted.boards].sort(
      (a, b) =>
        (a.step === null ? Number.MAX_SAFE_INTEGER : (sk.rank.get(a.step) ?? 0)) -
        (b.step === null ? Number.MAX_SAFE_INTEGER : (sk.rank.get(b.step) ?? 0)),
    ),
    0,
    flowW,
    flowBottom + G.stageGap,
  )
  for (const board of boards) extent.add(board.x, board.y, board.w, board.h)

  return {
    steps,
    docks,
    boards,
    triggers,
    triggerBand,
    entries,
    lines,
    links: hoverLinks(sk, docks, boards, stepOf),
    wide,
    order: sk.order,
    perRow: widest,
    bounds: extent.box(),
  }
}

/** 镂空的两种外观把虚线框画在卡外多远（和展示卡样式里的 `--wl-frame-out` 一致）；有卡面的就在卡边上。 */
const frameOut = (look: ViewLook): number =>
  look === 'clear' || look === 'bare' ? SHOW_GEO.boardFrameOut : 0

/**
 * 写看板的线从步骤下沿哪儿出来：下方的停靠条、文件小猫之间留着一道竖缝的话，从离正中最近的那道缝出来，
 * 线贴着步骤、从它们旁边垂下去；整排占满了就从最下面一排停靠条的正中、贴着它的下沿出来。
 */
function boardExit(step: ShowStep, sk: Skeleton): Pt {
  const G = SHOW_GEO
  const stack = sk.below.get(step.id) ?? NO_STACK
  const taken: [number, number][] = stack.slots.map(({ x, w }) => [x, x + w])
  if (step.marks.files > 0) taken.push([step.w - G.markRight - G.markW, step.w - G.markRight])
  if (step.marks.pause) taken.push([step.w - G.pauseIn, step.w - G.pauseIn + G.pauseW])
  const clear = (x: number): boolean =>
    taken.every(([left, right]) => x < left - G.boardLinkPad || x > right + G.boardLinkPad)
  const mid = Math.round(step.w / 2)
  for (let d = 0; d <= mid - G.radius; d += 2) {
    for (const x of [mid - d, mid + d]) if (clear(x)) return [step.x + x, step.y + step.h]
  }
  const last = stack.slots.reduce((most, slot) => Math.max(most, slot.off), 0)
  const row = stack.slots.filter((slot) => slot.off === last)
  const left = Math.min(...row.map((slot) => slot.x))
  const right = Math.max(...row.map((slot) => slot.x + slot.w))
  return [step.x + Math.round((left + right) / 2), step.y + step.h + last + G.dockH]
}

/** 悬停虚线：没停在这一步上的停靠条 → 读它的步骤，写它的步骤 → 停靠条，写看板的步骤 → 看板。 */
function hoverLinks(
  sk: Skeleton,
  docks: readonly ShowDock[],
  boards: readonly ShowBoard[],
  stepOf: ReadonlyMap<string, ShowStep>,
): ShowLink[] {
  const links: ShowLink[] = []
  const placedOf = new Map(sk.sorted.docks.map((item) => [item.id, item]))
  for (const dock of docks) {
    for (const other of dock.others) {
      const step = stepOf.get(other)
      if (step === undefined) continue
      const sy = step.y + step.h / 2
      const dy = dock.y + dock.h / 2
      const placed = placedOf.get(dock.id)
      const access: ShowLink['access'] =
        dock.kind === 'input'
          ? 'ask'
          : placed?.updates.includes(other) === true
            ? 'update'
            : placed?.writers.includes(other) === true
              ? 'produce'
              : 'read'
      // 线的方向就是东西流动的方向（长出来、收回去都顺着它）：读和提问是资料 → 步骤，产出是步骤 → 资料。
      const [from, into]: [Pt, Pt] =
        step.x > dock.x
          ? [
              [dock.x + dock.w, dy],
              [step.x, sy],
            ]
          : step.x < dock.x
            ? [
                [dock.x, dy],
                [step.x + step.w, sy],
              ]
            : [
                [dock.x + dock.w, dy],
                [step.x + step.w, sy],
              ]
      const bulge = step.x === dock.x ? 44 : undefined
      const path = access === 'produce' ? curve(into, from, bulge) : curve(from, into, bulge)
      links.push({
        id: `${dock.id}|${other}`,
        step: other,
        to: dock.id,
        access,
        path,
        reach: Math.round(polyLength([from, into])),
      })
    }
  }
  for (const board of boards) {
    const writers =
      board.writers.length > 0 ? board.writers : board.step === null ? [] : [board.step]
    // 镂空的看板，虚线框画在卡外：线接到框上，不戳进去。
    const top = board.y - frameOut(board.display.look ?? sk.look)
    for (const writer of writers) {
      const step = stepOf.get(writer)
      if (step === undefined) continue
      const [cx, from] = boardExit(step, sk)
      const midY = board.y - 18
      const bx = board.x + 14
      const route: Pt[] = [
        [cx, from],
        [cx, midY],
        [bx, midY],
        [bx, top],
      ]
      links.push({
        id: `${board.id}|${writer}`,
        step: writer,
        to: board.id,
        access: 'board',
        path: orthPath(route),
        reach: Math.round(polyLength(route)),
      })
    }
  }
  return links
}

// ─────────────────────────────────────────────────────────────
// 主函数
// ─────────────────────────────────────────────────────────────

const EMPTY: ShowLayout = {
  steps: [],
  docks: [],
  boards: [],
  triggers: [],
  triggerBand: null,
  entries: [],
  lines: [],
  links: [],
  wide: null,
  order: [],
  perRow: 0,
  bounds: { x: 0, y: 0, w: 0, h: 0 },
}

/**
 * 算展示布局。`dockWidth` 给出每个停靠条显示出来要多宽（按它码排）；`view` 是摆进去的视图大小，
 * 按它挑一排放几个位置（不给就不折行）。
 */
export function showLayout(
  doc: WorkflowDocument,
  analysis: GraphAnalysis,
  pick: ShowPick,
  dockWidth: DockWidth,
  view: ShowView = UNBOUNDED,
  look: ViewLook = 'card',
): ShowLayout {
  const sk = skeleton(doc, analysis, pick, dockWidth, look)
  if (sk === null) return EMPTY
  const count = sk.slots.length
  // 第一列步骤和「全流程」、触发留在第一排（触发连着第一步）。
  const least = Math.min(count, sk.lead + 1)
  const fitOf = (b: Box): number => Math.min(1, view.w / b.w, view.h / b.h)
  let best: Even | null = null
  let last = 0
  let worse = 0
  // 排数从少到多试（均分：一排几个取那个排数下最少的，各排一样满）；一样大时排数少的优先。
  // 排数越多越窄越高，缩放先变大后变小：连着两次变小就不往下试了。
  for (let rows = 1; rows <= count; rows += 1) {
    const perRow = Math.max(least, Math.ceil(count / rows))
    if (perRow === last) continue
    last = perRow
    const layout = arrange(sk, evenStarts(count, perRow))
    const fit = fitOf(layout.bounds)
    if (best === null || fit > best.fit + 0.001) {
      best = { layout, fit, perRow }
      worse = 0
    } else if (fit < best.fit - 0.001) {
      worse += 1
    }
    if (fit >= 1 || perRow === least || worse >= 2) break
  }
  return refold(sk, best as Even, least, fitOf)
}

/** 均分折出来的样子。 */
interface Even {
  layout: ShowLayout
  fit: number
  perRow: number
}

/** 挑出来的折法最多真摆几种（估的缩放够、摆出来不够时换下一种）。 */
const REFOLD_TRIES = 3

/**
 * 排数定了以后换个折法：每排几个位置在「均分 ±1」里挑，断开的线最少的优先（{@link folds}）；
 * 缩放不能比均分小（一屏放得下时都是 1，随便挑）。最好的就是均分时直接用均分。
 */
function refold(sk: Skeleton, even: Even, least: number, fitOf: (b: Box) => number): ShowLayout {
  const count = sk.slots.length
  if (count <= even.perRow) return even.layout
  const pitch = SHOW_GEO.stepW + SHOW_GEO.colGap
  const lines: FoldLine[] = sk.flow.map((flow) => ({
    from: slotOfIn(sk, flow.source),
    to: slotOfIn(sk, flow.target),
  }))
  const plain = evenStarts(count, even.perRow).join(',')
  const b = even.layout.bounds
  let tries = 0
  for (const fold of folds(count, even.perRow, least, lines)) {
    if (fold.starts.join(',') === plain) return even.layout
    // 先按宽了几格估一下缩放，明显不够的不用真摆。
    const wider = Math.max(0, fold.widest - even.perRow) * pitch
    if (fitOf({ ...b, w: b.w + wider }) < even.fit - 0.001) continue
    const layout = arrange(sk, fold.starts)
    if (fitOf(layout.bounds) >= even.fit - 0.001) return layout
    tries += 1
    if (tries >= REFOLD_TRIES) break
  }
  return even.layout
}
