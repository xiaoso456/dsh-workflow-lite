/**
 * dsh-workflow-lite — 编辑 / 展示切换时把焦点留在画布上：旧画布卸下时焦点会掉到 body，
 * 视图根上的快捷键（E、F、方向键）就收不到了。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/showFocus
 */

const CANVAS = '[data-testid="wl-canvas"], [data-testid="wl-show"]'
/** 新画布最晚几帧内挂上（实例视图要等数据时会晚一点）。 */
const MAX_FRAMES = 10

/**
 * 焦点原本在画布上：等旧画布卸下，立刻把焦点交给新画布（在下一次按键之前，连按 E 不丢）。
 * 焦点原本在别的控件上（比如刚点的「展示」按钮）就不动它。
 */
export function keepCanvasFocus(root: HTMLElement | null): void {
  const active0 = document.activeElement
  const before = active0 === document.body ? null : active0
  if (before !== null && !before.matches(CANVAS)) return
  let frames = 0
  const settle = (): void => {
    const active = document.activeElement
    // 旧画布还挂着（还没提交）就再等。
    const waiting = before?.isConnected === true
    const canvas = waiting ? null : root?.querySelector<HTMLElement>(CANVAS)
    if (canvas !== undefined && canvas !== null) {
      // 这期间焦点被挪去了别处（打开了弹层、点了输入框）就不抢。
      if (active === null || active === document.body) canvas.focus({ preventScroll: true })
      return
    }
    frames += 1
    if (frames <= MAX_FRAMES) requestAnimationFrame(settle)
  }
  // React 在本次事件之后的微任务里提交；排在它后面，提交完就接上焦点。
  queueMicrotask(settle)
}
