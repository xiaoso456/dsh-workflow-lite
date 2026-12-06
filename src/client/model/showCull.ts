/**
 * dsh-workflow-lite — 展示画布（ShowScene）的视口裁剪（纯函数，不碰界面）。
 *
 * 展示模式初次打开时按全图缩放，整张图都在视口内，走 O(1) 快速通道原样返回 `layout`（零分配）；
 * 放大后只挂视口区域附近（加边距）的步骤、停靠条、触发卡、看板、连线和牌子，
 * 把大图放大时的 DOM 数量从近万降到一千上下，平移和缩放不再拖累全页样式与绘制。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showCull
 */

import type { Viewbox } from './cull.ts'
import type { Box, ShowLayout } from './showLayout.ts'

/** 卡片角片、入口圆点、悬停描边在框外的余量（画布像素）。 */
const PAD = 48

export interface ShowCullPins {
  steps?: ReadonlySet<string>
  docks?: ReadonlySet<string>
  boards?: ReadonlySet<string>
  triggers?: ReadonlySet<string>
  lines?: ReadonlySet<string>
}

function overlaps(box: Box, region: Viewbox): boolean {
  return (
    box.x + box.w + PAD >= region.x &&
    box.x - PAD <= region.x + region.w &&
    box.y + box.h + PAD >= region.y &&
    box.y - PAD <= region.y + region.h
  )
}

function pointIn(x: number, y: number, region: Viewbox): boolean {
  return (
    x + PAD >= region.x &&
    x - PAD <= region.x + region.w &&
    y + PAD >= region.y &&
    y - PAD <= region.y + region.h
  )
}

function spanOverlaps(a: Box, b: Box, region: Viewbox): boolean {
  const minX = Math.min(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxX = Math.max(a.x + a.w, b.x + b.w)
  const maxY = Math.max(a.y + a.h, b.y + b.h)
  return (
    maxX + PAD >= region.x &&
    minX - PAD <= region.x + region.w &&
    maxY + PAD >= region.y &&
    minY - PAD <= region.y + region.h
  )
}

/**
 * 按当前视口区域裁出展示画布需要挂的元素。
 * - `region === null`（小图或未启用）或 `region` 完整包住整张图时直接返回原 `layout`（同一引用）。
 * - 正在交互、开着短卡或悬停中的元素通过 `pins` 钉住，不因视口裁剪消失。
 */
export function cullShowLayout(
  layout: ShowLayout,
  region: Viewbox | null,
  pins?: ShowCullPins,
): ShowLayout {
  if (region === null) return layout
  const b = layout.bounds
  if (
    region.x <= b.x &&
    region.y <= b.y &&
    region.x + region.w >= b.x + b.w &&
    region.y + region.h >= b.y + b.h
  ) {
    return layout
  }
  const stepBoxes = new Map<string, Box>()
  for (const step of layout.steps) stepBoxes.set(step.id, step)

  const steps = layout.steps.filter(
    (step) => pins?.steps?.has(step.id) === true || overlaps(step, region),
  )
  const keptSteps = new Set(steps.map((step) => step.id))
  const docks = layout.docks.filter(
    (dock) => pins?.docks?.has(dock.id) === true || overlaps(dock, region),
  )
  const boards = layout.boards.filter(
    (board) => pins?.boards?.has(board.id) === true || overlaps(board, region),
  )
  const triggers = layout.triggers.filter(
    (trigger) => pins?.triggers?.has(trigger.id) === true || overlaps(trigger, region),
  )
  const entries = layout.entries.filter((entry) => keptSteps.has(entry.step))
  const lines = layout.lines.filter((line) => {
    if (pins?.lines?.has(line.id) === true) return true
    if (keptSteps.has(line.source) || keptSteps.has(line.target)) return true
    if (line.chip !== null && pointIn(line.chip.x, line.chip.y, region)) return true
    const src = stepBoxes.get(line.source)
    const dst = stepBoxes.get(line.target)
    return src !== undefined && dst !== undefined && spanOverlaps(src, dst, region)
  })
  const wide = layout.wide !== null && overlaps(layout.wide, region) ? layout.wide : null
  const triggerBand =
    layout.triggerBand !== null && overlaps(layout.triggerBand.box, region)
      ? layout.triggerBand
      : null

  return {
    ...layout,
    steps,
    docks,
    boards,
    triggers,
    triggerBand,
    entries,
    lines,
    wide,
  }
}
