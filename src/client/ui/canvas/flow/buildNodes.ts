/**
 * dsh-workflow-lite — 画布上的节点对象：步骤卡、资源卡、输入卡、触发卡各自的数据，以及按"文档里的那个节点 + 指纹"缓存的复用。
 *
 * 没变的节点交回同一个对象，React Flow 就不会重建它的内部状态（尺寸、连接点位置）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/flow/buildNodes
 */

import { executorsApply } from '../../../../shared/executor.ts'
import { inputKind } from '../../../../shared/inputs.ts'
import { memoryTitle } from '../../../../shared/memoryLib.ts'
import { idKey, isInput, isResource, isTrigger } from '../../../../shared/model.ts'
import { memoryOf } from '../../../../shared/presets.ts'
import {
  isShared,
  type ResourceInfo,
  type ResourceRole,
  resourceTitle,
  roleOf,
} from '../../../../shared/resources.ts'
import { triggerName } from '../../../../shared/trigger.ts'
import type { Point, WorkflowDocument, WorkflowNode } from '../../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../../shared/wire/host.ts'
import { findMemory } from '../../../app/memories.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import type { SizeTable } from '../../../model/canvasGeometry.ts'
import { displayOf } from '../../../model/display.ts'
import type { Selection } from '../../../model/editor.ts'
import { executorTip } from '../../../model/executorTip.ts'
import { tabExt } from '../../../model/fileKind.ts'
import { isCompactResource, RES_SHOWN } from '../../../model/layout.ts'
import { samePlain } from '../../../model/samePlain.ts'
import { triggerGlance } from '../../../model/triggerGlance.ts'
import { presentTriggerSource, sourceFace } from '../../../model/triggerText.ts'
import { RUN_TEXT } from '../../faces/runFace.ts'
import { itemText } from '../../kit/resourceUi.ts'
import { lookOf } from '../../kit/StepMark.tsx'
import { resourceTint } from '../../resources/ResourcePresets.tsx'
import type { CanvasProps, RunDecor } from '../Canvas.tsx'
import type {
  CardDisplay,
  CardItem,
  FlowNode,
  ResourceCardData,
  RunMark,
  StepData,
  StepRun,
  Tone,
} from '../types.ts'
import type { CanvasRoutes } from './buildRoutes.ts'
import type { CanvasTexts } from './buildTexts.ts'

const MARK_TEXT: Record<RunMark, LocaleKey> = { last: 'run.lastRun', next: 'run.nextUp' }

const ROLE_TEXT: Record<ResourceRole, LocaleKey> = {
  producer: 'role.producer',
  updater: 'role.updater',
  reader: 'role.reader',
}

const NO_HANDLES: readonly string[] = []

/** 提示词压成一行摘要（卡片上最多露两行）。 */
function excerptOf(prompt: string | undefined): string {
  if (prompt === undefined) return ''
  return prompt.replace(/\s+/gu, ' ').trim().slice(0, 160)
}

export interface CacheEntry {
  node: WorkflowNode
  /** 除了文档里的节点，这张卡还取决于什么（选中、语气、文字……）：和上一次逐项比（{@link samePlain}）。 */
  signature: unknown
  flow: FlowNode
}

export interface NodeCache {
  map: Map<string, CacheEntry>
  /** 上一次交出去的整份数组：一张卡都没变时原样交回，React Flow 不用把所有节点再过一遍。 */
  list?: FlowNode[]
}

/** 比指纹时不看的键：每张资源卡共用的回调。 */
const NODE_SKIP: ReadonlySet<string> = new Set(['onFocusFile', 'onView'])

export interface NodesInput {
  doc: WorkflowDocument
  /** 大图裁剪后只为这些 idKey 构造节点；`null` / 缺省 = 全图。 */
  mounted?: ReadonlySet<string> | null
  selection: Selection
  tones: Map<string, { tone: Tone; note: string }>
  dragging: Record<string, Point>
  texts: CanvasTexts
  onAdd: StepData['onAdd']
  onFocusFile: ResourceCardData['onFocusFile']
  onView: ResourceCardData['onView']
  /** 悬停（或拖卡片时定住）的那个资源的读写信息。 */
  focused: ResourceInfo | undefined
  focusFile: string | null
  routes: CanvasRoutes
  t: T
  run: RunDecor | undefined
  onRunStatus: StepData['onRunStatus']
  memorySteps: ReadonlySet<string>
  memoryToggle: boolean
  onMemory: NonNullable<StepData['onMemory']>
  /** `props.memories`。 */
  memories: CanvasProps['memories']
  /** `props.workflow`。 */
  workflow: CanvasProps['workflow']
  workflows?: CanvasProps['workflows']
  /** 预设、模型清单（执行者标志的提示里写名字）；没读到是 `null`。 */
  agents: HostAgentsResponse | null
  files: Map<string, ResourceInfo>
  /** 节点对象缓存（传 ref 本身：读写的是调用那一刻的 `.current`）。 */
  cache: React.MutableRefObject<NodeCache>
  /** 量出来的卡片尺寸（见 `useCardSizes`）：带回给 React Flow，重建节点对象时就不用重新量。 */
  sizes: SizeTable
}

