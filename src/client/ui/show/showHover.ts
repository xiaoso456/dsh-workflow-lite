/**
 * dsh-workflow-lite — 展示画布上指针悬停着什么，以及块摆放的样式。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/showHover
 */

/** 悬停着什么：步骤、停靠条、看板、线（只改属性，不插拔）。 */
export interface ShowHover {
  step: string | null
  board: string | null
  dock: string | null
  line: string | null
}

export const NO_HOVER: ShowHover = { step: null, board: null, dock: null, line: null }

/** 一块的位置、大小（画布坐标）。 */
export interface PlacedBox {
  x: number
  y: number
  w: number
  h: number
}

/** 进场时从编辑位置或旧布局位置带过来的位移。 */
export interface EnterOffset {
  dx: number
  dy: number
}

/**
 * 摆到最终位置 `(x, y)`；带有 `from` 时把进场位移写进 `--wl-dx` / `--wl-dy`，
 * 由 CSS `@keyframes showGlideA/B` 负责从旧位置滑到 `0 0`，无需二次渲染。
 * 位置、尺寸取整：排版里按一半居中的会落在半像素上，1px 的描边就跨两个像素、糊成两道浅线。
 */
export function placed(box: PlacedBox, from?: EnterOffset): React.CSSProperties {
  const style: React.CSSProperties & Record<string, string | number> = {
    transform: `translate(${Math.round(box.x)}px, ${Math.round(box.y)}px)`,
    width: Math.round(box.w),
    height: Math.round(box.h),
  }
  if (from !== undefined && (Math.abs(from.dx) >= 0.5 || Math.abs(from.dy) >= 0.5)) {
    style['--wl-dx'] = `${Math.round(from.dx)}px`
    style['--wl-dy'] = `${Math.round(from.dy)}px`
  }
  return style
}
