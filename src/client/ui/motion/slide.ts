/**
 * dsh-workflow-lite — 位移动画：让一项看上去还在旧位置，再滑到新位置；半路又变了，从此刻看上去的地方接着滑。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/slide
 */

import { EASE } from './shared.ts'

/** 列表里一项滑到新位置多久。 */
export const FLIP_MS = 240

/** 正在滑的项：位置又变了时，从它此刻看上去的地方接着滑，不是先跳回上一次的起点。 */
const sliding = new WeakMap<HTMLElement, Animation>()

export function slideOffset(child: HTMLElement): readonly [number, number] {
  if (sliding.get(child)?.playState !== 'running') return [0, 0]
  const [across = 0, down = 0] = getComputedStyle(child).translate.split(' ').map(Number.parseFloat)
  return [across || 0, down || 0]
}

/**
 * 让一项看上去还在 `offset`（新位置之上多少像素）、`across`（新位置左边多少像素）的地方，再滑到新位置。
 * 纵向列表只有 `offset`；一排会折行的小件（时刻框）两个方向都有；图上的点（定时的「接下来 7 天」）只有 `across`。
 * 还在半路又变了，从此刻看上去的地方接着滑。
 *
 * 动的是单独的 `translate` 属性，不是 `transform`：它排在 `scale` / `transform` 外面，
 * 项自己的缩放（下一次的点放大一圈）不会把位移也放大，项自己的 transform（入场的小位移）也不会被盖掉。
 * `ms`：滑多久，缺省和列表一样；跟着别的动画一起动时（{@link useRowSlide} 跟着 useGlide）给它的时长。
 */
export function slide(child: HTMLElement, offset: number, across = 0, ms = FLIP_MS): void {
  const [currentX, currentY] = slideOffset(child)
  const fromX = across + currentX
  const fromY = offset + currentY
  slideFrom(child, fromY, fromX, ms)
}

export function slideFrom(
  child: HTMLElement,
  fromY: number,
  fromX: number,
  ms: number,
  delay = 0,
  easing = EASE,
): Animation | null {
  const still = Math.abs(fromY) < 0.5 && Math.abs(fromX) < 0.5
  return run(child, still ? [] : [`${fromX}px ${fromY}px`, '0px 0px'], {
    duration: ms,
    delay,
    easing,
  })
}

/** 照 `path` 滑：一串等间隔时刻离落定处多远（竖向），最后落定。 */
export function slideAlong(
  child: HTMLElement,
  path: readonly number[],
  ms: number,
): Animation | null {
  return run(child, slidePath(path), { duration: ms })
}

/** 一串竖向位移写成关键帧里的 `translate`。 */
export function slidePath(path: readonly number[]): string[] {
  return path.map((y) => `0px ${y}px`)
}

/** 放一段位移，接手上一段；`translate` 空着就只把上一段停掉。 */
function run(
  child: HTMLElement,
  translate: readonly string[],
  timing: KeyframeAnimationOptions,
): Animation | null {
  const running = sliding.get(child)
  if (running !== undefined) {
    running.cancel()
    child.style.removeProperty('z-index')
  }
  if (translate.length === 0) return null
  const anim = child.animate({ translate: [...translate] }, { ...timing, fill: 'backwards' })
  sliding.set(child, anim)
  // 滑动的项盖在新出现 / 正在淡出的项上面（项有不透明底色时像帘子一样把它们盖住再露出来）：
  // 放完（或被下一次滑动接手）再还原。
  child.style.zIndex = '1'
  anim.addEventListener('finish', () => {
    if (sliding.get(child) === anim) child.style.removeProperty('z-index')
  })
  return anim
}

/**
 * 一项正在滑的话，此刻离落定处还有多远（竖向）。按动画的进度算，不问样式：刚被摘掉的元素已经没有样式可问。
 */
export function leftToSlide(child: HTMLElement): number {
  const anim = sliding.get(child)
  if (anim?.playState !== 'running' || !(anim.effect instanceof KeyframeEffect)) return 0
  const path = anim.effect
    .getKeyframes()
    .map((frame) => Number.parseFloat(String(frame.translate).split(' ')[1] ?? '') || 0)
  const at = (anim.effect.getComputedTiming().progress ?? 1) * (path.length - 1)
  const from = path[Math.floor(at)] ?? 0
  return from + ((path[Math.ceil(at)] ?? 0) - from) * (at % 1)
}