export function buildNodes({
  doc,
  mounted,
  selection,
  tones,
  dragging,
  texts,
  onAdd,
  onFocusFile,
  onView,
  focused,
  focusFile,
  routes,
  t,
  run,
  onRunStatus,
  memorySteps,
  memoryToggle,
  onMemory,
  memories,
  workflow,
  workflows,
  agents,
  files,
  cache,
  sizes,
}: NodesInput): FlowNode[] {
  const previous = cache.current.map
  const next = new Map<string, CacheEntry>()
  // 执行方式不派执行者时，步骤上的执行设置留着但不生效：圆标换灰。
  const executorIdle = !executorsApply(doc.settings?.mode)
  const selectedId = selection?.kind === 'node' ? idKey(selection.id) : null
  const list: FlowNode[] = []
  for (const node of doc.nodes) {
    const key = idKey(node.id)
    if (mounted != null && !mounted.has(key)) continue
    const reported = tones.get(key)
    const selected = key === selectedId
    const moving = dragging[node.id]
    let signature: unknown
    let build: () => FlowNode
    const used = routes.used.get(key) ?? NO_HANDLES
    if (isInput(node)) {
      const tone: Tone = reported?.tone ?? 'ok'
      const note = reported?.note ?? ''
      const dim = focusFile !== null
      const kind = inputKind(node.data)
      const question = node.data.question.trim()
      const options = (node.data.options ?? []).filter((option) => option.trim() !== '')
      const meta = [
        texts.inputKinds[kind],
        ...(kind === 'choice' || kind === 'multi'
          ? [texts.optionsCount.replace('{n}', String(options.length))]
          : []),
        ...(node.data.required === true ? [texts.required] : []),
        ...(node.data.other === true && (kind === 'choice' || kind === 'multi')
          ? [texts.otherTag]
          : []),
      ].join(' · ')
      signature = `${selected}|${tone}|${note}|${dim}|${texts.askText}|${meta}|${used.join(',')}`
      build = () => ({
        id: node.id,
        type: 'wfInput',
        position: moving ?? node.position,
        selected,
        data: {
          question,
          meta,
          kind,
          tone,
          note,
          emptyText: texts.emptyQuestion,
          connectText: texts.askText,
          dim,
          used,
        },
      })
    } else if (isTrigger(node)) {
      const tone: Tone = reported?.tone ?? 'ok'
      const note = reported?.note ?? ''
      const dim = focusFile !== null
      const title = triggerName(node)
      const glance = triggerGlance(t, presentTriggerSource(node.data.source, workflows))
      const kind = node.data.source.kind
      const face = sourceFace(node.data.source)
      signature = `${selected}|${tone}|${note}|${dim}|${title}|${JSON.stringify(glance)}|${face}`
      build = () => ({
        id: node.id,
        type: 'wfTrigger',
        position: moving ?? node.position,
        selected,
        data: {
          title,
          glance,
          kind,
          face,
          tone,
          note,
          dim,
          t,
        },
      })
    } else if (isResource(node)) {
      const isFocus = focusFile !== null && idKey(focusFile) === idKey(node.id)
      const tone: Tone = reported?.tone ?? 'ok'
      const note = reported?.note ?? ''
      const dim = focusFile !== null && !isFocus
      const made = run?.files[node.id]
      const info = files.get(node.id)
      const shared = info !== undefined && isShared(info)
      const memory = memoryOf(node.data)
      const compact = memory !== undefined || isCompactResource(node.data)
      const all = node.data.items
      const first = all[0]
      const items: CardItem[] = all.slice(0, compact ? 1 : RES_SHOWN).map((item, index) => ({
        kind: item.kind,
        text: itemText(item) || '—',
        made: made === undefined ? null : (made[index] ?? null),
      }))
      const firstNote = first?.note?.replace(/\s+/gu, ' ').trim() ?? ''
      const label = node.data.label?.trim() ?? ''
      const entry = memory === undefined ? undefined : findMemory(memories ?? null, memory.memory)
      const others =
        entry?.usedBy.filter((name) => workflow == null || idKey(name) !== idKey(workflow)) ?? []
      const title =
        memory !== undefined
          ? entry !== undefined
            ? memoryTitle(entry)
            : label !== ''
              ? label
              : memory.memory || texts.memTypes[memory.type]
          : compact && first === undefined
            ? texts.resEmpty
            : compact && first !== undefined
              ? itemText(first) || texts.kinds[first.kind]
              : resourceTitle(node)
      const sub =
        memory !== undefined
          ? `${texts.memTypes[memory.type]} · ${memory.memory || '—'}`
          : first === undefined
            ? texts.resEmptySub
            : firstNote !== ''
              ? firstNote
              : first.kind === 'file' || first.kind === 'folder' || first.kind === 'url'
                ? first.value.trim()
                : texts.kinds[first.kind]
      const ext = first?.kind === 'file' ? tabExt(itemText(first)) : ''
      const description = (node.data.description ?? '').replace(/\s+/gu, ' ').trim()
      const shownView = memory === undefined ? displayOf(node.data) : null
      const shownItem = shownView === null ? undefined : all[shownView.item]
      const display: CardDisplay | null =
        shownView === null || shownItem === undefined || node.data.view === undefined
          ? null
          : {
              info: shownView,
              item: shownItem,
              view: node.data.view,
              writing:
                info?.writers.some((writer) => run?.nodes[writer.id]?.status === 'running') ===
                true,
              made: made === undefined ? null : (made[shownView.item] ?? null),
              ext: shownItem.kind === 'file' ? tabExt(shownItem.value) : '',
              openText: texts.displayOpen,
              interactText: texts.displayInteract,
              leaveText: texts.displayLeave,
              liveText: texts.displayLive,
              resizeText: texts.displayResize,
              zoomText: texts.displayZoomTag,
            }
      const data: ResourceCardData = {
        compact,
        title,
        sub,
        description,
        items,
        more: Math.max(0, all.length - RES_SHOWN),
        moreText: texts.resMore.replace('{n}', String(Math.max(0, all.length - RES_SHOWN))),
        countText: texts.resCount.replace('{n}', String(all.length)),
        emptyText: texts.resEmpty,
        tab: { kind: first?.kind ?? 'many', ext },
        memory: memory === undefined ? null : memory.type === 'workflow' ? 'global' : 'step',
        memoryShared:
          others.length === 0 ? null : texts.memShared.replace('{n}', String(others.length)),
        tint: resourceTint(node.data),
        shared,
        sharedText: texts.resShared,
        tone,
        note,
        focused: isFocus,
        dim,
        readText: texts.readText,
        onFocusFile,
        generatedText: texts.generated,
        display,
        onView,
        used,
      }
      signature = [selected, data]
      build = () => ({
        id: node.id,
        type: 'wfResource',
        position: moving ?? node.position,
        selected,
        data,
      })
    } else {
      const prompt = node.data.prompt
      const empty = prompt === undefined || prompt.trim() === ''
      const tone: Tone = empty ? 'error' : (reported?.tone ?? 'ok')
      const note = empty ? texts.noPromptText : (reported?.note ?? '')
      const role = focused === undefined ? null : roleOf(focused, node.id)
      const dim = focusFile !== null && role === null
      const state = run?.nodes[node.id]
      const stepRun: StepRun | null =
        state === undefined
          ? null
          : {
              ...state,
              label: t(RUN_TEXT[state.status]),
              roundText: t('run.round').replace('{n}', String(state.round)),
              markText: state.mark === undefined ? '' : t(MARK_TEXT[state.mark]),
            }
      const memoryOn = memorySteps.has(idKey(node.id))
      const memoryText = memoryOn ? texts.memOff : texts.memOn
      const pause = node.data.pauseAfter === true ? texts.pauseText : null
      const executor = executorTip(t, agents, node.data, executorIdle)
      signature = `${selected}|${tone}|${note}|${texts.addText}|${texts.fileText}|${role}|${dim}|${used.join(',')}|${memoryOn}|${memoryText}|${memoryToggle}|${pause}|${executor}|${executorIdle}|${stepRun === null ? '' : `${stepRun.status}/${stepRun.round}/${stepRun.edited}/${stepRun.label}/${stepRun.mark}`}|${JSON.stringify({ ports: node.data.ports ?? null, bindings: node.data.bindings ?? null })}`
      build = () => ({
        id: node.id,
        type: 'wfNode',
        position: moving ?? node.position,
        selected,
        data: {
          used,
          title:
            node.data.label === undefined || node.data.label === '' ? node.id : node.data.label,
          look: lookOf(node.id, node.data),
          // 写了描述就用描述（那是给人看的一句话），没写才摘提示词。
          excerpt:
            node.data.description !== undefined && node.data.description.trim() !== ''
              ? node.data.description
              : excerptOf(prompt),
          tone,
          note,
          noPromptText: texts.noPromptText,
          addText: texts.addText,
          fileText: texts.fileText,
          role,
          roleText: role === null ? '' : t(ROLE_TEXT[role]),
          dim,
          onAdd,
          memory: memoryOn,
          memoryText,
          onMemory: memoryToggle ? onMemory : null,
          pause,
          executor,
          executorIdle,
          run: stepRun,
          onRunStatus,
          ports: node.data.ports,
          bindings: node.data.bindings,
        },
      })
    }
    const cached = previous.get(node.id)
    if (
      moving === undefined &&
      cached !== undefined &&
      cached.node === node &&
      samePlain(cached.signature, signature, NODE_SKIP)
    ) {
      next.set(node.id, cached)
      list.push(cached.flow)
      continue
    }
    const size = sizes.get(node.id)
    const built = build()
    if (size !== undefined) built.measured = size
    // 拖动中的对象每帧都不同，不进缓存；松手后按文档里的新坐标重建一次再缓存。
    if (moving === undefined) next.set(node.id, { node, signature, flow: built })
    list.push(built)
  }
  cache.current.map = next
  const last = cache.current.list
  if (last?.length === list.length && list.every((node, i) => node === last[i])) return last
  cache.current.list = list
  return list
}
