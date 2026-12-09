/**
 * dsh-workflow-lite — 工作流中心左栏点选与右栏详情切换的共用 Hook。
 *
 * 解决左栏点选在两种典型情况下不跟手的问题：
 * 1. 右栏详情冷加载较慢（触发器近况 / 历史、实例运行态、版本列表）时，不再等 RPC 返回才更新左栏选中态，
 *    高亮条与文字激活态首帧即落定；
 * 2. 快速点击或缓存已命中时，不在 `pointerdown` / `click` 同帧同步重绘整块右栏，先让高亮条上合成器，
 *    连点时合并跳过中间项；同时保留 `whenPrimed`（限时 160ms）预读机制，确保右栏 `SwapScope` /
 *    `MorphGlyph` / `MorphTag` / `RhythmGrid` / `RollingNumber` 等全部切换动画丝毫不退化。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useHubPick
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { HUB_PICK_PRIME_CAP_MS, hubPickDeferMs } from '../model/hubPick.ts'
import { whenPrimed } from './whenPrimed.ts'

export interface HubPickOptions<G = undefined> {
  /** 同一项出现在多个分组（如按标签分组的工作流 / 记忆）时，高亮条落在哪一组。 */
  group?: G
  /** 切右栏前要先读的冷数据（返回 `null`/`undefined` 表示已在缓存里，无需等待）。 */
  prime?: () => Promise<unknown> | null | undefined
  /** 右栏即将落定到新项前执行（如 `markSwap()` 或切回默认面板）。 */
  onCommit?: () => void
}

export interface HubPickState<G = undefined> {
  /** 左栏此刻高亮哪一项（首帧即响应，绝不被慢请求卡住）。 */
  highlighted: string | null
  /** 左栏高亮所在的分组键（多组页签用）。 */
  highlightedGroup: G | undefined
  /** 右栏此刻展示哪一项（等高亮条先上合成器 + 必要冷预读后落定）。 */
  committed: string | null
  /** 右栏是否正有一笔冷预读在途（只作轻量状态标记，不阻塞左栏）。 */
  priming: boolean
  /** 响应用户点选左栏某一项。 */
  pick(id: string, options?: HubPickOptions<G>): void
  /** 程序侧直接落定选中项（删除后切下一项、改名同步、筛选保住当前项等），立即取消在途排期。 */
  setImmediate(id: string | null, group?: G): void
  /** 取消在途预读与排期，并把左栏高亮对齐回已落定的右栏项（例如搜索/筛选变更前）。 */
  cancel(): void
}

/** 先让高亮条上合成器画出一帧（连点或正忙时短暂合并），再执行回调。 */
function schedulePick(delayMs: number, run: () => void): () => void {
  let frame = 0
  let timer = 0
  const afterFrame = (): void => {
    frame = requestAnimationFrame(() => {
      frame = 0
      run()
    })
  }
  if (delayMs > 0) {
    timer = window.setTimeout(() => {
      timer = 0
      afterFrame()
    }, delayMs)
  } else {
    afterFrame()
  }
  return () => {
    if (timer !== 0) window.clearTimeout(timer)
    if (frame !== 0) cancelAnimationFrame(frame)
  }
}

export function useHubPick<G = undefined>(
  initial: string | null = null,
  initialGroup?: G,
): HubPickState<G> {
  const [highlighted, setHighlighted] = useState<string | null>(initial)
  const [highlightedGroup, setHighlightedGroup] = useState<G | undefined>(initialGroup)
  const [committed, setCommitted] = useState<string | null>(initial)
  const [priming, setPriming] = useState(false)

  const highlightedRef = useRef(highlighted)
  highlightedRef.current = highlighted
  const committedRef = useRef(committed)
  committedRef.current = committed
  const primingRef = useRef(priming)
  primingRef.current = priming

  /** 递增令牌：任何更新的点击或取消都立即作废更早的冷预读回包，绝不把界面拉回旧项。 */
  const revisionRef = useRef(0)
  const lastPickAtRef = useRef(0)
  const queuedHighlightRef = useRef<(() => void) | null>(null)
  const queuedDetailRef = useRef<(() => void) | null>(null)

  const clearQueued = useCallback((): void => {
    queuedHighlightRef.current?.()
    queuedHighlightRef.current = null
    queuedDetailRef.current?.()
    queuedDetailRef.current = null
  }, [])

  useEffect(
    () => () => {
      revisionRef.current += 1
      clearQueued()
    },
    [clearQueued],
  )

  const cancel = useCallback((): void => {
    revisionRef.current += 1
    clearQueued()
    setPriming(false)
    setHighlighted(committedRef.current)
  }, [clearQueued])

  const setImmediate = useCallback(
    (id: string | null, group?: G): void => {
      revisionRef.current += 1
      clearQueued()
      highlightedRef.current = id
      committedRef.current = id
      setPriming(false)
      setHighlighted(id)
      if (group !== undefined || id === null) setHighlightedGroup(group)
      setCommitted(id)
    },
    [clearQueued],
  )

  const pick = useCallback(
    (id: string, options?: HubPickOptions<G>): void => {
      const now = performance.now()
      const delayMs = hubPickDeferMs({
        now,
        lastPickAt: lastPickAtRef.current,
        priming: primingRef.current,
      })
      lastPickAtRef.current = now
      const revision = ++revisionRef.current
      clearQueued()

      const group = options?.group
      const commitDetail = (): void => {
        if (revision !== revisionRef.current) return
        options?.onCommit?.()
        committedRef.current = id
        setCommitted(id)
        setPriming(false)
      }

      const startDetail = (): void => {
        if (revision !== revisionRef.current) return
        const reading = options?.prime?.() ?? null
        if (reading === null) {
          // 缓存已命中或无需预读：单次批量提交左右两栏，零多余重渲染，且已在首帧高亮条上合成器之后。
          highlightedRef.current = id
          setHighlighted(id)
          if (group !== undefined) setHighlightedGroup(group)
          commitDetail()
          return
        }
        // 冷预读：左栏立即落定到新项（不等 RPC），右栏在 160ms 上限内等预读完成以保留完整过渡动画。
        highlightedRef.current = id
        setHighlighted(id)
        if (group !== undefined) setHighlightedGroup(group)
        setPriming(true)
        whenPrimed(reading, commitDetail, HUB_PICK_PRIME_CAP_MS)
      }

      if (delayMs > 0) {
        // 连点 / 正忙：先在下一帧把左栏高亮跟上，右栏切入与预读合并跳过路过的中间项。
        queuedHighlightRef.current = schedulePick(0, () => {
          queuedHighlightRef.current = null
          if (revision !== revisionRef.current) return
          highlightedRef.current = id
          setHighlighted(id)
          if (group !== undefined) setHighlightedGroup(group)
        })
        queuedDetailRef.current = schedulePick(delayMs, () => {
          queuedDetailRef.current = null
          startDetail()
        })
      } else {
        queuedDetailRef.current = schedulePick(0, () => {
          queuedDetailRef.current = null
          startDetail()
        })
      }
    },
    [clearQueued],
  )

  return {
    highlighted,
    highlightedGroup,
    committed,
    priming,
    pick,
    setImmediate,
    cancel,
  }
}
