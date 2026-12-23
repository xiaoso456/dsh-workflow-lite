/**
 * dsh-workflow-lite — 列表里一项占的地方，和删掉后照原处摆回去的影子（flip.ts、unroll.ts 共用）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/slot
 */

import { type Ghost, ghostClone } from '../kit/ghost.ts'
import { leaving } from './shared.ts'

/** 一项在列表里占的地方（相对列表的内边距框）：删掉后影子照这个摆回去。 */
export interface Slot {
  top: number
  left: number
  width: number
  height: number
}

/** 一项的影子，摆在它原来的位置（还没挂上）。 */
export function ghostAt(node: HTMLElement, slot: Slot): Ghost {
  const ghost = ghostClone(node)
  ghost.node.removeAttribute('data-flip')
  ghost.node.removeAttribute('data-selected')
  Object.assign(ghost.node.style, {
    position: 'absolute',
    top: `${slot.top}px`,
    left: `${slot.left}px`,
    width: `${slot.width}px`,
    height: `${slot.height}px`,
    margin: '0',
    boxSizing: 'border-box',
    // 压在滑动的项（z-index 1）下面：它们滑过时盖住淡出中的影子，不叠出重影。
    zIndex: '0',
  })
  leaving.add(ghost.node)
  return ghost
}
