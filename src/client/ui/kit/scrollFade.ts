/**
 * dsh-workflow-lite — 滚动容器的上下渐隐（原来由 CSS 滚动时间线驱动）。
 *
 * 为什么不用 CSS 动画：那两条滚动驱动的动画动的是注册过的自定义属性（`--wl-fade-top/bottom`，喂给 `mask-image`），
 * 元素活着的时候它一直在跑——页面每算一次样式都要把动画那一份算进去，400 张卡时按一下、点一下都是一百多毫秒。
 * （实测：取消这两条动画后单帧成本 119ms → 0ms。）
 *
 * 这里提供按容器挂载的 {@link attachScrollFade} 与 {@link useScrollFade}，只在滚动、容器自身或直接子元素大小
 * 变化时重算两个长度（0~24px），同时覆盖视图外 portal 出去的模态弹窗，也不再在整棵视图根上挂全局 `MutationObserver`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/scrollFade
 */

import { type MutableRefObject, type Ref, useCallback, useRef } from 'react'

/** 渐隐最多盖多长（原来写在 `animation-range` 里的 24px）。 */
const FADE = 24

function paint(element: HTMLElement): void {
  const top = Math.max(0, Math.min(FADE, element.scrollTop))
  const bottom = Math.max(
    0,
    Math.min(FADE, element.scrollHeight - element.scrollTop - element.clientHeight),
  )
  element.style.setProperty('--wl-fade-top', `${top}px`)
  element.style.setProperty('--wl-fade-bottom', `${bottom}px`)
}

function assignRef<E>(ref: Ref<E> | undefined, value: E | null): void {
  if (ref === undefined || ref === null) return
  if (typeof ref === 'function') ref(value)
  else (ref as MutableRefObject<E | null>).current = value
}

/**
 * 为单个滚动容器接入上下渐隐：监听自身滚动、自身及首层内容大小变化，返回摘除函数。
 */
export function attachScrollFade(element: HTMLElement): () => void {
  let frame = 0
  let child: Element | null = element.firstElementChild

  const schedule = (): void => {
    if (frame !== 0) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (element.isConnected) paint(element)
    })
  }

  const sizes =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          // ResizeObserver 在排版之后、画之前回调，直接写渐隐变量赶得上第一帧，且不逼同步重排。
          if (element.isConnected) paint(element)
        })

  const observeChild = (): void => {
    if (sizes === null) return
    const next = element.firstElementChild
    if (next === child) return
    if (child !== null) sizes.unobserve(child)
    child = next
    if (child !== null) sizes.observe(child)
  }

  element.addEventListener('scroll', schedule, { passive: true })
  if (sizes !== null) {
    sizes.observe(element)
    if (child !== null) sizes.observe(child)
  } else {
    // 无 ResizeObserver 时退到下一帧量，避免在 React 提交期的回调 ref 里读 scrollTop 逼整页重排。
    schedule()
  }

  // 只看直接子节点增减（例如加载态切到列表内容时重绑 ResizeObserver），不在整棵子树上监听。
  const children =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          observeChild()
          schedule()
        })
  children?.observe(element, { childList: true })

  return () => {
    element.removeEventListener('scroll', schedule)
    sizes?.disconnect()
    children?.disconnect()
    if (frame !== 0) {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }
}

/**
 * 挂在带 `.scrollFade` 类的滚动容器 `ref` 上，同时可透传一个外部 `ref`。
 */
export function useScrollFade<E extends HTMLElement = HTMLDivElement>(
  external?: Ref<E>,
): (node: E | null) => void {
  const stopRef = useRef<(() => void) | null>(null)
  const externalRef = useRef(external)
  externalRef.current = external

  return useCallback((node: E | null) => {
    stopRef.current?.()
    stopRef.current = null
    assignRef(externalRef.current, node)
    if (node !== null) stopRef.current = attachScrollFade(node)
  }, [])
}
