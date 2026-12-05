/**
 * dsh-workflow-lite — 编辑 / 展示模式切换协调器（模板编辑与实例视图共用）。
 *
 * - 第 0 帧：立即更新 `mode`（顶栏、按钮药丸、步骤库、缩放条瞬时响应，不被画布重挂载卡住）；
 * - 第 1 帧（`requestAnimationFrame`）：量容器尺寸、记下编辑视口，进入双画布交接；
 * - 新画布就绪后同帧揭开旧画布、转移焦点，等下一帧画完再卸载旧画布（零 `ghostClone`）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/useCanvasModeSwitch
 */

import type { ReactFlowInstance } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Viewport } from '../../../shared/types.ts'
import type { CanvasMode } from '../../app/showPrefs.ts'
import type { ShowLegendKey } from '../../model/showLegend.ts'
import { afterPaint } from '../motion/shared.ts'
import { cancelLanding, landEdit, prepareLanding } from './flyBack.ts'
import {
  beginHandoff,
  type CanvasSlots,
  canvasSlots,
  finishHandoff,
  type ModePhase,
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
  onEditSettled(): void
  clearShowFrom(): void
}

function transferFocus(fromSlot: HTMLElement | null, toSlot: HTMLElement | null): void {
  if (toSlot === null) return
  const active = document.activeElement
  const onCanvas =
    active === null || active === document.body || Boolean(fromSlot?.contains(active))
  if (!onCanvas) return
  const target = toSlot.querySelector<HTMLElement>(
    '[data-testid="wl-canvas"], [data-testid="wl-show"]',
  )
  target?.focus({ preventScroll: true })
}

