/**
 * dsh-workflow-lite — 画布上展示卡的数据：当前的图（给异步排版回来时对照）、点开查看、「上次执行」。
 *
 * 模板里文件还没生成，能看的是「上次执行」：这个工作流最近真的生成了它的实例里的那一份。开着展示的项随画布轮询；
 * 没开展示的（展示模式里指着看的）按需问一次（`want`），问到了一样进 `outputs`。
 * 点开时自定义文字直接看；文件、文件夹打开「上次执行」那个实例里的那一份，没有就打不开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/useCanvasDisplay
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import { isResource } from '../../../../shared/model.ts'
import type { ResourceItem, ResourceNode } from '../../../../shared/types.ts'
import type { RunLatestOutput } from '../../../../shared/wire/run.ts'
import { displayKey, useLatestOutputs } from '../../../app/useDisplayStats.ts'
import type { Workflow } from '../../../app/useWorkflow.ts'
import { type WorkflowLiteRpc, withSession } from '../../../rpc.ts'

export interface CanvasDisplayInput {
  rpc: WorkflowLiteRpc
  state: Workflow['state']
  runId: string | null
  openRun(id: string): void
  /** 视图被弹窗盖着：「上次执行」先不问。 */
  quiet: boolean
  /** 当前会话：派生图现场建实例时用它的触发集合。 */
  session?: string
}

/** 模板里打开着的「上次执行」的文件或文件夹：那个实例、那边的项号。 */
export interface LatestOpen {
  instance: string
  node: string
  item: number
  entry: ResourceItem
  /** 文件夹：一打开先看里面的哪一份。 */
  initial?: string | undefined
}

export function useCanvasDisplay({
  rpc,
  state,
  runId,
  openRun,
  quiet,
  session,
}: CanvasDisplayInput) {
  /** 当前的图（异步排版回来时据此判断图是不是已经变了）。 */
  const docRef = useRef(state.doc)
  docRef.current = state.doc
  /** 打开的自定义文字。 */
  const [textView, setTextView] = useState<ResourceItem | null>(null)
  /** 打开的「上次执行」的文件、文件夹。 */
  const [latestOpen, setLatestOpen] = useState<LatestOpen | null>(null)
  const workflow = runId === null ? (state.name ?? null) : null
  /** 展示卡的「上次执行」：随画布轮询（看着实例时不问）。 */
  const polled = useLatestOutputs(rpc, workflow, state.doc, quiet, session)
  /** 按需问来的（按工作流记，换了工作流作废）；问到没有是 `null`。 */
  const [asked, setAsked] = useState<{
    workflow: string | null
    outputs: Record<string, RunLatestOutput | null>
  }>({ workflow, outputs: {} })
  const pending = useRef(new Set<string>())
  const extra = asked.workflow === workflow ? asked.outputs : NONE

  const outputs = useMemo(() => {
    const merged: Record<string, RunLatestOutput> = {}
    for (const [key, found] of Object.entries(extra)) if (found !== null) merged[key] = found
    return { ...merged, ...polled }
  }, [extra, polled])
  const outputsRef = useRef(outputs)
  outputsRef.current = outputs
  const askedRef = useRef(extra)
  askedRef.current = extra

  const want = useCallback(
    (node: string, item: number): void => {
      const entry = resourceOf(docRef.current, node)?.data.items[item]
      if (workflow === null || (entry?.kind !== 'file' && entry?.kind !== 'folder')) return
      const key = displayKey(node, item)
      const ask = `${workflow}\n${key}`
      if (key in outputsRef.current || key in askedRef.current || pending.current.has(ask)) return
      pending.current.add(ask)
      const done = (found: RunLatestOutput | null): void => {
        pending.current.delete(ask)
        setAsked((was) => ({
          workflow,
          outputs: { ...(was.workflow === workflow ? was.outputs : {}), [key]: found },
        }))
      }
      rpc
        .call(
          'run/latest',
          withSession({ workflow, targets: [{ node, value: entry.value }] }, session),
        )
        .then(({ latest }) => done(latest[0] ?? null))
        .catch(() => done(null))
    },
    [rpc, workflow, session],
  )

  const open = useCallback((node: string, item: number, sub?: string): void => {
    const entry = resourceOf(docRef.current, node)?.data.items[item]
    if (entry === undefined) return
    if (entry.kind === 'text') {
      setTextView(entry)
      return
    }
    const found = outputsRef.current[displayKey(node, item)]
    if (found !== undefined && (entry.kind === 'file' || entry.kind === 'folder')) {
      setLatestOpen({ instance: found.instance, node, item: found.item, entry, initial: sub })
    }
  }, [])

  /** 这一项的「上次执行」问完了没有（问到没有也算）。 */
  const answered = useCallback(
    (node: string, item: number): boolean => {
      const key = displayKey(node, item)
      return key in outputs || key in extra
    },
    [outputs, extra],
  )
  const canvasDisplay = useMemo(
    () => ({ run: null, latest: { rpc, outputs, openRun, want, answered }, open }),
    [rpc, outputs, openRun, want, answered, open],
  )
  return { docRef, textView, setTextView, latestOpen, setLatestOpen, canvasDisplay }
}

const NONE: Record<string, RunLatestOutput | null> = {}

function resourceOf(doc: Workflow['state']['doc'], node: string): ResourceNode | undefined {
  return doc?.nodes.find(
    (candidate): candidate is ResourceNode => candidate.id === node && isResource(candidate),
  )
}
