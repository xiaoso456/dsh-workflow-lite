/**
 * dsh-workflow-lite — 浮层鼠标移出收起的纯逻辑判定。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/popoverLeave
 */

import type { Point } from '../../shared/types.ts'

/**
 * 判断 `pointerleave` 是否由指针真的移动引起（而非面板因筛选、折叠、换图在原地缩走）。
 *
 * `prev` 是指针仍在浮层 / 触发器内时的最后坐标；若与离开坐标相同，说明指针没动，是框缩了。
 */
export function pointerMoved(prev: Point | null, next: Point): boolean {
  return prev === null || prev.x !== next.x || prev.y !== next.y
}

/**
 * 切换下拉指针移出触发器与浮层合围时是否该收起：
 * - 用鼠标进过列表（`entered`）或点过某一项（`picked`）才算已激活移出收起，
 *   避免刚点开触发器、跨越中间 8px 缝隙去列表或挪开光标打字时误收；
 * - 列表里正有行内改名、删除确认卡或视图菜单开着（`held`）时不收。
 */
export function shouldCloseOnLeave(params: {
  picked: boolean
  entered: boolean
  held: boolean
}): boolean {
  return (params.picked || params.entered) && !params.held
}
