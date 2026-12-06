/**
 * dsh-workflow-lite — React Flow 报上来的节点变化：记下量出的尺寸（卡片歪着时变了大小的，摆正后再量连接点），
 * 拖动中只改临时坐标，松手一次写进文档。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/hooks/useNodeChanges
 */

import type { OnNodesChange } from '@xyflow/react'
import { useCallback } from 'react'
import type { Point, WorkflowDocument } from '../../../../shared/types.ts'
import type { Size } from '../../../model/canvasGeometry.ts'
import type { Edit } from '../../../model/editor.ts'
import { cardSize } from '../../../model/layout.ts'
import type { FlowNode } from '../types.ts'

export interface NodeChangesInput {
  /** 当前最新文档：卡片首次量出尺寸时与标称尺寸对照，一致就不必触发整图重算走线。 */
  docRef: React.MutableRefObject<WorkflowDocument>
  /** 量出来的卡片尺寸（见 `useCardSizes`）：这里记下 React Flow 报上来的。 */
  sizes: Map<string, Size>
  draggingRef: React.MutableRefObject<Record<string, Point>>
  setSized: React.Dispatch<React.SetStateAction<number>>
  setDragging: React.Dispatch<React.SetStateAction<Record<string, Point>>>
  /** 量过的卡又变了大小：卡片这时歪着的话，摆正后再量一次连接点（见 `useSteadyHandles`）。 */
  steady(id: string): void
  onEdit(edit: Edit): void
}

export function useNodeChanges({
  docRef,
  sizes,
  draggingRef,
  setSized,
  setDragging,
  steady,
  onEdit,
}: NodeChangesInput) {
  const onNodesChange = useCallback<OnNodesChange<FlowNode>>(
    (changes): void => {
      let moved: Record<string, Point> | null = null
      let resized = false
      const settled: Record<string, Point> = {}
      let finished = false
      for (const change of changes) {
        if (change.type === 'dimensions' && change.dimensions !== undefined) {
          const before = sizes.get(change.id)
          if (before === undefined) {
            const node = docRef.current.nodes.find((candidate) => candidate.id === change.id)
            const nominal = node === undefined ? null : cardSize(node)
            if (
              nominal === null ||
              Math.abs(nominal.w - change.dimensions.width) > 0.5 ||
              Math.abs(nominal.h - change.dimensions.height) > 0.5
            ) {
              resized = true
            }
          } else if (
            Math.abs(before.width - change.dimensions.width) > 0.5 ||
            Math.abs(before.height - change.dimensions.height) > 0.5
          ) {
            resized = true
            steady(change.id)
          }
          sizes.set(change.id, change.dimensions)
          continue
        }
        if (change.type !== 'position' || change.position === undefined) continue
        if (change.dragging === false) {
          finished = true
          settled[change.id] = change.position
        } else {
          moved = { ...(moved ?? draggingRef.current), [change.id]: change.position }
        }
      }
      if (resized) setSized((count) => count + 1)
      if (finished) {
        // 松手：把这次拖拽的终点一次写进文档，同一批里清掉临时坐标。
        onEdit({ type: 'moveNodes', positions: { ...draggingRef.current, ...settled } })
        setDragging({})
        return
      }
      if (moved !== null) setDragging(moved)
    },
    [docRef, onEdit, sizes, steady],
  )
  return onNodesChange
}
