/**
 * dsh-workflow-lite — 工作流视图挂在哪：会话页的「工作流」tab（绑着一个会话），还是 DSH 左侧边栏打开的页面（不绑会话）。
 *
 * 由挂视图的入口给出（会话页 tab 的注册、侧边栏页面的注册各给各的），视图里要分两种情况的地方都看它，
 * 不拿「有没有会话 id」去猜。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/viewPlace
 */

import { useMemo } from 'react'

export type ViewPlace =
  /** 会话页的 tab：执行默认在本工作区新建会话，实例列本会话的。 */
  | { kind: 'session'; session: string }
  /** 侧边栏页面：执行时选工作区，实例列全部。 */
  | { kind: 'page' }

export const PAGE_PLACE: ViewPlace = { kind: 'page' }

/** 绑着的会话；侧边栏页面没有。 */
export function placeSession(place: ViewPlace): string | undefined {
  return place.kind === 'session' ? place.session : undefined
}

/** 同一个地方给同一个对象（入口每次渲染都可能新给一个，按值认，免得下游的依赖白白变）。 */
export function useStablePlace(place: ViewPlace): ViewPlace {
  const session = placeSession(place)
  return useMemo(
    () => (session === undefined ? PAGE_PLACE : { kind: 'session', session }),
    [session],
  )
}