export function useCanvasModeSwitch(options: UseCanvasModeSwitchOptions): CanvasModeSwitch {
  const { mode, setMode, loadKey, containerRef, editFlow } = options
  const editSlotRef = useRef<HTMLDivElement>(null)
  const showSlotRef = useRef<HTMLDivElement>(null)
  const showFit = useRef<(() => void) | null>(null)
  const [showLegend, setShowLegend] = useState<readonly ShowLegendKey[] | undefined>(undefined)

  const [phase, setPhase] = useState<ModePhase>(() => steadyPhase(mode))
  const phaseRef = useRef(phase)
  phaseRef.current = phase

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

  const frameRef = useRef(0)
  const pendingTargetRef = useRef<CanvasMode | null>(null)
  const retireCancelRef = useRef<(() => void) | null>(null)
  const safetyTimerRef = useRef(0)

  const onBeforeShowRef = useRef(options.onBeforeShow)
  onBeforeShowRef.current = options.onBeforeShow
  const onBeforeEditRef = useRef(options.onBeforeEdit)
  onBeforeEditRef.current = options.onBeforeEdit

  const clearScheduled = useCallback((): void => {
    window.cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    pendingTargetRef.current = null
    retireCancelRef.current?.()
    retireCancelRef.current = null
    window.clearTimeout(safetyTimerRef.current)
    safetyTimerRef.current = 0
  }, [])

  // 换图（loadKey 变了）：清掉旧交接、计时与暂存的编辑视口。
  useLayoutEffect(() => {
    clearScheduled()
    cancelLanding(editSlotRef.current)
    showFromRef.current = null
    lastEditViewportRef.current = null
    containerSizeRef.current = null
    editSettledRef.current = false
    showReadyRef.current = false
    if (editSlotRef.current !== null) editSlotRef.current.style.opacity = ''
    if (showSlotRef.current !== null) showSlotRef.current.style.opacity = ''
  }, [loadKey, clearScheduled])

  useEffect(() => clearScheduled, [clearScheduled])

  // 外部（例如跨标签页 storage 事件）在稳态下同步模式。
  useEffect(() => {
    if (pendingTargetRef.current !== null) return
    setPhase((prev) => (prev.kind === 'steady' ? syncToMode(prev, mode) : prev))
  }, [mode])

  const revealToShow = useCallback((): void => {
    const cur = phaseRef.current
    if (cur.kind !== 'handoff' || cur.to !== 'show' || cur.revealed) return
    transferFocus(editSlotRef.current, showSlotRef.current)
    if (editSlotRef.current !== null) editSlotRef.current.style.opacity = '0'
    setPhase(revealHandoff)
    retireCancelRef.current?.()
    retireCancelRef.current = afterPaint(() => {
      retireCancelRef.current = null
      window.clearTimeout(safetyTimerRef.current)
      safetyTimerRef.current = 0
      setPhase(finishHandoff)
    })
  }, [])

  const revealToEdit = useCallback((): void => {
    const cur = phaseRef.current
    if (cur.kind !== 'handoff' || cur.to !== 'edit' || cur.revealed) return
    landEdit(editSlotRef.current, showSlotRef.current, () => {
      transferFocus(showSlotRef.current, editSlotRef.current)
      setPhase(revealHandoff)
      retireCancelRef.current?.()
      retireCancelRef.current = afterPaint(() => {
        retireCancelRef.current = null
        window.clearTimeout(safetyTimerRef.current)
        safetyTimerRef.current = 0
        setPhase(finishHandoff)
      })
    })
  }, [])

  const slots = canvasSlots(phase)
  if (!slots.edit.mounted) editSettledRef.current = false
  if (!slots.show.mounted) showReadyRef.current = false

  // 进入编辑交接时先把编辑层藏住，若反转回仍在挂载的编辑画布则直接起飞。
  useLayoutEffect(() => {
    if (editSlotRef.current !== null && !slots.edit.hidden) editSlotRef.current.style.opacity = ''
    if (showSlotRef.current !== null && !slots.show.hidden) showSlotRef.current.style.opacity = ''
    if (phase.kind === 'handoff' && !phase.revealed) {
      if (phase.to === 'edit') {
        prepareLanding(editSlotRef.current)
        if (editSettledRef.current) revealToEdit()
      } else if (showReadyRef.current) {
        revealToShow()
      }
    }
  }, [phase, slots.edit.hidden, slots.show.hidden, revealToEdit, revealToShow])

  const setCanvasMode = useCallback(
    (next: CanvasMode, landing?: Viewport): void => {
      if (next === 'edit' && landing !== undefined) {
        lastEditViewportRef.current = landing
        // 还没卸掉的编辑画布（展示还没露面就切回来）：首帧视口用不上了，直接滑过去。
        const slots = canvasSlots(phaseRef.current)
        if (slots.edit.mounted && !slots.edit.exiting) {
          void editFlow.setViewport(landing, { duration: 360 })
        }
      }
      if (next === 'show') {
        setShowLegend(undefined)
        onBeforeShowRef.current?.()
      } else {
        onBeforeEditRef.current?.()
      }
      setMode(next)

      clearScheduled()
      const cur = phaseRef.current

      // 还在第 0 帧排队中又切回当前稳态：无需挂载另一块画布。
      if (cur.kind === 'steady' && cur.active === next) return

      // 还没露面就反转：立即取消交接，回到原画布稳态。
      if (cur.kind === 'handoff' && !cur.revealed && cur.from === next) {
        if (next === 'show') cancelLanding(editSlotRef.current)
        if (editSlotRef.current !== null) editSlotRef.current.style.opacity = ''
        if (showSlotRef.current !== null) showSlotRef.current.style.opacity = ''
        setPhase(beginHandoff(cur, next))
        return
      }

      pendingTargetRef.current = next
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0
        pendingTargetRef.current = null
        const container = containerRef.current
        if (container !== null && container.clientWidth > 0 && container.clientHeight > 0) {
          containerSizeRef.current = {
            width: container.clientWidth,
            height: container.clientHeight,
          }
        }
        if (next === 'show') {
          cancelLanding(editSlotRef.current)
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
    [setMode, clearScheduled, containerRef, editFlow],
  )

  const onShowReady = useCallback((): void => {
    showReadyRef.current = true
    revealToShow()
  }, [revealToShow])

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
    onEditSettled,
    clearShowFrom,
  }
}
