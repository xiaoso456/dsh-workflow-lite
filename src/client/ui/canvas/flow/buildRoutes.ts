/**
 * dsh-workflow-lite — 画布上各条线的走法：每条线挂在哪两个连接点上、绕不绕行、并排的线怎么分道、牌子怎么错开，
 * 同一对卡片之间的几条直连流程线的牌子怎么叠开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/flow/buildRoutes
 */

import { idKey } from '../../../../shared/model.ts'
import { edgeKind, nodeIndex } from '../../../../shared/resources.ts'
import type { Point, WorkflowDocument, WorkflowNode } from '../../../../shared/types.ts'
import { type Bus, findBuses } from '../../../model/bus.ts'
import { cardRect, type Size, type SizeTable } from '../../../model/canvasGeometry.ts'
import { type Chip, nudge, placeChips, type Track } from '../../../model/nudge.ts'
import { LOOP_REACH, type Rect, stackChips } from '../../../model/route.ts'
import { type Corridor, type EdgeRoute, routeEdge } from '../lines/route.ts'
import type { LaneShift } from '../types.ts'

/** 没在拖卡片时挑好的各条线的走法：拖动中或局部卡片量出新尺寸时，未受影响的线照用（见 `buildRoutes`）。 */
export interface RouteBase {
  doc: WorkflowDocument
  sized: number
  rects: ReadonlyMap<string, Rect>
  buses: ReadonlyMap<string, Bus>
  routes: Map<string, EdgeRoute | null>
}

interface DocRouteCache {
  sizes: ReadonlyMap<string, Size>
  rects: ReadonlyMap<string, Rect>
  buses: ReadonlyMap<string, Bus>
  routes: Map<string, EdgeRoute | null>
  result: CanvasRoutes
}

const docRouteCache = new WeakMap<WorkflowDocument, DocRouteCache>()

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

function sameBus(a: Bus | undefined, b: Bus | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  return a.trunk === b.trunk && sameSet(a.reads, b.reads) && sameSet(a.writes, b.writes)
}

