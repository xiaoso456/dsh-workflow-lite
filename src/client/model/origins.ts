/**
 * dsh-workflow-lite — 记住来源的工作流：按名字找、工作流行上的来源标记。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/origins
 */

import type { OriginView } from '../../shared/wire/remote.ts'

/** 记住来源的工作流按名字（小写）找。 */
export function originsByName(origins: readonly OriginView[]): ReadonlyMap<string, OriginView> {
  return new Map(origins.map((origin) => [origin.workflow.toLowerCase(), origin]))
}

/** 工作流行上的来源标记：有更新（带来源最新的版本号）、来源读不到、来源撤下了这一条；其余不标。 */
export type OriginMark = { kind: 'update'; version: number } | { kind: 'broken' } | { kind: 'gone' }

export function originMark(origin: OriginView | undefined): OriginMark | null {
  if (origin === undefined) return null
  if (origin.state === 'update' && origin.latest !== null) {
    return { kind: 'update', version: origin.latest }
  }
  if (origin.state === 'broken') return { kind: 'broken' }
  if (origin.state === 'gone') return { kind: 'gone' }
  return null
}
