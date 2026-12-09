/**
 * dsh-workflow-lite — 编辑 / 展示模式切换协调器（模板编辑与实例视图共用）。
 *
 * - 第 0 帧：立即更新 `mode`（顶栏、按钮药丸、步骤库、缩放条瞬时响应，不被画布重挂载卡住）；
 * - 第 1 帧（`requestAnimationFrame`）：量容器尺寸、记下编辑视口，进入双画布交接；
 * - 新画布就绪后同帧揭开旧画布、转移焦点（零 `ghostClone`）；
 * - 旧画布藏着挂到新画布的进场放完才卸：回编辑是卡片落定、连线淡完（flyBack.ts 报），
 *   进展示是卡片滑完、连线长完（展示画布报 `onEntered`）。卸一整块画布是一帧长帧，放在进场途中会吃掉一截动画；
 *   进场途中又切回去，旧画布还在，当场对称接管：回编辑由编辑卡片从展示块此刻的位置飞过去，
 *   回展示由展示卡片从编辑卡片此刻的位置滑过去、连线重新长一遍，不存在停稳后再硬切画布的突变。
 *
 * 点了之后做什么由 {@link planSwitch} 按当前交接阶段决定，这里只管执行。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useCanvasModeSwitch
 */

import type { ReactFlowInstance } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Viewport } from '../../../shared/types.ts'
import type { CanvasMode } from '../../app/showPrefs.ts'
import type { ShowLegendKey } from '../../model/showLegend.ts'
import { afterPaint } from '../motion/shared.ts'
import { cancelLanding, cancelShowFlight, landEdit, landShow, prepareLanding } from './flyBack.ts'
import {
  beginHandoff,
  type CanvasSlots,
  canvasSlots,
  finishHandoff,
  focusedCanvas,
  type ModePhase,
  planSwitch,
  revealHandoff,
  steadyPhase,
  syncToMode,
} from './modeSwitchState.ts'

const HANDOFF_MAX_MS = 1500

export interface UseCanvasModeSwitchOptions {
  mode: CanvasMode
  setMode(mode: CanvasMode): void
  loadKey: string | null
  /** 画布层容器（用来在切入前干净读取宽 / 高）。 */
  containerRef: React.RefObject<HTMLElement | null>
  /** 外层 `<ReactFlowProvider>`（编辑画布所在）的实例，切到展示前读它的视口。 */
  editFlow: ReactFlowInstance
  onBeforeShow?(): void
  onBeforeEdit?(): void
}

export interface CanvasModeSwitch {
  editSlotRef: React.RefObject<HTMLDivElement>
  showSlotRef: React.RefObject<HTMLDivElement>
  showFit: React.MutableRefObject<(() => void) | null>
  /** 复用仍在 DOM 里的展示画布时，通知其按本次飞行时长重长连线（接展示画布的 `enterRef`）。 */
  showEnter: React.MutableRefObject<((flyMs: number) => void) | null>
  showLegend: readonly ShowLegendKey[] | undefined
  setShowLegend: React.Dispatch<React.SetStateAction<readonly ShowLegendKey[] | undefined>>
  edit: CanvasSlots['edit']
  show: CanvasSlots['show']
  editFrozen: boolean
  showFrozen: boolean
  dockShow: boolean
  showFrom: Viewport | null
  lastEditViewport: Viewport | null
  containerSize: { width: number; height: number } | null
  /**
   * 切换模式。切回编辑时可给 `landing`：编辑画布按这个视口出来（卡片从展示里的位置直接飞过去），
   * 用于「从展示里点一条问题，回编辑定位到它」。
   */
  setCanvasMode(next: CanvasMode, landing?: Viewport): void
  onShowReady(): void
  /** 展示画布的进场放完了（接展示画布的 `onEntered`）。 */
  onShowEntered(): void
  onEditSettled(): void
  clearShowFrom(): void
}

/**
 * 焦点原本在旧画布上（或已经掉到 body 上）就挪到新画布的根上（两块画布的根都收键盘）；
 * 在面板、输入框这些别处的不动。旧画布接下来要藏起来或卸掉，焦点留在里面会掉到 body 上，
 * 视图根上的快捷键（E 切换）就再也收不到了。
 */
