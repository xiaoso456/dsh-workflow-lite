/**
 * dsh-workflow-lite — 实例里的一张图：修改时间变了重读，存下的旧版图读过的直接用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/views/useDisplayImage
 */

import { useEffect, useState } from 'react'
import { warmImage } from '../../../app/imageWarm.ts'
import { readCache } from '../../../app/readCache.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'

/**
 * 读过的图（base64 的，按字符数封顶）：存下的旧版不会再变，悬停扫过各轮时直接用；
 * 现在的图按修改时间记，展示卡被摘下再挂回来（大图平移）时直接用。
 */
const images = readCache<string>({ entries: 24, budget: 24_000_000, weigh: (url) => url.length })

/** 读回来的一张图，连同它是哪一次读的（`at`：换一版就换一层、淡入）。 */
interface LoadedImage {
  url: string | null
  error: string | null
  at: string | number | null
}

function initialImageState(
  cacheKey: string,
  version: string | number | null,
  signal: string | number | null,
): LoadedImage {
  const hit = version === null ? undefined : images.get(cacheKey, version)
  if (hit !== undefined) return { url: hit, error: null, at: signal }
  // 刚挂上，修改时间还没问回来：先用这张最近读过的那一份及其信号顶着（见 readCache 的 `recent`）。
  // 信号回来若一致，保持同一个 `at` 不会再换层淡入。
  const stale = images.recent(cacheKey)
  return stale === undefined
    ? { url: null, error: null, at: null }
    : { url: stale.value, error: null, at: stale.signal }
}

/**
 * 实例里的一张图：`signal` 变了重读（现在的文件拿修改时间，`null` 不读）；`kept` 给了就读存下的那一版。
 */
export function useDisplayImage(
  rpc: WorkflowLiteRpc,
  instance: string,
  node: string,
  item: number,
  kept: number | null,
  signal: string | number | null,
): LoadedImage {
  const cacheKey = `${instance}|${node}#${item}@${kept}`
  // 旧版不会再变；现在的图按修改时间认。
  const version = kept === null ? signal : 'kept'
  const [state, setState] = useState<{ key: string; data: LoadedImage }>(() => ({
    key: cacheKey,
    data: initialImageState(cacheKey, version, signal),
  }))
  const current = state.key === cacheKey ? state.data : initialImageState(cacheKey, version, signal)
  useEffect(() => {
    const seeded = initialImageState(cacheKey, version, signal)
    if (signal === null || version === null) {
      setState((last) => (last.key === cacheKey ? last : { key: cacheKey, data: seeded }))
      return
    }
    const hit = images.get(cacheKey, version)
    if (hit !== undefined) {
      setState((last) =>
        last.key === cacheKey && last.data.url === hit && last.data.at === signal
          ? last
          : { key: cacheKey, data: { url: hit, error: null, at: signal } },
      )
      return
    }
    setState((last) => (last.key === cacheKey ? last : { key: cacheKey, data: seeded }))
    let alive = true
    rpc
      .call('run/image', { id: instance, node, item, ...(kept === null ? {} : { version: kept }) })
      .then(async ({ mime, data }) => {
        const url = `data:${mime};base64,${data}`
        images.put(cacheKey, version, url)
        // 解码并进这段等待（见 app/imageWarm.ts）：挂上去的那一帧就是完整的图。
        if (alive) await warmImage(url)
        if (alive) setState({ key: cacheKey, data: { url, error: null, at: signal } })
      })
      .catch((reason: unknown) => {
        if (alive) {
          setState({ key: cacheKey, data: { url: null, error: errorMessage(reason), at: signal } })
        }
      })
    return () => {
      alive = false
    }
  }, [rpc, instance, node, item, kept, signal, cacheKey, version])
  return current
}
