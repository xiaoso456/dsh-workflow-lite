/**
 * dsh-workflow-lite — 卡片歪着的时候 React Flow 重量了连接点：等卡片摆正再量一次。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useSteadyHandles
 */

import { useReactFlowStoreApi, useUpdateNodeInternals } from '@xyflow/react'
import { useCallback, useEffect, useRef } from 'react'

/** 卡片还歪着（拖着、悬停抬起）时隔多久再看一眼。 */
const RETRY_MS = 250

/** 节点里面那张卡（入场、拖动、从展示飞回来时缩放的就是它）。 */
function cardOf(root: HTMLElement | null | undefined, id: string): HTMLElement | null {
  const node = root?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
  const card = node?.firstElementChild
  return card instanceof HTMLElement ? card : null
}

/** 会走完的动画（一直转的不算：等不到头，也不该拦着量）。 */
function finite(card: HTMLElement): Animation[] {
  return card
    .getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
}

/** 卡片相对节点外层挪了、缩了。 */
function bent(card: HTMLElement): boolean {
  const style = getComputedStyle(card)
  return style.transform !== 'none' || style.scale !== 'none' || style.translate !== 'none'
}

/**
 * React Flow 量连接点时取屏幕位置、减去节点外层的位置；卡片在节点里面那层，入场（从 0.9 倍放大）、
 * 拖起来（1.03 倍）、从展示飞回来（从展示里的大小收放回来）时都带着缩放。这时内容晚到、尺寸一变，
 * React Flow 就按歪着的位置重量，之后尺寸不再变就不会再量，线头一直接不上连接点。
 * （第一次量由 `useHandlesMeasured` 挡着：量完才放入场动画。）
 *
 * 返回的函数在 React Flow 报某张卡尺寸变了时调：那一刻卡片歪着，就等它的动画走完、
 * transform 归位以后强制重量一次。
 */
export function useSteadyHandles(): (id: string) => void {
  const { optionsStore } = useReactFlowStoreApi()
  const remeasure = useUpdateNodeInternals()
  const waiting = useRef(new Set<string>())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      for (const timer of timers.current) clearTimeout(timer)
      timers.current.clear()
      waiting.current.clear()
    }
  }, [])

  const settle = useCallback(
    (id: string): void => {
      if (!alive.current) return
      const card = cardOf(optionsStore.getState().domNode, id)
      if (card === null) {
        waiting.current.delete(id)
        return
      }
      const running = finite(card)
      if (running.length > 0) {
        void Promise.allSettled(running.map((animation) => animation.finished)).then(() =>
          settle(id),
        )
        return
      }
      if (bent(card)) {
        const timer = setTimeout(() => {
          timers.current.delete(timer)
          settle(id)
        }, RETRY_MS)
        timers.current.add(timer)
        return
      }
      waiting.current.delete(id)
      remeasure(id)
    },
    [optionsStore, remeasure],
  )

  return useCallback(
    (id: string): void => {
      if (waiting.current.has(id)) return
      const card = cardOf(optionsStore.getState().domNode, id)
      if (card === null || (finite(card).length === 0 && !bent(card))) return
      waiting.current.add(id)
      settle(id)
    },
    [optionsStore, settle],
  )
}
