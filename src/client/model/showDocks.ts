/**
 * dsh-workflow-lite — 展示模式里步骤以外的东西停在哪（{@link showLayout} 用）：停靠条停在哪一步的哪一侧、
 * 哪些是「全流程」的、看板归哪一步、哪些藏起来只在步骤上留记号；以及一摞停靠条怎么码。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showDocks
 */

import type { Display } from '../../shared/display.ts'
import { displayOf } from '../../shared/display.ts'
import { dispatchedByPlugin } from '../../shared/executor.ts'
import { idKey, isInput, isResource, isStep, isTrigger } from '../../shared/model.ts'
import { edgeKind, nodeIndex, resourceGraph } from '../../shared/resources.ts'
import type { WorkflowDocument, WorkflowNode } from '../../shared/types.ts'
import { packRows } from './packRows.ts'
import { SHOW_GEO } from './showGeo.ts'
import type { DockKind, DockWidth, ShowMarks, ShowPick } from './showLayout.ts'

export const EMPTY_MARKS: ShowMarks = { memory: false, files: 0, pause: false, executor: false }

/** 一条停靠条停在哪：哪一步的哪一侧，或「全流程」。 */
export interface Placed {
  id: string
  node: string
  item: number | null
  kind: DockKind
  side: 'above' | 'below'
  step: string
  wide: boolean
  related: string[]
  writers: string[]
  /** 写它的步骤里，是「在原文件上更新」（不是整份写出）的那几个。 */
  updates: string[]
}

export interface Sorted {
  docks: Placed[]
  boards: { id: string; step: string | null; writers: string[]; display: Display }[]
  triggers: string[]
  marks: Map<string, ShowMarks>
}

/** 一样宽时停靠条的先后：提问、资料、记忆。 */
export const ABOVE_ORDER: Record<DockKind, number> = { input: 1, resource: 2, memory: 3 }

/**
 * 分类：读的停在第一个读它的步骤上方，写的停在第一个写它的步骤下方，记忆停在第一个用它的步骤上方；
 * 没有哪一步专门读写的归「全流程」（`wide`，挂在第一步名下）。看板、触发单列；关掉的类型在步骤上留记号。
 */
export function sortNodes(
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
    updates: readonly string[] = [],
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
        sorted.docks.push({ ...piece, node: node.id, kind, related, updates: [...updates], ...at })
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
    if (isStep(node)) {
      if (node.data.pauseAfter === true) mark(node.id, (m) => ({ ...m, pause: true }))
      if (dispatchedByPlugin(doc.settings, node.data)) {
        mark(node.id, (m) => ({ ...m, executor: true }))
      }
      continue
    }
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
    if (shown.has('resource')) {
      dock(
        node,
        'resource',
        writers,
        readers,
        (info?.writers ?? []).filter((writer) => writer.update).map((writer) => writer.id),
      )
    } else for (const id of writers) mark(id, (m) => ({ ...m, files: m.files + 1 }))
  }
  return sorted
}

/**
 * 码好的一摞停靠条：每条离起点多远（`off`，往外量到它靠里的那条边）、离左边多远、多宽；整摞多高（从起点量起）。
 */
export interface Stack {
  slots: { item: Placed; off: number; x: number; w: number }[]
  height: number
}

export const NO_STACK: Stack = { slots: [], height: 0 }

/**
 * 码一摞停靠条：宽度随名字，像码货一样一排排码（宽的靠里、靠左），一排不超过 `maxW`；
 * 名字放不下就一条一排，不缩。第一排离起点 `start`。
 */
export function stackDocks(
  list: readonly Placed[],
  widthOf: DockWidth,
  maxW: number,
  start: number,
): Stack {
  const G = SHOW_GEO
  const slots: Stack['slots'] = []
  let off = start
  let height = 0
  const widths = list.map((item) => Math.max(G.dockMinW, widthOf(item)))
  for (const row of packRows(widths, maxW, G.dockGap)) {
    for (const one of row) slots.push({ item: list[one.index] as Placed, off, x: one.x, w: one.w })
    height = off + G.dockH
    off = height + G.dockGap
  }
  return { slots, height }
}
