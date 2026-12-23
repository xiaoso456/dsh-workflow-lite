/**
 * dsh-workflow-lite — 跟着某一项走的界面状态：组件留着、里面换成了另一项（`owner` 变了），就从 `initial` 重新开始。
 *
 * 换走之后上一项晚到的 `set`（等着主机回话的）不算数，不会改到新的这一项上。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useOwnState
 */

import { useCallback, useRef, useState } from 'react'

export function useOwnState<V>(owner: string, initial: V): [V, (value: V) => void] {
  const [held, setHeld] = useState({ owner, value: initial })
  const latest = useRef(owner)
  latest.current = owner
  const set = useCallback(
    (value: V): void => {
      if (latest.current === owner) setHeld({ owner, value })
    },
    [owner],
  )
  return [held.owner === owner ? held.value : initial, set]
}
