/**
 * dsh-workflow-lite — 派生图的布局：只存用户摆的节点位置与视口，**不存图内容**。
 *
 * 派生图的节点、边、提示词都能从任务现场算回来，整图不落盘
 * （req:plugins/dsh-plugin-conventions#derived-not-persisted）；但「用户把卡片拖到哪、画布停在
 * 什么视角」算不回来，是用户数据，存在 `layouts/<图名>.json`。
 *
 * 读：坏文件 / 坏形状一律当没有布局（回派生图的默认位置），不让一张派生图打不开。
 * 写：与图文件同一条原子写协议（`atomic.writeFileAtomic`），名字按 `workflows/` 的规则
 * （`normalizeName` + `checkName`）归一与校验。
 *
 * @module @xiaoso/dsh-workflow-lite/host/store/layouts
 */

import { readPoint, readViewport } from '../../shared/model.ts'
import { checkName, normalizeName } from '../../shared/naming.ts'
import {
  NODE_TYPE,
  type Point,
  RESOURCE_TYPE,
  type ResourceView,
  type Viewport,
  type WorkflowDocument,
} from '../../shared/types.ts'
import { ensureDir, readFileText, writeFileAtomic } from './atomic.ts'
import { layoutFile, layoutsDir } from './paths.ts'
import { fail, mapWriteFailure, type Outcome, ok } from './repoResult.ts'

/** 一张派生图的布局：节点 id → 坐标，加画布视口。 */
export interface DerivedLayout {
  /** 节点位置 + 资源节点的画布展示设置（display：大小/样式/表格/图墙等）。 */
  nodes: Record<string, Point & { view?: ResourceView | null }>
  viewport: Viewport
  /** 保存时的图结构（步骤 id 顺序）；结构变了就不套旧位置（R5 布局错序）。 */
  structure?: readonly string[]
}

/** 从一张图里取布局（节点 id → 坐标 + 视口）；坐标按图文件的同一套规则归一。 */
export function layoutOf(document: WorkflowDocument): DerivedLayout {
  const nodes: Record<string, Point & { view?: ResourceView | null }> = {}
  for (const node of document.nodes) {
    const point = readPoint(node.position)
    if (point === null) continue
    if (node.type !== RESOURCE_TYPE) {
      nodes[node.id] = { ...point }
      continue
    }
    const view = (node.data as { view?: unknown } | undefined)?.view
    // `null` = 用户显式关掉了展示（与「没设置」区分）；对象 = 展示设置。
    nodes[node.id] =
      view !== undefined && typeof view === 'object' && view !== null
        ? { ...point, view: view as ResourceView }
        : { ...point, view: null }
  }
  return {
    nodes,
    viewport: readViewport(document.viewport) ?? { x: 0, y: 0, zoom: 1 },
    structure: document.nodes.filter((node) => node.type === NODE_TYPE).map((node) => node.id),
  }
}

/**
 * 把存下的布局盖回现场生成的图：节点 id 对得上的用存下的坐标，任务新增的节点保留默认位置；
 * 视口用存下的。返回新文档，不改调用方手里那份（派生实例的图仍在内存里）。
 */
export function applyLayout(document: WorkflowDocument, layout: DerivedLayout): WorkflowDocument {
  const steps = document.nodes.filter((node) => node.type === NODE_TYPE).map((node) => node.id)
  // 旧布局没有 structure（任务 E 的格式）：无法判断是否同一图结构，保守不套（用默认布局）。
  const sameStructure =
    layout.structure !== undefined &&
    layout.structure.length === steps.length &&
    layout.structure.every((id, index) => id === steps[index])
  return {
    ...document,
    nodes: document.nodes.map((node) => {
      const saved = layout.nodes[node.id]
      if (saved === undefined) return node
      const { view, ...point } = saved
      // 资源卡的展示设置（`view`）与图结构无关：只要节点 id 还在就应用——
      // 否则任务新增/减少步骤（structure 变化）会把用户调好的展示设置一起丢掉。
      const withView =
        node.type === RESOURCE_TYPE && view !== undefined
          ? view === null
            ? { ...node, data: { ...node.data, view: undefined } }
            : { ...node, data: { ...node.data, view } }
          : node
      // 位置只在图结构完全一致时应用：旧图的坐标套到新结构上会错位（R5）。
      return sameStructure ? { ...withView, position: { ...point } } : withView
    }),
    viewport: sameStructure ? { ...layout.viewport } : { ...document.viewport },
  }
}

/** 读布局；没有 / 坏 JSON / 坏形状 / 读不了都回 `null`（用默认位置，不让图打不开）。 */
export async function readLayout(dataDir: string, rawName: string): Promise<DerivedLayout | null> {
  const name = normalizeName(rawName)
  if (checkName(name) !== null) return null
  try {
    const text = await readFileText(layoutFile(dataDir, name))
    return text === null ? null : parseLayout(JSON.parse(text))
  } catch {
    return null
  }
}

/** 写布局（原子写）；目录按需创建。名字不合法回 `blocked`，写失败按仓储同一套 errno 翻译。 */
export async function saveLayout(
  dataDir: string,
  rawName: string,
  layout: DerivedLayout,
): Promise<Outcome<{ file: string }>> {
  const name = normalizeName(rawName)
  const issue = checkName(name)
  if (issue !== null) {
    return fail('blocked', `名字不合法：${issue.message}`, {
      name: rawName,
      code: issue.code,
      problems: [{ level: 'save', code: issue.code, message: issue.message }],
    })
  }
  const file = layoutFile(dataDir, name)
  try {
    await ensureDir(layoutsDir(dataDir))
    await writeFileAtomic(file, serializeLayout(layout))
  } catch (error) {
    return mapWriteFailure(error, file)
  }
  return ok({ file })
}

/** 布局文件的固定键序与缩进（与图文件同一套写法，便于人看、逐字节稳定）。 */
function serializeLayout(layout: DerivedLayout): string {
  const nodes: Record<string, Point & { view?: ResourceView | null }> = {}
  for (const [id, point] of Object.entries(layout.nodes)) {
    nodes[id] = {
      x: point.x,
      y: point.y,
      ...(point.view === undefined ? {} : { view: point.view }),
    }
  }
  const viewport = {
    x: layout.viewport.x,
    y: layout.viewport.y,
    zoom: layout.viewport.zoom,
  }
  return `${JSON.stringify({ nodes, viewport, ...(layout.structure === undefined ? {} : { structure: layout.structure }) }, null, 2)}\n`
}

/** 读回来的形状：顶层对象、合法视口；节点表里认不出的项直接略过。 */
function parseLayout(raw: unknown): DerivedLayout | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const viewport = readViewport(record.viewport)
  if (viewport === null) return null
  const nodes: Record<string, Point & { view?: ResourceView | null }> = {}
  const table = record.nodes
  if (typeof table === 'object' && table !== null && !Array.isArray(table)) {
    for (const [id, value] of Object.entries(table)) {
      const point = readPoint(value)
      if (point === null) continue
      const view = (value as { view?: unknown } | undefined)?.view
      nodes[id] =
        view === null
          ? { ...point, view: null }
          : view !== undefined && typeof view === 'object'
            ? { ...point, view: view as ResourceView }
            : point
    }
  }
  const structure = Array.isArray(record.structure)
    ? record.structure.filter((id): id is string => typeof id === 'string')
    : undefined
  return structure === undefined ? { nodes, viewport } : { nodes, viewport, structure }
}
