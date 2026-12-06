/**
 * dsh-workflow-lite — 展示布局缓存：按 `WorkflowDocument` 弱引用缓存最近几次排版结果，
 * 在编辑 ↔ 展示之间切来切去或反复切换同一组「显示」选项时 O(1) 复用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showLayoutCache
 */

import type { GraphAnalysis } from '../../shared/graph.ts'
import type { MemoryEntry } from '../../shared/memoryLib.ts'
import type { InputAnswer, ViewLook, WorkflowDocument } from '../../shared/types.ts'
import {
  type DockWidth,
  type ShowLayout,
  type ShowPick,
  type ShowView,
  showLayout,
} from './showLayout.ts'

export interface CachedShowLayoutInput {
  doc: WorkflowDocument
  analysis: GraphAnalysis
  pick: ShowPick
  dockWidth: DockWidth
  view: ShowView | undefined
  look: ViewLook
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
}

interface CacheEntry {
  analysis: GraphAnalysis
  pick: ShowPick
  w: number | undefined
  h: number | undefined
  look: ViewLook
  memories: readonly MemoryEntry[] | null | undefined
  answers: Readonly<Record<string, InputAnswer>> | undefined
  layout: ShowLayout
}

const MAX_ENTRIES = 4
const cache = new WeakMap<WorkflowDocument, CacheEntry[]>()

function samePick(a: ShowPick, b: ShowPick): boolean {
  if (a === b) return true
  if (a.desc !== b.desc || a.split !== b.split || a.types.length !== b.types.length) return false
  for (let i = 0; i < a.types.length; i += 1) {
    if (a.types[i] !== b.types[i]) return false
  }
  return true
}

function matches(entry: CacheEntry, input: CachedShowLayoutInput): boolean {
  return (
    entry.analysis === input.analysis &&
    entry.w === input.view?.w &&
    entry.h === input.view?.h &&
    entry.look === input.look &&
    entry.memories === input.memories &&
    entry.answers === input.answers &&
    samePick(entry.pick, input.pick)
  )
}

/**
 * 复用或计算展示布局（按 `doc` 弱引用保留最多 4 份，命中后升为最新）。
 */
export function cachedShowLayout(input: CachedShowLayoutInput): ShowLayout {
  let list = cache.get(input.doc)
  if (list !== undefined) {
    const index = list.findIndex((entry) => matches(entry, input))
    if (index >= 0) {
      const hit = list[index] as CacheEntry
      if (index !== list.length - 1) {
        list.splice(index, 1)
        list.push(hit)
      }
      return hit.layout
    }
  } else {
    list = []
    cache.set(input.doc, list)
  }

  const layout = showLayout(
    input.doc,
    input.analysis,
    input.pick,
    input.dockWidth,
    input.view,
    input.look,
  )
  list.push({
    analysis: input.analysis,
    pick: input.pick,
    w: input.view?.w,
    h: input.view?.h,
    look: input.look,
    memories: input.memories,
    answers: input.answers,
    layout,
  })
  if (list.length > MAX_ENTRIES) list.shift()
  return layout
}
