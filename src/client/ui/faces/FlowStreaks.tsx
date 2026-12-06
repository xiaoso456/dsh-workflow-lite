/**
 * dsh-workflow-lite — 连线上"流动"的光带：线活起来时（编辑画布选中、悬停，展示画布悬停，实例里通往正在执行的步骤）
 * 沿着线按数据的方向走。编辑画布、展示画布共用；挂在 {@link LabelLayer} 给的那一层（画布坐标）。
 *
 * 每道光带是一枚渐变短条，头亮尾淡，颜色随线。沿路径取样，按行进方向旋转，在两端收短、淡入淡出。
 *
 * 关键帧只改 `transform` 和 `opacity`。每道光带用一个元素和一个 Web Animations 动画。
 * 线变了只换关键帧，保留动画时间。拖卡片时先隐藏、暂停，停稳后再按最终走线铺。
 * 平移、缩放或弹窗盖住画布时停在原地，结束后接着走。
 *
 * 挂上、卸掉光带本身也贵：宿主页面的 `:has()` 规则让视图里任何一次插拔都把整页样式重算一遍。
 * 因此这里用 {@link acquireStreakSlot} / {@link releaseStreakSlot} 复用标签层上的 DOM 槽位池：
 * 淡出后只藏起归还池中、不摘 DOM；首次建槽也避开画布移动期间，停稳再借。
 *
 * 系统设了「减少动态效果」就什么都不画。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/FlowStreaks
 */

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { afterPaint } from '../../app/reveal.ts'
import { type MeasuredPath, measurePath, sampleOrientedPath } from '../../model/pathSample.ts'
import { useViewCovered } from '../kit/viewCover.ts'
import { useCanvasMoving } from '../motion/canvasMoving.ts'
import { LabelLayer } from './LabelLayer.tsx'
import {
  acquireStreakSlot,
  configureStreakSlot,
  MAX_STREAKS,
  releaseStreakSlot,
  type StreakSlot,
} from './streakPool.ts'

/** 每多这么长放一道。 */
const SPACING = 200
/** 光带半长（画布像素），样式也从这里取。 */
const STREAK_HALF_LENGTH = 10
/** 沿线走的速度（画布像素 / 秒）与一圈的时长上下限。 */
const SPEED = 110
const MIN_MS = 1300
const MAX_MS = 5000
/** 端点处淡入淡出的长度（画布像素）。 */
const FADE = 22
/** 整组淡出用多久（与 CSS 里 `.streaks` 的过渡一致），之后归还槽位池。 */
const LEAVE_MS = 320
/** 线"活"起来后等多久才启光带：卡片、线的淡入淡出（最长 280ms 的光晕）大半走完再上。 */
const ENTER_DELAY_MS = 200
/** 线两次变化隔得比这短就算"正在动"；停下来这么久才按最终的线重新铺点。 */
const SETTLE_MS = 140

/** 「减少动态效果」：查询对象只建一次（每条线每次渲染都 `matchMedia` 一遍也不便宜），读的是它的实时值。 */
const MOTION_QUERY = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null

function reducedMotion(): boolean {
  return MOTION_QUERY?.matches === true
}

/**
 * 光带怎么样：`run` 照常走；`pause` 停在原地（平移、缩放画布时，视图被弹窗盖着时）；
 * `hold` 藏起来停着，松手后再按最终的线铺（拖卡片时）。
 */
type StreakMode = 'run' | 'pause' | 'hold'
/** 画布给的：拖卡片时 `hold`，其余 `run`（视口在动另有 {@link useCanvasMoving}）。 */
export const StreaksMode = createContext<'run' | 'hold'>('run')

function useStreakMode(): StreakMode {
  const mode = useContext(StreaksMode)
  const moving = useCanvasMoving()
  // 视图被弹窗盖着也停在原地：看不见，不用一帧帧地走。
  const covered = useViewCovered()
  return mode === 'run' && (moving || covered) ? 'pause' : mode
}

/** 这么长的线放几道光带。 */
function streakCount(length: number): number {
  return Math.max(1, Math.min(MAX_STREAKS, Math.round(length / SPACING)))
}

