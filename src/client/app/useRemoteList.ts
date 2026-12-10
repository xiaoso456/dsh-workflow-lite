/**
 * dsh-workflow-lite — 主机记着、要联网核对的一张表（记住来源的工作流、加过的来源）：先摆出主机记着的那份，
 * 每次打开工作流中心后第一次进页面时再联网核对一遍。
 *
 * - 页面藏起来时不读；再进页面只重读记着的那份，不再联网；
 * - `check(key?)` 手动核对（不给 = 全部）；自动核对失败不提示（每一条的原因主机照样记着）；
 * - `reload()` 只重读记着的那份（导入、更新、改过之后）；`update` 就地改（加、删之后不用再读一遍）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useRemoteList
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../rpc.ts'

export interface RemoteList<T> {
  /** 还没读到是 `null`。 */
  list: T[] | null
  /** 正在核对的：`'*'` = 全部，否则是那一条的键。 */
  busy: string | null
  /** 手动核对；回核对后的表，失败回 `null` 并通过 `onError` 报。 */
  check(key?: string): Promise<T[] | null>
  reload(): void
  update(change: (list: T[]) => T[]): void
}

export function useRemoteList<T>(spec: {
  active: boolean
  /** 读主机记着的那份。 */
  read(): Promise<T[]>
  /** 联网核对（不给键 = 全部），回核对后的整张表。 */
  check(key: string | undefined): Promise<T[]>
  onError(text: string): void
}): RemoteList<T> {
  const [list, setList] = useState<T[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const checkedOnce = useRef(false)
  const specRef = useRef(spec)
  specRef.current = spec

  const reload = useCallback((): void => {
    specRef.current
      .read()
      .then(setList)
      .catch((caught: unknown) => {
        specRef.current.onError(errorMessage(caught))
        setList((previous) => previous ?? [])
      })
  }, [])

  const run = useCallback(async (key: string | undefined, quiet: boolean): Promise<T[] | null> => {
    setBusy(key ?? '*')
    try {
      const next = await specRef.current.check(key)
      setList(next)
      return next
    } catch (caught) {
      if (!quiet) specRef.current.onError(errorMessage(caught))
      return null
    } finally {
      setBusy(null)
    }
  }, [])
  const check = useCallback((key?: string) => run(key, false), [run])

  useEffect(() => {
    if (!spec.active) return
    if (checkedOnce.current) {
      reload()
      return
    }
    checkedOnce.current = true
    // 先把记着的摆出来，再去核对（要联网，慢）；一条都没有就不核对。
    specRef.current
      .read()
      .then((first) => {
        setList(first)
        if (first.length > 0) void run(undefined, true)
      })
      .catch((caught: unknown) => {
        specRef.current.onError(errorMessage(caught))
        setList([])
      })
  }, [spec.active, reload, run])

  const update = useCallback((change: (list: T[]) => T[]): void => {
    setList((previous) => change(previous ?? []))
  }, [])

  return { list, busy, check, reload, update }
}
