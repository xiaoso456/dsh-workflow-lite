/**
 * dsh-workflow-lite — 导入的版本落到本机哪个编号：纯计算，导入时照它写，从来源更新的预览照它算。
 *
 * - `new`：保留包里的编号；
 * - `merge`：和已有版本（或这一批里前面的）内容一样的不再存，落到那一版上；其余接着最大编号往上数。
 *   带来源编号（`upstream`）的落到本机已有、还没标来源的那一版时，顺手给那一版标上。
 *
 * @module @xiaoso/dsh-workflow-lite/host/store/versionPlan
 */

import type { WorkflowDocument } from '../../shared/types.ts'
import { contentKey, type StoredVersion } from './versions.ts'

/** 导入的一个版本。 */
export interface ImportVersion {
  n: number
  createdAt: number
  note: string
  /** 从来源收的：来源那边的编号（写进版本文件，「来源 vN」）。 */
  upstream?: number
  document: WorkflowDocument
}

export interface VersionPlan {
  /** 要新写的版本和它们的本机编号。 */
  planned: { n: number; version: ImportVersion }[]
  /** 和已有版本内容一样、不再存的（包里的编号）。 */
  duplicates: number[]
  /** 包里每个版本落到了本机哪一版。 */
  placed: { from: number; to: number }[]
  /** 本机已有、这次要标上来源编号的版本（整份重写）。 */
  tagged: (StoredVersion & { document: WorkflowDocument })[]
}

export function planVersions(
  existing: readonly StoredVersion[],
  incoming: readonly ImportVersion[],
  mode: 'new' | 'merge',
): VersionPlan {
  const keys = new Map<string, number>()
  for (const version of existing) {
    if (version.document !== null) keys.set(contentKey(version.document), version.n)
  }
  let next = existing.reduce((max, version) => Math.max(max, version.n), 0)
  const plan: VersionPlan = { planned: [], duplicates: [], placed: [], tagged: [] }
  for (const version of incoming) {
    const key = contentKey(version.document)
    if (mode === 'new') {
      plan.planned.push({ n: version.n, version })
      plan.placed.push({ from: version.n, to: version.n })
      keys.set(key, version.n)
      continue
    }
    const same = keys.get(key)
    if (same !== undefined) {
      plan.duplicates.push(version.n)
      plan.placed.push({ from: version.n, to: same })
      const old = existing.find((item) => item.n === same)
      if (
        version.upstream !== undefined &&
        old?.document != null &&
        old.upstream === undefined &&
        !plan.tagged.some((item) => item.n === same)
      ) {
        plan.tagged.push({ ...old, document: old.document, upstream: version.upstream })
      }
      continue
    }
    next += 1
    plan.planned.push({ n: next, version })
    plan.placed.push({ from: version.n, to: next })
    keys.set(key, next)
  }
  return plan
}
