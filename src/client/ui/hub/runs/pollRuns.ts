/**
 * dsh-workflow-lite — 运行实例页的定时刷新。
 *
 * 抽成独立函数（不写在组件的 `useEffect` 里）是因为组件用服务端渲染测不到 effect：这里用
 * 注入的 `visible` 判断页面可见性，测试能用假定时器钉住「按间隔调、不可见跳过、stop 后不再调」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/runs/pollRuns
 */

import { RUN_POLL_MS } from '../../../app/useRuns.ts'

/** 按 `ms` 定时调 `load`（只在 `visible()` 为真时），返回停止函数。 */
export function pollRuns(
  load: () => void,
  options: { ms?: number; visible?: () => boolean } = {},
): () => void {
  const visible = options.visible ?? (() => document.visibilityState === 'visible')
  const timer = globalThis.setInterval(() => {
    if (!visible()) return
    load()
  }, options.ms ?? RUN_POLL_MS)
  return () => globalThis.clearInterval(timer)
}