function sameRect(a: Rect | undefined, b: Rect | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function rectShrank(before: Rect, after: Rect): boolean {
  return (
    after.x > before.x ||
    after.y > before.y ||
    after.x + after.w < before.x + before.w ||
    after.y + after.h < before.y + before.h
  )
}

function overlapsSpan(a: Rect, b: Rect, boxes: readonly Rect[]): boolean {
  const left = Math.min(a.x, b.x) - LOOP_REACH
  const top = Math.min(a.y, b.y) - LOOP_REACH
  const right = Math.max(a.x + a.w, b.x + b.w) + LOOP_REACH
  const bottom = Math.max(a.y + a.h, b.y + b.h) + LOOP_REACH
  for (const box of boxes) {
    if (box.x <= right && box.x + box.w >= left && box.y <= bottom && box.y + box.h >= top) {
      return true
    }
  }
  return false
}

function sameSizes(a: ReadonlyMap<string, Size>, b: SizeTable): boolean {
  if (a.size !== b.size) return false
  for (const [id, size] of a) {
    const other = b.get(id)
    if (other === undefined || other.width !== size.width || other.height !== size.height) {
      return false
    }
  }
  return true
}

export interface RoutesInput {
  doc: WorkflowDocument
  /** 拖动中的临时坐标。 */
  dragging: Record<string, Point>
  /** 卡片尺寸量出来 / 变了就加一。 */
  sized: number
  /** 量出来的卡片尺寸（见 `useCardSizes`）。 */
  sizes: SizeTable
  routeBase: React.MutableRefObject<RouteBase | null>
}

/**
 * 每条读写线挂在哪两个连接点上（按两张卡当下的位置挑，见 model/route.ts），
 * 以及每张卡上哪些点挂着线（备用的点只有挂上线才显示）。拖动中的卡按临时坐标算，线实时换点。
 */
export function buildRoutes({ doc, dragging, sized, sizes, routeBase }: RoutesInput) {
  const movedIds = new Set(Object.keys(dragging).map(idKey))
  if (movedIds.size === 0) {
    const hit = docRouteCache.get(doc)
    if (hit !== undefined && sameSizes(hit.sizes, sizes)) {
      routeBase.current = { doc, sized, rects: hit.rects, buses: hit.buses, routes: hit.routes }
      return hit.result
    }
  }
  const index = nodeIndex(doc)
  const rectFor = (node: WorkflowNode): Rect => cardRect(node, sizes, dragging[node.id])
  const handles = new Map<string, { source: string; target: string }>()
  const used = new Map<string, string[]>()
  const lanes = new Map<string, number>()
  /** 改走绕行直角折线的读写线：折点（含两头）。 */
  const bends = new Map<string, [number, number][]>()
  const rects = new Map(doc.nodes.map((node) => [idKey(node.id), rectFor(node)]))
  const boxes = [...rects.values()]
  // 摆在用到它的几个步骤上方的卡：读写线走总线（见 model/bus.ts）。
  const buses = findBuses(doc, index, rects)
  /** 直角走的线（走廊线、绕行折线、写线的树干）：挑完路之后统一分道，不同颜色的不叠在一条道上。 */
  const tracks: Track[] = []
  const corridors = new Map<string, Corridor>()
  /** 直连的流程线按两头的那对卡片归拢：一对之间不止一条的画成一条线，牌子叠开。 */
  const bundles = new Map<string, { id: string; rows: number }[]>()
  const directs = new Map<string, NonNullable<EdgeRoute['direct']>>()
  // 增量复用上一版走线（统一覆盖拖动中与平移/缩放刚量出少量卡片尺寸两种情形）：
  // 只重算两头变动、总线变动、被变动卡片压到、或（非拖动时）绕行区里恰好有障碍卡片缩小的线。
  const base = routeBase.current
  const canReuse =
    base !== null && base.doc === doc && (movedIds.size > 0 ? base.sized === sized : true)
  const reuse = canReuse ? base.routes : null
  const changedIds = new Set<string>(movedIds)
  const changedRects: Rect[] = []
  const shrunkRects: Rect[] = []
  const changedBusCards = new Set<string>()
  if (canReuse) {
    if (movedIds.size > 0) {
      for (const id of movedIds) {
        const rect = rects.get(id)
        if (rect !== undefined) changedRects.push(rect)
      }
    } else {
      for (const [id, rect] of rects) {
        const prev = base.rects.get(id)
        if (sameRect(prev, rect)) continue
        changedIds.add(id)
        changedRects.push(rect)
        if (prev !== undefined) {
          changedRects.push(prev)
          if (rectShrank(prev, rect)) shrunkRects.push(prev)
        }
      }
    }
    const busKeys = new Set([...base.buses.keys(), ...buses.keys()])
    for (const key of busKeys) {
      if (!sameBus(base.buses.get(key), buses.get(key))) changedBusCards.add(key)
    }
  }
  const picked = new Map<string, EdgeRoute | null>()
  for (const edge of doc.edges) {
    const src = idKey(edge.source)
    const tgt = idKey(edge.target)
    const cached = reuse?.get(edge.id)
    let keep =
      cached !== undefined &&
      !changedIds.has(src) &&
      !changedIds.has(tgt) &&
      !changedBusCards.has(src) &&
      !changedBusCards.has(tgt) &&
      (cached === null || !cached.hitBy(changedRects))
    if (
      keep &&
      movedIds.size === 0 &&
      shrunkRects.length > 0 &&
      cached !== null &&
      cached !== undefined &&
      (cached.lane !== undefined || cached.bend !== undefined)
    ) {
      const from = rects.get(src)
      const to = rects.get(tgt)
      if (from !== undefined && to !== undefined && overlapsSpan(from, to, shrunkRects)) {
        keep = false
      }
    }
    const route = keep
      ? (cached as EdgeRoute | null)
      : routeEdge(edge, edgeKind(index, edge), rects, boxes, buses)
    picked.set(edge.id, route)
    if (route === null) continue
    if (route.lane !== undefined) lanes.set(edge.id, route.lane)
    if (route.corridor !== undefined) corridors.set(edge.id, route.corridor)
    if (route.bend !== undefined) bends.set(edge.id, route.bend)
    if (route.track !== undefined) tracks.push(route.track)
    if (route.direct !== undefined) {
      directs.set(edge.id, route.direct)
      const bundle = bundles.get(route.direct.pair)
      if (bundle === undefined)
        bundles.set(route.direct.pair, [{ id: edge.id, rows: route.direct.rows }])
      else bundle.push({ id: edge.id, rows: route.direct.rows })
    }
    if (route.handles !== undefined) handles.set(edge.id, route.handles)
    for (const [nodeId, handle] of route.marks ?? []) {
      const list = used.get(idKey(nodeId)) ?? []
      if (!list.includes(handle)) list.push(handle)
      used.set(idKey(nodeId), list)
    }
  }
  if (movedIds.size === 0) routeBase.current = { doc, sized, rects, buses, routes: picked }
  const shifts = new Map<string, LaneShift>()
  for (const [id, points] of nudge(tracks, boxes)) {
    const corridor = corridors.get(id)
    if (corridor === undefined) {
      bends.set(id, points)
      continue
    }
    const [, outer, lane, inner] = points as [number, number][]
    if (outer === undefined || lane === undefined || inner === undefined) continue
    lanes.set(id, lane[1])
    shifts.set(id, { out: outer[0] - corridor.right, in: inner[0] - corridor.left })
  }
  // 并排走同一段走廊的线，牌子沿走廊错开，不一块压住一块。
  const chips: Chip[] = []
  for (const [id, corridor] of corridors) {
    const lane = lanes.get(id)
    if (lane === undefined || corridor.chip === null) continue
    const shift = shifts.get(id)
    const right = corridor.right + (shift?.out ?? 0)
    const left = corridor.left + (shift?.in ?? 0)
    chips.push({
      id,
      y: lane,
      from: left,
      to: right,
      prefer: corridor.back ? left + (right - left) * 0.3 : (left + right) / 2,
      width: corridor.chip,
    })
  }
  const labels = placeChips(chips)
  // 走廊线从上下拐进一张卡时竖着落下来的那段：两头齐平的直连线，牌子挪到它左边那截空当的正中，不压在竖段上。
  const legs = new Map<string, number>()
  for (const [id, corridor] of corridors) {
    if (corridor.back) continue
    const x = corridor.left + (shifts.get(id)?.in ?? 0)
    legs.set(corridor.target, Math.min(legs.get(corridor.target) ?? Infinity, x))
  }
  for (const [id, direct] of directs) {
    const leg = legs.get(direct.target)
    if (direct.rows === 0 || !direct.flat || leg === undefined) continue
    if (leg > direct.sx && leg < direct.tx) labels.set(id, (direct.sx + leg) / 2)
  }
  const chipShifts = new Map<string, number>()
  for (const bundle of bundles.values()) {
    if (bundle.length < 2) continue
    const offsets = stackChips(bundle.map((line) => line.rows))
    bundle.forEach((line, at) => {
      chipShifts.set(line.id, offsets[at] as number)
    })
  }
  const result = { handles, used, lanes, bends, shifts, labels, chipShifts }
  if (movedIds.size === 0) {
    docRouteCache.set(doc, { sizes: new Map(sizes), rects, buses, routes: picked, result })
  }
  return result
}

export interface CanvasRoutes {
  handles: Map<string, { source: string; target: string }>
  used: Map<string, string[]>
  lanes: Map<string, number>
  bends: Map<string, [number, number][]>
  shifts: Map<string, LaneShift>
  labels: Map<string, number>
  chipShifts: Map<string, number>
}