/** 沿路径等距取点，短条随切线转向，两端收短再淡掉。 */
function sample(path: MeasuredPath): Keyframe[] {
  const { length } = path
  const count = Math.max(16, Math.min(72, Math.round(length / 8)))
  const fade = Math.min(FADE, length / 3)
  return sampleOrientedPath(path, count).map(({ at, x, y, angle }, index) => {
    const room = Math.max(0, Math.min(at, length - at))
    const scale = Math.min(1, room / STREAK_HALF_LENGTH)
    return {
      offset: index / (count - 1),
      transform: `translate(${x}px, ${y}px) rotate(${angle}rad) scaleX(${scale})`,
      opacity: Math.min(1, room / fade),
    }
  })
}

export const FlowStreaks = memo(function FlowStreaks(props: {
  path: string
  /** 光带颜色：必须和这条线此刻的描边色一致（通常是一个 `var(--wl-…)`）。 */
  color: string
  /** 线是不是"活"的。变成 `false` 后先淡出、再归还槽位池。 */
  active: boolean
}): React.JSX.Element | null {
  const still = reducedMotion()
  // 平常不活的线不订阅画布移动 / 弹窗遮盖状态：大图上几百条静止的线在平移起止时零重渲染。
  const [engaged, setEngaged] = useState<{ on: boolean; immediate: boolean }>(() => ({
    on: props.active,
    immediate: props.active,
  }))
  useEffect(() => {
    if (props.active && !engaged.on) setEngaged({ on: true, immediate: false })
  }, [props.active, engaged.on])
  const done = useCallback((): void => setEngaged({ on: false, immediate: false }), [])
  if (still || (!engaged.on && !props.active)) return null
  return (
    <FlowStreaksActive
      path={props.path}
      color={props.color}
      active={props.active}
      immediate={engaged.on && engaged.immediate}
      onDone={done}
    />
  )
})

function FlowStreaksActive(props: {
  path: string
  color: string
  active: boolean
  immediate: boolean
  onDone: () => void
}): React.JSX.Element | null {
  // 画布在动（平移、缩放、定位、拖卡片）时不借也不还，停下来再说：池空首建时仍会插一次 DOM，避免落在视口动画中间。
  const quiet = useStreakMode() === 'run'
  const [mounted, setMounted] = useState(props.immediate && props.active)
  const { onDone } = props
  useEffect(() => {
    if (!props.active && !mounted) {
      onDone()
      return
    }
    if (!quiet || mounted === props.active) return
    if (!props.active) {
      const timer = setTimeout(() => {
        setMounted(false)
        onDone()
      }, LEAVE_MS)
      return () => clearTimeout(timer)
    }
    // 从这一帧画完才开始等：点卡片那一帧很重，从提交算起的话，慢机器上那一帧一画完就到点了，
    // 正赶在画布开始挪（同样隔一帧起步，见 afterPaint）之前插进来。
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = afterPaint(() => {
      timer = setTimeout(() => setMounted(true), ENTER_DELAY_MS)
    })
    return () => {
      cancel()
      clearTimeout(timer)
    }
  }, [props.active, quiet, mounted, onDone])
  if (!mounted) return null
  return <Trail path={props.path} color={props.color} leaving={!props.active} />
}