function transferFocus(fromSlot: HTMLElement | null, toSlot: HTMLElement | null): void {
  const active = document.activeElement
  const onCanvas =
    active === null || active === document.body || Boolean(fromSlot?.contains(active))
  if (!onCanvas) return
  const target = toSlot?.firstElementChild
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}

export function useCanvasModeSwitch(options: UseCanvasModeSwitchOptions): CanvasModeSwitch {
  const { mode, setMode, loadKey, containerRef, editFlow } = options
  const editSlotRef = useRef<HTMLDivElement>(null)
  const showSlotRef = useRef<HTMLDivElement>(null)
  const showFit = useRef<(() => void) | null>(null)
  const showEnter = useRef<((flyMs: number) => void) | null>(null)
  const [showLegend, setShowLegend] = useState<readonly ShowLegendKey[] | undefined>(undefined)

  const [phase, setPhaseState] = useState<ModePhase>(() => steadyPhase(mode))
  const phaseRef = useRef(phase)
  /**
   * 改阶段一律走这里：引用当场就是新的阶段，不等渲染。飞行动画、计时器的回调改了阶段、还没渲染出来时
   * 用户又点了一下，决策要按改过的阶段算；按上一次渲染的算，会接着执行已经作废的那一步。
   */
  const setPhase = useCallback((next: ModePhase | ((prev: ModePhase) => ModePhase)): void => {
    const value = typeof next === 'function' ? next(phaseRef.current) : next
    phaseRef.current = value
    setPhaseState(value)
  }, [])

  const [trackedKey, setTrackedKey] = useState(loadKey)
  if (trackedKey !== loadKey) {
    setTrackedKey(loadKey)
    setPhase(steadyPhase(mode))
  }

  const showFromRef = useRef<Viewport | null>(null)
  const lastEditViewportRef = useRef<Viewport | null>(null)
  const containerSizeRef = useRef<{ width: number; height: number } | null>(null)
  const editSettledRef = useRef(false)
  const showReadyRef = useRef(false)
  /** 展示画布这次进场放完了没有（放完才卸藏着的旧编辑画布）。 */
  const showEnteredRef = useRef(false)

  const frameRef = useRef(0)
  const pendingTargetRef = useRef<CanvasMode | null>(null)
  const retireCancelRef = useRef<(() => void) | null>(null)
  const safetyTimerRef = useRef(0)

  const onBeforeShowRef = useRef(options.onBeforeShow)
  onBeforeShowRef.current = options.onBeforeShow
  const onBeforeEditRef = useRef(options.onBeforeEdit)
  onBeforeEditRef.current = options.onBeforeEdit

  /** 作废排在下一帧、还没开始的那次切换。 */
  const cancelQueued = useCallback((): void => {
    window.cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    pendingTargetRef.current = null
  }, [])

  /** 作废等着卸旧画布的那步（交接要掉头时）。 */
  const cancelRetire = useCallback((): void => {
    retireCancelRef.current?.()
    retireCancelRef.current = null
  }, [])

  const clearSafety = useCallback((): void => {
    window.clearTimeout(safetyTimerRef.current)
    safetyTimerRef.current = 0
  }, [])

  const clearScheduled = useCallback((): void => {
    cancelQueued()
    cancelRetire()
    clearSafety()
  }, [cancelQueued, cancelRetire, clearSafety])

  // 换图（loadKey 变了）：清掉旧交接、计时与暂存的编辑视口。
  useLayoutEffect(() => {
    clearScheduled()
    cancelLanding(editSlotRef.current)
    cancelShowFlight(showSlotRef.current)
    showFromRef.current = null
    lastEditViewportRef.current = null
    containerSizeRef.current = null
    editSettledRef.current = false
    showReadyRef.current = false
    showEnteredRef.current = false
    if (editSlotRef.current !== null) editSlotRef.current.style.opacity = ''
    if (showSlotRef.current !== null) showSlotRef.current.style.opacity = ''
  }, [loadKey, clearScheduled])

  useEffect(() => clearScheduled, [clearScheduled])

  // 外部（例如跨标签页 storage 事件）在稳态下同步模式。
  useEffect(() => {
    if (pendingTargetRef.current !== null) return
    setPhase((prev) => (prev.kind === 'steady' ? syncToMode(prev, mode) : prev))
  }, [mode, setPhase])

  /** 画完这一帧再收掉交接（卸掉藏着的旧画布）；只收还在往 `to` 去的那次，中途掉过头的不收。 */
  const retireAfterPaint = useCallback(
    (to: CanvasMode): void => {
      cancelRetire()
      retireCancelRef.current = afterPaint(() => {
        retireCancelRef.current = null
        setPhase((prev) => (prev.kind === 'handoff' && prev.to === to ? finishHandoff(prev) : prev))
      })
    },
    [cancelRetire, setPhase],
  )

  /** 展示已经露面：进场也放完了就卸编辑画布，没放完等 `onShowEntered`。 */
  const retireEditOnceEntered = useCallback((): void => {
    if (showEnteredRef.current) retireAfterPaint('show')
  }, [retireAfterPaint])

  const revealToShow = useCallback(
    (reused: boolean): void => {
      const cur = phaseRef.current
      if (cur.kind !== 'handoff' || cur.to !== 'show' || cur.revealed) return
      if (reused) {
        showEnteredRef.current = false
        showFromRef.current = null
        landShow(showSlotRef.current, editSlotRef.current, {
          onReveal: (flyMs) => {
            clearSafety()
            showEnter.current?.(flyMs)
            setPhase(revealHandoff)
            if (showEnter.current === null) retireAfterPaint('show')
          },
        })
        return
      }
      if (editSlotRef.current !== null) editSlotRef.current.style.opacity = '0'
      cancelLanding(editSlotRef.current)
      clearSafety()
      setPhase(revealHandoff)
      retireEditOnceEntered()
    },
    [clearSafety, retireAfterPaint, retireEditOnceEntered, setPhase],
  )

  const onEditLanded = useCallback((): void => retireAfterPaint('edit'), [retireAfterPaint])

  const revealToEdit = useCallback((): void => {
    const cur = phaseRef.current
    if (cur.kind !== 'handoff' || cur.to !== 'edit' || cur.revealed) return
    landEdit(editSlotRef.current, showSlotRef.current, {
      onReveal: () => {
        // 露面之后落定一定会来（计时器在 flyBack 里，切走时由 cancelLanding 收掉）：兜底计时不再需要。
        clearSafety()
        setPhase(revealHandoff)
      },
      onLanded: onEditLanded,
    })
  }, [clearSafety, onEditLanded, setPhase])

  const slots = canvasSlots(phase)
  if (!slots.edit.mounted) editSettledRef.current = false
  if (!slots.show.mounted) {
    showReadyRef.current = false
    showEnteredRef.current = false
  }

  // 焦点跟着阶段走：放到画完之后挪，避免刚挂完几千个展示节点就在同一提交期调 focus() 触发整页同步重排。
  const focused = focusedCanvas(phase)
  const focusedRef = useRef(focused)
  useLayoutEffect(() => {
    if (focusedRef.current === focused) return
    focusedRef.current = focused
    const fromSlot = focused === 'show' ? editSlotRef.current : showSlotRef.current
    const toSlot = focused === 'show' ? showSlotRef.current : editSlotRef.current
    return afterPaint(() => transferFocus(fromSlot, toSlot))
  }, [focused])

  // 进入编辑交接时先把编辑层藏住；若反转回仍在挂载的旧画布则当场对称起飞。
  useLayoutEffect(() => {
    if (editSlotRef.current !== null && !slots.edit.hidden) editSlotRef.current.style.opacity = ''
    if (showSlotRef.current !== null && !slots.show.hidden) showSlotRef.current.style.opacity = ''
    if (phase.kind === 'handoff' && !phase.revealed) {
      if (phase.to === 'edit') {
        prepareLanding(editSlotRef.current)
        if (editSettledRef.current) revealToEdit()
      } else if (showReadyRef.current) {
        revealToShow(true)
      }
    }
  }, [phase, slots.edit.hidden, slots.show.hidden, revealToEdit, revealToShow])

  /** 下一帧开始交接：先量容器、记下编辑视口，再挂上另一块画布（或唤醒仍在 DOM 里的旧画布）。 */
  const queueHandoff = useCallback(
    (next: CanvasMode): void => {
      pendingTargetRef.current = next
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0
        pendingTargetRef.current = null
        cancelRetire()
        clearSafety()
        const container = containerRef.current
        if (container !== null && container.clientWidth > 0 && container.clientHeight > 0) {
          containerSizeRef.current = {
            width: container.clientWidth,
            height: container.clientHeight,
          }
        }
        if (next === 'show') {
          const currentSlots = canvasSlots(phaseRef.current)
          if (currentSlots.edit.mounted && !currentSlots.edit.exiting) {
            const vp = editFlow.getViewport()
            showFromRef.current = vp
            lastEditViewportRef.current = vp
          }
        }
        setPhase((prev) => beginHandoff(prev, next))
        safetyTimerRef.current = window.setTimeout(() => {
          safetyTimerRef.current = 0
          setPhase(finishHandoff)
        }, HANDOFF_MAX_MS)
      })
    },
    [cancelRetire, clearSafety, containerRef, editFlow, setPhase],
  )

  const setCanvasMode = useCallback(
    (next: CanvasMode, landing?: Viewport): void => {
      if (next === 'edit' && landing !== undefined) {
        lastEditViewportRef.current = landing
        // 还挂着的编辑画布会被接着用，首帧视口用不上了：看得见就滑过去；
        // 藏着的（等卸的那块）当场换好视口，卡片直接飞到定位后的位置上。
        const current = canvasSlots(phaseRef.current)
        if (current.edit.mounted) {
          void editFlow.setViewport(landing, current.edit.hidden ? undefined : { duration: 360 })
        }
      }
      if (next === 'show') {
        setShowLegend(undefined)
        onBeforeShowRef.current?.()
      } else {
        onBeforeEditRef.current?.()
      }
      setMode(next)

      // 新的一次点击顶掉排着还没开始的那次。等着卸旧画布的那步不在这里取消：
      // 点完又点回已经在去的那边（`keep`）时，它还得照常收尾。
      cancelQueued()
      const cur = phaseRef.current
      switch (planSwitch(cur, next)) {
        case 'keep':
          return
        case 'cancel':
          clearSafety()
          if (next === 'show') cancelLanding(editSlotRef.current)
          else cancelShowFlight(showSlotRef.current)
          if (editSlotRef.current !== null) editSlotRef.current.style.opacity = ''
          if (showSlotRef.current !== null) showSlotRef.current.style.opacity = ''
          setPhase(beginHandoff(cur, next))
          return
        case 'handoff':
          break
      }
      queueHandoff(next)
    },
    [setMode, cancelQueued, clearSafety, queueHandoff, editFlow, setPhase],
  )

  const onShowReady = useCallback((): void => {
    showReadyRef.current = true
    revealToShow(false)
  }, [revealToShow])

  const onShowEntered = useCallback((): void => {
    const cur = phaseRef.current
    if (cur.kind !== 'handoff' || cur.to !== 'show') return
    showEnteredRef.current = true
    if (cur.revealed) retireAfterPaint('show')
  }, [retireAfterPaint])

  const onEditSettled = useCallback((): void => {
    editSettledRef.current = true
    revealToEdit()
  }, [revealToEdit])

  const clearShowFrom = useCallback((): void => {
    showFromRef.current = null
  }, [])

  return {
    editSlotRef,
    showSlotRef,
    showFit,
    showEnter,
    showLegend,
    setShowLegend,
    edit: slots.edit,
    show: slots.show,
    editFrozen: mode !== 'edit',
    showFrozen: mode !== 'show',
    dockShow: mode === 'show' || slots.show.mounted,
    showFrom: showFromRef.current,
    lastEditViewport: lastEditViewportRef.current,
    containerSize: containerSizeRef.current,
    setCanvasMode,
    onShowReady,
    onShowEntered,
    onEditSettled,
    clearShowFrom,
  }
}
