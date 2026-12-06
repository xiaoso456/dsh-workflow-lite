/**
 * dsh-workflow-lite — 展示画布悬停虚线的复用槽位池。
 *
 * 每条 `ShowLink` 自带一份 SVG `<mask>` 和两条 `<path>`（4 个 SVG 元素）；大图上有几百条虚线，
 * 平时全部 `visibility: hidden` 却占掉上千个常驻 DOM 节点和数百份全图遮罩，拖慢样式重算与缩放。
 *
 * 超过 {@link POOL_MIN_LINKS} 条时改用固定增长的槽位池：
 * - 初始零挂载；
 * - 悬停亮起时优先复用已收回的空闲槽位（只改属性、零 DOM 插入），池满才补新槽；
 * - 移开后槽位保留原虚线放完收回过渡（`--wl-link-out` 最长 360ms），结束后标记空闲但不摘 DOM。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowLinkPool
 */

import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import type { Box, ShowLink as ShowLinkData } from '../../model/showLayout.ts'
import { ShowLink } from './ShowLink.tsx'

/** 不超过这么多条虚线时直接全挂（小图成本极低，行为与旧版一致）。 */
const POOL_MIN_LINKS = 24
/** 虚线收回动画的最长时长加一点余量（与 show.module.css `--wl-link-out` 上限 360ms 一致）。 */
const RETRACT_MAX_MS = 380

interface PoolEntry {
  link: ShowLinkData
  on: boolean
  freeAt: number
}

function retractMs(reach: number): number {
  return Math.min(RETRACT_MAX_MS, Math.max(220, Math.round(reach * 0.6) + 20))
}

export interface ShowLinkPoolProps {
  links: readonly ShowLinkData[]
  activeIds: ReadonlySet<string>
  maskBase: string
  area: Box
}

export const ShowLinkPool = memo(function ShowLinkPool(
  props: ShowLinkPoolProps,
): React.JSX.Element {
  const { links, activeIds, maskBase, area } = props
  const poolRef = useRef<PoolEntry[]>([])
  const usePool = links.length > POOL_MIN_LINKS

  const entries = useMemo<readonly PoolEntry[]>(() => {
    if (!usePool) {
      return links.map((link) => ({ link, on: activeIds.has(link.id), freeAt: 0 }))
    }
    const now = performance.now()
    const byId = new Map<string, ShowLinkData>()
    for (const link of links) byId.set(link.id, link)

    // 先按当前 `activeIds` 更新已有槽位：还亮着的刷新路径，刚熄灭的记下收回截止时间。
    const next: PoolEntry[] = poolRef.current.map((entry) => {
      const fresh = byId.get(entry.link.id)
      const isOn = fresh !== undefined && activeIds.has(entry.link.id)
      if (isOn) return { link: fresh, on: true, freeAt: 0 }
      if (entry.on)
        return { link: entry.link, on: false, freeAt: now + retractMs(entry.link.reach) }
      return entry
    })
    const activePlaced = new Set<string>()
    for (const entry of next) if (entry.on) activePlaced.add(entry.link.id)

    // 把新亮起的虚线放进已收回的空闲槽位；没有空闲槽再扩一枚。
    for (const id of activeIds) {
      if (activePlaced.has(id)) continue
      const link = byId.get(id)
      if (link === undefined) continue
      const idle = next.findIndex((entry) => !entry.on && now >= entry.freeAt)
      if (idle >= 0) {
        next[idle] = { link, on: true, freeAt: 0 }
      } else {
        next.push({ link, on: true, freeAt: 0 })
      }
      activePlaced.add(id)
    }
    return next
  }, [usePool, links, activeIds])

  useLayoutEffect(() => {
    poolRef.current = usePool ? [...entries] : []
  }, [usePool, entries])

  return (
    <>
      {entries.map((entry, slot) => (
        <ShowLink
          // biome-ignore lint/suspicious/noArrayIndexKey: 槽位下标即复用身份，切换内容不摘 DOM
          key={`link-${slot}`}
          link={entry.link}
          maskId={`${maskBase}-link-${slot}`}
          area={area}
          on={entry.on}
        />
      ))}
    </>
  )
})
