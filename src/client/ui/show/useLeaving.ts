/**
 * dsh-workflow-lite — 收起后多挂一会儿放退场动画（展示模式的短卡、内容预览共用）。
 *
 * 值变成 `null`（收起）时，`shown` 还留着最后一个值、`leaving` 为真，挂到 `ms` 之后才变 `null`。
 * 在渲染时就判断（同 `Popover`）：不先卸掉再挂一个新的，不多一帧空白，也不多一次整页样式重算。
 * 收起期间又来了新值就直接换上（`leaving` 回到假）。「减少动态效果」时不留。
 * `scope`：值属于谁（比如这份预览属于哪一张卡）。`scope` 换了，留着的旧值立刻丢掉、不放退场——
 * 它是上一个主人的东西，到了新主人那里画出来位置、样子都不对。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useLeaving
 */

import { useEffect, useState } from 'react'
import { REDUCED } from '../motion/shared.ts'

export function useLeaving<V>(
  value: V | null,
  ms: number,
  scope = '',
): { shown: V | null; leaving: boolean } {
  const [held, setHeld] = useState<V | null>(value)
  const [owner, setOwner] = useState(scope)
  if (owner !== scope) {
    setOwner(scope)
    setHeld(null)
  } else if (value !== null && held !== value) setHeld(value)
  // 主人刚换：这一次渲染里旧值已经不算（上面的 `setHeld` 下一次渲染才生效）。
  const stale = owner !== scope
  const leaving = !stale && value === null && held !== null && REDUCED?.matches !== true
  useEffect(() => {
    if (value !== null) return
    if (!leaving) {
      setHeld(null)
      return
    }
    const timer = window.setTimeout(() => setHeld(null), ms)
    return () => window.clearTimeout(timer)
  }, [value, leaving, ms])
  return { shown: value ?? (leaving ? held : null), leaving }
}
