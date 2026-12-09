/**
 * dsh-workflow-lite — 右侧面板：步骤库里点中一项时看它的详情，画布上选中东西时看它的属性。
 *
 * 画布属性面板使用 {@link InspectorSlot} 常驻槽位：首次打开后收起只藏不摘 DOM，
 * 再次点选或取消选中时避免整棵右栏插拔触发宿主 `:has()` 整页样式重算。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/InspectorPanes
 */

import { useEffect, useState } from 'react'
import type { NodeData, WorkflowDocument } from '../../../../shared/types.ts'
import type { HostAccess } from '../../../app/host.ts'
import type { Workflow } from '../../../app/useWorkflow.ts'
import type { T } from '../../../i18n.ts'
import { findNode, type Selection } from '../../../model/editor.ts'
import type { LibraryFocus, StepSource } from '../../../model/library.ts'
import css from '../../chrome/frame.module.css'
import { InspectorSlot } from '../../chrome/InspectorSlot.tsx'
import { Inspector } from '../../editor/Inspector.tsx'
import { StepPanel } from '../../editor/StepPanel.tsx'

function selectionExists(doc: WorkflowDocument, selection: NonNullable<Selection>): boolean {
  if (selection.kind === 'node') return findNode(doc, selection.id) !== undefined
  return doc.edges.some((edge) => edge.id === selection.id)
}

export function InspectorPanes({
  t,
  wf,
  live,
  focus,
  focusPrompt,
  focusLibrary,
  addToCanvas,
  freshTemplateLook,
  freeStepName,
  select,
  duplicate,
  removeNode,
  focusCanvas,
  onFocusFile,
  host,
  openMemoryPick,
}: {
  t: T
  wf: Workflow
  live: boolean
  focus: LibraryFocus | null
  focusPrompt: boolean
  focusLibrary(next: LibraryFocus | null): void
  addToCanvas(source: StepSource): void
  freshTemplateLook(): Pick<NodeData, 'icon' | 'color'>
  freeStepName(base: string): string
  select(selection: Selection): void
  duplicate(id: string): void
  removeNode(id: string): void
  focusCanvas(): void
  onFocusFile(id: string | null): void
  host: HostAccess
  openMemoryPick: React.ComponentProps<typeof Inspector>['onPickMemory']
}): React.JSX.Element {
  const { state, analysis } = wf
  const doc = state.doc

  // 记住同一工作流里最近一次有效选中：取消选中时保活常驻槽位里的面板实例，下次点卡零插拔。
  const [cached, setCached] = useState<{
    name: string | null
    selection: NonNullable<Selection>
  } | null>(null)
  useEffect(() => {
    if (state.phase !== 'ready' || doc === null || focus !== null) {
      setCached((prev) => (prev === null ? prev : null))
      return
    }
    const sel = state.selection
    if (sel !== null) {
      setCached((prev) =>
        prev !== null && prev.name === state.name && prev.selection === sel
          ? prev
          : { name: state.name, selection: sel },
      )
      return
    }
    setCached((prev) => {
      if (prev === null) return prev
      return prev.name === state.name && selectionExists(doc, prev.selection) ? prev : null
    })
  }, [state.phase, state.name, state.selection, doc, focus])

  const liveSelection =
    state.phase === 'ready' && focus === null && doc !== null && analysis !== null
      ? state.selection
      : null
  const validCached =
    cached !== null &&
    state.phase === 'ready' &&
    focus === null &&
    doc !== null &&
    analysis !== null &&
    cached.name === state.name &&
    selectionExists(doc, cached.selection)
      ? cached.selection
      : null
  const shownSelection = liveSelection ?? validCached

  return (
    <>
      {live && focus !== null && (
        <div className={css.inspector}>
          <StepPanel
            t={t}
            wf={wf}
            focus={focus}
            onFocus={focusLibrary}
            onAddToCanvas={addToCanvas}
            onCopyToMine={(seed, id) =>
              focusLibrary({
                kind: 'new',
                seed: { ...seed, ...freshTemplateLook() },
                name: freeStepName(`my-${id}`),
              })
            }
          />
        </div>
      )}

      {shownSelection !== null && doc !== null && analysis !== null && (
        <InspectorSlot open={liveSelection !== null}>
          <Inspector
            t={t}
            doc={doc}
            analysis={analysis}
            selection={shownSelection}
            focusPrompt={focusPrompt && liveSelection?.kind === 'node'}
            onEdit={wf.edit}
            onSelect={select}
            onSeal={wf.seal}
            onDuplicate={duplicate}
            onRemoveNode={(id) => {
              removeNode(id)
              focusCanvas()
            }}
            onSaveTemplate={wf.saveTemplate}
            onFocusFile={onFocusFile}
            host={host}
            workflow={state.name}
            onPickMemory={openMemoryPick}
          />
        </InspectorSlot>
      )}
    </>
  )
}