function Trail(props: { path: string; color: string; leaving: boolean }): null {
  const layer = useContext(LabelLayer)
  const mode = useStreakMode()
  const held = mode === 'hold'
  /** 光带停在原地：整组在淡出，或画布正在平移、缩放。 */
  const stopped = props.leaving || mode === 'pause'
  const slotRef = useRef<StreakSlot | null>(null)
  const running = useRef<(Animation | null)[]>([])
  const latestPath = useRef(props.path)
  latestPath.current = props.path
  const latestColor = useRef(props.color)
  latestColor.current = props.color
  /** 上一次线变的时刻；正在动时等它停下来的定时器。 */
  const changed = useRef(Number.NEGATIVE_INFINITY)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 拖卡片期间藏起来了（松手后还要等停稳再铺）。 */
  const frozen = useRef(false)
  const stoppedRef = useRef(stopped)
  stoppedRef.current = stopped

  const lay = useCallback((d: string, color: string): void => {
    const slot = slotRef.current
    if (slot === null) return
    const path = measurePath(d)
    if (path === null) return
    const { length } = path
    const streaks = streakCount(length)
    configureStreakSlot(slot, color, STREAK_HALF_LENGTH, streaks)
    const duration = Math.min(MAX_MS, Math.max(MIN_MS, (length / SPEED) * 1000))
    // 同一条线的光带共用一套关键帧，错开起点。
    const base = new KeyframeEffect(null, sample(path), {
      duration,
      iterations: Number.POSITIVE_INFINITY,
      easing: 'linear',
    })
    for (let streak = 0; streak < MAX_STREAKS; streak += 1) {
      const element = slot.spans[streak]
      const current = running.current[streak]
      if (element == null || streak >= streaks) {
        current?.cancel()
        running.current[streak] = null
        continue
      }
      const effect = new KeyframeEffect(base)
      effect.target = element
      effect.updateTiming({ delay: -(duration * streak) / streaks - duration })
      if (current != null) {
        current.effect = effect
        continue
      }
      const animation = new Animation(effect, document.timeline)
      animation.play()
      running.current[streak] = animation
    }
    if (stoppedRef.current) for (const animation of running.current) animation?.pause()
  }, [])

  // 从标签层的槽位池借一枚光带节点；卸载时归还池中（不摘 DOM）。
  useLayoutEffect(() => {
    if (layer === null) return
    const slot = acquireStreakSlot(layer)
    slotRef.current = slot
    lay(latestPath.current, latestColor.current)
    return () => {
      if (settle.current !== null) {
        clearTimeout(settle.current)
        settle.current = null
      }
      for (const animation of running.current) animation?.cancel()
      running.current = []
      slotRef.current = null
      releaseStreakSlot(layer, slot)
    }
  }, [layer, lay])

  useLayoutEffect(() => {
    const slot = slotRef.current
    if (slot !== null) slot.root.setAttribute('data-leaving', String(props.leaving))
  }, [props.leaving])

  useLayoutEffect(() => {
    const slot = slotRef.current
    if (slot !== null) slot.root.style.setProperty('--wl-streak', props.color)
  }, [props.color])

  useLayoutEffect(() => {
    const slot = slotRef.current
    if (slot === null) return
    const now = performance.now()
    const hide = (): void => {
      slot.root.setAttribute('data-moving', 'true')
      for (const animation of running.current) animation?.pause()
    }
    if (held) {
      // 拖卡片中：藏着、停着，线怎么变都不铺。
      changed.current = now
      if (settle.current !== null) {
        clearTimeout(settle.current)
        settle.current = null
      } else if (!frozen.current) {
        hide()
      }
      frozen.current = true
      return
    }
    const rapid = frozen.current || settle.current !== null || now - changed.current < SETTLE_MS
    changed.current = now
    if (!rapid) {
      lay(props.path, latestColor.current)
      return
    }
    // 线在连续变（或刚松手）：先淡出、暂停，停下来再按最终的线铺一次。
    if (settle.current !== null) clearTimeout(settle.current)
    else if (!frozen.current) hide()
    frozen.current = false
    settle.current = setTimeout(() => {
      settle.current = null
      const liveSlot = slotRef.current
      if (liveSlot === null) return
      lay(latestPath.current, latestColor.current)
      if (!stoppedRef.current) for (const animation of running.current) animation?.play()
      liveSlot.root.setAttribute('data-moving', 'false')
    }, SETTLE_MS)
  }, [props.path, held, lay])

  // 淡出、平移缩放时停在原地，又活过来 / 停手就接着走（藏着等铺的时候由铺完那一下接着走）。
  useLayoutEffect(() => {
    if (stopped) {
      for (const animation of running.current) animation?.pause()
      return
    }
    if (!frozen.current && settle.current === null) {
      for (const animation of running.current) animation?.play()
    }
  }, [stopped])

  return null
}
