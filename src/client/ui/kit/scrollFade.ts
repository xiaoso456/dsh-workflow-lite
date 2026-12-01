/**
 * dsh-workflow-lite — 滚动容器的上下渐隐（原来由 CSS 滚动时间线驱动）。
 *
 * 为什么不用 CSS 动画：那两条滚动驱动的动画动的是注册过的自定义属性（`--wl-fade-top/bottom`，喂给 `mask-image`），
 * 元素活着的时候它一直在跑——页面每算一次样式都要把动画那一份算进去，400 张卡时按一下、点一下都是一百多毫秒。
 * （实测：取消这两条动画后单帧成本 119ms → 0ms。）
 *
 * 改成滚动时自己算同样的两个长度（0~24px，和原来的 `animation-range: 0 24px / calc(100% - 24px) 100%` 一致），
 * 不滚动就什么都不做；画面与原来逐像素相同。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/scrollFade
 */

/** 渐隐最多盖多长（原来写在 `animation-range` 里的 24px）。 */
const FADE = 24
/** 样式模块的类名带哈希，但名字还在里面（`<hash>_scrollFade`），按名字后缀找。 */
const SELECTOR = '[class*="scrollFade"]'

function paint(element: HTMLElement): void {
  const top = Math.max(0, Math.min(FADE, element.scrollTop))
  const bottom = Math.max(
    0,
    Math.min(FADE, element.scrollHeight - element.scrollTop - element.clientHeight),
  )
  element.style.setProperty('--wl-fade-top', `${top}px`)
  element.style.setProperty('--wl-fade-bottom', `${bottom}px`)
}

/**
 * 在 `root` 底下把滚动的容器接上：滚动、内容长短变化时算一遍两个长度。
 * 返回摘除函数。
 */
export function installScrollFade(root: HTMLElement): () => void {
  const frames = new WeakMap<HTMLElement, number>()
  const schedule = (element: HTMLElement): void => {
    if (frames.has(element)) return
    frames.set(
      element,
      requestAnimationFrame(() => {
        frames.delete(element)
        if (element.isConnected) paint(element)
      }),
    )
  }
  const sizes =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          for (const entry of entries)
            if (entry.target instanceof HTMLElement) schedule(entry.target)
        })
  const watch = (): void => {
    for (const element of root.querySelectorAll<HTMLElement>(SELECTOR)) {
      if (element.dataset.fadeBound === 'true') continue
      element.dataset.fadeBound = 'true'
      paint(element)
      sizes?.observe(element)
      if (element.firstElementChild !== null) sizes?.observe(element.firstElementChild)
    }
  }
  const onScroll = (event: Event): void => {
    const element = event.target
    if (element instanceof HTMLElement && element.matches(SELECTOR)) schedule(element)
  }
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  const added = new MutationObserver(() => watch())
  added.observe(root, { childList: true, subtree: true })
  watch()
  return () => {
    document.removeEventListener('scroll', onScroll, true)
    added.disconnect()
    sizes?.disconnect()
  }
}
