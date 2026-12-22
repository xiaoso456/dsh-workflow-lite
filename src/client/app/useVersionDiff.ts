/**
 * dsh-workflow-lite — 一行版本展开时要的「切到这一版会变什么」。
 *
 * `wanted` 一变真就比（行展开着，或者看样子快要点它了），列表重读了（存了、切了）再比一次。
 * 上次比出来的留着：再要时先拿它显示、后台照样重比。没人要的时候列表换了就扔掉，不拿旧结果先晃一下。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useVersionDiff
 */

import { useEffect, useState } from 'react'
import type { VersionEntry } from '../../shared/types.ts'
import { errorMessage } from '../rpc.ts'
import type { VersionDiff, Versions } from './useVersions.ts'

/** `undefined` = 还没比完；`error` = 比不出来的原因（展开了才显示，提前比的失败不打扰人）。 */
export type VersionDiffResult = VersionDiff | { error: string } | undefined

export function useVersionDiff(
  entry: Pick<VersionEntry, 'n' | 'invalid'>,
  versions: Pick<Versions, 'list' | 'diff'>,
  wanted: boolean,
): VersionDiffResult {
  const [result, setResult] = useState<VersionDiffResult>(undefined)
  const { list, diff } = versions
  const { n } = entry
  const reading = wanted && entry.invalid !== true
  // `diff` 每次渲染都是新的一个，做的事由 `n`、`list` 定。
  useEffect(() => {
    if (!reading) return
    let alive = true
    diff(n).then(
      (next) => {
        if (alive) setResult(next)
      },
      (error: unknown) => {
        if (alive) setResult({ error: errorMessage(error) })
      },
    )
    return () => {
      alive = false
    }
  }, [reading, n, list])
  const [seen, setSeen] = useState(list)
  if (seen !== list) {
    setSeen(list)
    if (!wanted) setResult(undefined)
  }
  return result
}
