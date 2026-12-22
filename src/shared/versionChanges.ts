/**
 * dsh-workflow-lite — 一版比前一版改了什么，收成一行放得下的摘要：哪几张卡片、几条连线。
 *
 * 版本时间线上没写说明的版本就显示它。逐处的改动（改了哪些字段）见 `graphDiff.ts`，这里只留名字和数目。
 * 纯函数，不碰磁盘。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/versionChanges
 */

import { type GraphChange, graphChanges } from './graphDiff.ts'
import { idKey, sameSettings } from './model.ts'
import { nodeTitle } from './nodeTitle.ts'
import type { ChangedCards, VersionChanges, WorkflowDocument } from './types.ts'

/** 每一类最多点几个名，再多只给总数：一行放不下更多。 */
const MAX_NAMES = 8

/** `base` → `next` 改了什么；说不出改了什么（只动了视口、触发卡片的开关）是 `null`。 */
export function versionChanges(
  base: WorkflowDocument,
  next: WorkflowDocument,
): VersionChanges | null {
  const changes = graphChanges(base, next)
  const cards = (kind: GraphChange['kind']): ChangedCards | null => {
    const hit = changes.filter(
      ({ object, kind: own }) => own === kind && object !== 'edge' && object !== 'layout',
    )
    if (hit.length === 0) return null
    // 删掉的卡片只在前一版里找得到。
    const nodes = new Map(
      (kind === 'removed' ? base : next).nodes.map((node) => [idKey(node.id), node]),
    )
    return {
      total: hit.length,
      names: hit.slice(0, MAX_NAMES).map(({ id }) => {
        const node = nodes.get(idKey(id))
        return node === undefined ? id : nodeTitle(node)
      }),
    }
  }
  const added = cards('added')
  const changed = cards('changed')
  const removed = cards('removed')
  const edges = changes.filter(({ object }) => object === 'edge').length
  const settings = !sameSettings(base.settings, next.settings)
  const result: VersionChanges = {
    ...(added === null ? {} : { added }),
    ...(changed === null ? {} : { changed }),
    ...(removed === null ? {} : { removed }),
    ...(edges === 0 ? {} : { edges }),
    ...(settings ? { settings: true as const } : {}),
  }
  if (Object.keys(result).length > 0) return result
  return changes.some(({ object }) => object === 'layout') ? { layout: true } : null
}
