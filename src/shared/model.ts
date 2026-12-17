/**
 * dsh-workflow-lite — 图 JSON 的读入规范化与 canonical 写出。
 *
 * 两条硬规则都在这里兑现：
 * 1. **白名单写出**：只写契约里的键，React Flow 的运行时字段（`measured` /
 *    `selected` / `dragging` / `width` / `height` / `computedPosition` …）与一切
 *    未知字段**一律丢弃**并报警告——它们每次渲染都在变，持久化就是永不停止的假 diff。
 * 2. **canonical writer**：2 空格缩进 / LF / 末尾恰好一个换行 / 固定键序 / 坐标归一化 /
 *    数组顺序永不重排。往返测试与"同图两次编译逐字节相同"的期望值都来自它。
 *
 * 纯函数，不碰磁盘、不 import DSH 包。
 * @module @xiaoso/dsh-workflow-lite/shared/model
 */

import { isStepColor, isStepIcon } from './appearance.ts'
import { COORD_DECIMALS } from './limits.ts'
import { isWorkflowId } from './naming.ts'
import { normalizeRoot, WORKSPACE_ROOT } from './outputPaths.ts'
import { memoryPath, upgradeWorkflowPath } from './pathVars.ts'
import {
  readExecutorChoice,
  readSessionChoice,
  sameModelChoice,
  sameSessionChoice,
} from './sessionChoice.ts'
import { canonicalTrigger, cloneTriggerData, readTriggerData } from './trigger.ts'
import {
  type EdgeData,
  EXECUTION_MODES,
  FOLDER_MATCH_MAX,
  FOLDER_ORDERS,
  FOLDER_SHOWS,
  GALLERY_GRID_MAX,
  GALLERY_LAYOUTS,
  type GalleryView,
  type Handoff,
  INPUT_KINDS,
  INPUT_TYPE,
  type InputAnswer,
  type InputData,
  type InputNode,
  type LineFilter,
  type LineView,
  MEMORY_TYPES,
  NODE_TYPE,
  type NodeData,
  type NodePorts,
  type OutputSpec,
  type PortBindings,
  type PortSpec,
  RESOURCE_KINDS,
  RESOURCE_TYPE,
  REUSE_POLICIES,
  type ResourceData,
  type ResourceItem,
  type ResourceNode,
  type ResourcePreset,
  type ResourceView,
  type StepNode,
  type TableView,
  TRIGGER_TYPE,
  type TriggerNode,
  type ValidationProblem,
  VIEW_FITS,
  VIEW_FROMS,
  VIEW_LIMITS,
  VIEW_LOOKS,
  type Viewport,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowSettings,
} from './types.ts'

/** node 的 data 键序。 */
export const DATA_KEYS = [
  'label',
  'description',
  'icon',
  'color',
  'prompt',
  'pauseAfter',
  'preset',
  'model',
  'output',
  'ports',
  'bindings',
] as const
/** 输入节点的 data 键序。 */
const INPUT_KEYS = [
  'question',
  'kind',
  'options',
  'default',
  'placeholder',
  'hint',
  'required',
  'other',
] as const
/** 资源节点的 data 键序与一项的键序。 */
const RESOURCE_KEYS = ['label', 'description', 'color', 'items', 'preset', 'view'] as const
const ITEM_KEYS = ['kind', 'value', 'note'] as const
/** 展示设置的键序。 */
const VIEW_KEYS = [
  'item',
  'width',
  'height',
  'zoom',
  'fit',
  'adapt',
  'look',
  'hideTitle',
  'lines',
  'table',
  'gallery',
] as const
/** edge 的 data 键序。 */
const EDGE_DATA_KEYS = ['when', 'label', 'handoff', 'update'] as const

/** 坐标归一化：`round(v * 100) / 100`（2 位小数）。 */
export function normalizeCoord(value: number): number {
  const factor = 10 ** COORD_DECIMALS
  return Math.round(value * factor) / factor
}

/**
 * 大小写不敏感的 id 键——图内唯一性按它判定（`Scan` 与 `scan` 是同一个身份，
 * 因为它们会撞同一个载荷文件名）。
 */
export function idKey(id: string): string {
  return id.toLowerCase()
}

/** 边 id 的构造式：`<source>-><target>`，带 `when` 时追加 `#<when>`。构造上天然唯一。 */
export function makeEdgeId(source: string, target: string, when?: string): string {
  const base = `${source}->${target}`
  return when === undefined || when === '' ? base : `${base}#${when}`
}

/** 一个节点在计划里的规范标识：`label（id）`，`label` 缺省时只写 `id`。 */
export function displayName(id: string, label?: string): string {
  return label === undefined || label === '' ? id : `${label}（${id}）`
}

// ─────────────────────────────────────────────────────────────
// 读入
// ─────────────────────────────────────────────────────────────

export interface ParseOutcome {
  /** 结构可用时是规范化后的文档；保存级破损时是 `null`。 */
  document: WorkflowDocument | null
  problems: ValidationProblem[]
}

function problem(
  level: ValidationProblem['level'],
  code: ValidationProblem['code'],
  message: string,
  extra?: Pick<ValidationProblem, 'node' | 'edge'>,
): ValidationProblem {
  return { level, code, message, ...extra }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 有限数值——`NaN` / `Infinity` / 字符串都不算。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readPoint(raw: unknown): { x: number; y: number } | null {
  if (!isPlainObject(raw)) return null
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) return null
  return { x: normalizeCoord(raw.x), y: normalizeCoord(raw.y) }
}

function readViewport(raw: unknown): Viewport | null {
  if (!isPlainObject(raw)) return null
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y) || !isFiniteNumber(raw.zoom)) return null
  if (raw.zoom <= 0) return null
  return {
    x: normalizeCoord(raw.x),
    y: normalizeCoord(raw.y),
    zoom: normalizeCoord(raw.zoom),
  }
}

/**
 * 从原始对象里挑出 `data` 的已知键（图里的节点与节点模板共用这一份）。
 * 产出数组里认不出的元素（不是对象、没有字符串 `path`）直接略过。
 */
export function readNodeData(raw: unknown): NodeData {
  if (!isPlainObject(raw)) return {}
  const data: NodeData = {}
  if (typeof raw.label === 'string') data.label = raw.label
  if (typeof raw.description === 'string') data.description = raw.description
  // 图标与颜色只认图标库与色板里的名字；不认识的当没写（回落按 id 猜）。
  if (isStepIcon(raw.icon)) data.icon = raw.icon
  if (isStepColor(raw.color)) data.color = raw.color
  if (typeof raw.prompt === 'string') data.prompt = raw.prompt
  // 微停只在开着时写盘：读进来只认 `true`，别的都当不停。
  if (raw.pauseAfter === true) data.pauseAfter = true
  // 执行设置：认不出的预设、模型当没写（= 跟随主 agent）。
  const executor = readExecutorChoice(raw)
  if (executor.preset !== undefined) data.preset = executor.preset
  if (executor.model !== undefined) data.model = executor.model
  if (typeof raw.output === 'string') data.output = raw.output
  else if (raw.output === false) data.output = false
  else if (Array.isArray(raw.output)) {
    const specs: OutputSpec[] = []
    for (const item of raw.output) {
      if (!isPlainObject(item) || typeof item.path !== 'string') continue
      specs.push(
        typeof item.rule === 'string' ? { path: item.path, rule: item.rule } : { path: item.path },
      )
    }
    const output = canonicalOutput(specs)
    if (output !== undefined) data.output = output
  }
  if (isPlainObject(raw.ports)) {
    const ports = readPorts(raw.ports)
    if (ports !== undefined) data.ports = ports
  }
  if (isPlainObject(raw.bindings)) {
    const bindings = readBindings(raw.bindings)
    if (bindings !== undefined) data.bindings = bindings
  }
  return data
}

/** 按码位序比较两个字符串（保证稳定排序）。 */
function compareByCodepoint(a: string, b: string): number {
  const left = [...a]
  const right = [...b]
  const shared = Math.min(left.length, right.length)
  for (let i = 0; i < shared; i += 1) {
    const ca = left[i]?.codePointAt(0)
    const cb = right[i]?.codePointAt(0)
    if (ca === undefined || cb === undefined) break
    if (ca !== cb) return ca - cb
  }
  return left.length - right.length
}

/**
 * 从原始对象里挑出端口声明已知键。
 * 缺失时不注入空对象，避免污染旧图。
 */
export function readPorts(raw: unknown): NodePorts | undefined {
  if (!isPlainObject(raw)) return undefined
  const ports: NodePorts = {}
  let hasAny = false
  if (Array.isArray(raw.inputs)) {
    hasAny = true
    ports.inputs = raw.inputs.map((item) => {
      if (!isPlainObject(item)) return { name: '', type: '' }
      const spec: PortSpec = {
        name: typeof item.name === 'string' ? item.name : '',
        type: typeof item.type === 'string' ? item.type : '',
      }
      if (typeof item.required === 'boolean') spec.required = item.required
      if (typeof item.multiple === 'boolean') spec.multiple = item.multiple
      if (typeof item.description === 'string') spec.description = item.description
      return spec
    })
  }
  if (Array.isArray(raw.outputs)) {
    hasAny = true
    ports.outputs = raw.outputs.map((item) => {
      if (!isPlainObject(item)) return { name: '', type: '' }
      const spec: PortSpec = {
        name: typeof item.name === 'string' ? item.name : '',
        type: typeof item.type === 'string' ? item.type : '',
      }
      if (typeof item.required === 'boolean') spec.required = item.required
      if (typeof item.multiple === 'boolean') spec.multiple = item.multiple
      if (typeof item.description === 'string') spec.description = item.description
      return spec
    })
  }
  return hasAny ? ports : undefined
}

/**
 * 端口规格的规范写法：固定键序，丢弃空字段（空白描述、false 标志）。
 */
export function canonicalPortSpec(spec: PortSpec): PortSpec {
  const out: Record<string, unknown> = {
    name: spec.name,
    type: spec.type,
  }
  if (spec.required === true) out.required = true
  if (spec.multiple === true) out.multiple = true
  if (typeof spec.description === 'string' && spec.description.trim() !== '') {
    out.description = spec.description.trim()
  }
  return out as unknown as PortSpec
}

/**
 * 端口声明的规范写法：按 name 稳定排序（码位序），丢弃空数组与空字段。
 * 全空时返回 undefined。
 */
export function canonicalPorts(ports: NodePorts | undefined): NodePorts | undefined {
  if (ports === undefined) return undefined
  const out: NodePorts = {}
  if (Array.isArray(ports.inputs) && ports.inputs.length > 0) {
    const specs = ports.inputs
      .map(canonicalPortSpec)
      .sort((a, b) => compareByCodepoint(a.name, b.name))
    if (specs.length > 0) out.inputs = specs
  }
  if (Array.isArray(ports.outputs) && ports.outputs.length > 0) {
    const specs = ports.outputs
      .map(canonicalPortSpec)
      .sort((a, b) => compareByCodepoint(a.name, b.name))
    if (specs.length > 0) out.outputs = specs
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** 从原始对象里挑出具名端口绑定已知键（[inputPortName]: { node, port }）。 */
export function readBindings(raw: unknown): PortBindings | undefined {
  if (!isPlainObject(raw)) return undefined
  const bindings: PortBindings = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key.trim() === '') continue
    if (isPlainObject(value) && typeof value.node === 'string' && typeof value.port === 'string') {
      bindings[key.trim()] = {
        node: value.node.trim(),
        port: value.port.trim(),
      }
    }
  }
  return bindings
}

/** 具名端口绑定的规范写法：按 inputPortName 稳定排序（码位序），全空返回 undefined。 */
export function canonicalBindings(bindings: PortBindings | undefined): PortBindings | undefined {
  if (bindings === undefined) return undefined
  const keys = Object.keys(bindings).sort(compareByCodepoint)
  if (keys.length === 0) return undefined
  const out: PortBindings = {}
  for (const k of keys) {
    const b = bindings[k]
    if (b && typeof b.node === 'string' && typeof b.port === 'string') {
      out[k] = { node: b.node, port: b.port }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** 规范化节点数据并提供缺省 bindings（{}）。 */
export function normalizeNodeData(raw: unknown): NodeData {
  const data = readNodeData(raw)
  return {
    ...data,
    bindings: data.bindings ?? {},
  }
}

/**
 * 产出的规范写法：空数组 = 未声明；只有一个产出且没有规则 = 写成字符串（老写法，文件保持不变）；
 * 规则是空白的当没写。其余原样（数组顺序永不重排）。
 */
export function canonicalOutput(output: NodeData['output']): NodeData['output'] {
  if (!Array.isArray(output)) return output
  const specs = output.map((spec) =>
    spec.rule === undefined || spec.rule.trim() === '' ? { path: spec.path } : { ...spec },
  )
  if (specs.length === 0) return undefined
  const [only] = specs
  if (specs.length === 1 && only !== undefined && only.rule === undefined) return only.path
  return specs
}

/** 把任意写法的产出摊成一张清单（`false` 与未声明都是空清单）。 */
export function outputSpecs(output: NodeData['output']): OutputSpec[] {
  if (typeof output === 'string') return output === '' ? [] : [{ path: output }]
  if (Array.isArray(output)) return output.map((spec) => ({ ...spec }))
  return []
}

/** 两份 `data` 内容是否相同（产出与端口按规范写法比，数组逐项比）。 */
export function sameNodeData(a: NodeData, b: NodeData): boolean {
  return (
    a.label === b.label &&
    a.description === b.description &&
    a.icon === b.icon &&
    a.color === b.color &&
    a.prompt === b.prompt &&
    Boolean(a.pauseAfter) === Boolean(b.pauseAfter) &&
    a.preset === b.preset &&
    sameModelChoice(a.model, b.model) &&
    JSON.stringify(canonicalOutput(a.output) ?? null) ===
      JSON.stringify(canonicalOutput(b.output) ?? null) &&
    JSON.stringify(canonicalPorts(a.ports) ?? null) ===
      JSON.stringify(canonicalPorts(b.ports) ?? null) &&
    JSON.stringify(canonicalBindings(a.bindings) ?? null) ===
      JSON.stringify(canonicalBindings(b.bindings) ?? null)
  )
}

/** 深拷一份输入节点的 `data`（选项与多选默认值不和原件共用）。 */
export function cloneInputData(data: InputData): InputData {
  const copy: InputData = { ...data }
  if (data.options !== undefined) copy.options = [...data.options]
  if (Array.isArray(data.default)) copy.default = [...data.default]
  return copy
}

/** 深拷一份 `data`（产出数组与端口声明不和原件共用）。 */
export function cloneNodeData(data: NodeData): NodeData {
  const copy: NodeData = { ...data }
  if (Array.isArray(data.output)) copy.output = data.output.map((spec) => ({ ...spec }))
  if (data.ports !== undefined) {
    copy.ports = {
      ...(data.ports.inputs ? { inputs: data.ports.inputs.map((spec) => ({ ...spec })) } : {}),
      ...(data.ports.outputs ? { outputs: data.ports.outputs.map((spec) => ({ ...spec })) } : {}),
    }
  }
  if (data.bindings !== undefined) {
    copy.bindings = {}
    for (const [k, v] of Object.entries(data.bindings)) {
      copy.bindings[k] = { ...v }
    }
  }
  return copy
}

/**
 * 从原始对象里挑出工作流设置的已知键。根目录存规范化后的写法；认不出的执行方式、复用方式当缺省（`auto`）。
 * 全是缺省值时返回 `undefined`（文件里不写这个键）。
 */
export function readSettings(raw: unknown): WorkflowSettings | undefined {
  if (!isPlainObject(raw)) return undefined
  const settings: WorkflowSettings = {}
  // 空串 = 没配（用默认根目录）；`.` = 明确写在工作区根，原样留着。
  if (typeof raw.outputRoot === 'string' && raw.outputRoot.trim() !== '') {
    settings.outputRoot = normalizeRoot(raw.outputRoot) ?? WORKSPACE_ROOT
  }
  const mode = EXECUTION_MODES.find((candidate) => candidate === raw.mode)
  if (mode !== undefined && mode !== 'auto') settings.mode = mode
  const reuse = REUSE_POLICIES.find((candidate) => candidate === raw.reuse)
  if (reuse !== undefined && reuse !== 'auto') settings.reuse = reuse
  if (raw.setGoal === false) settings.setGoal = false
  if (raw.runState === true) settings.runState = true
  Object.assign(settings, readSessionChoice(raw))
  return Object.keys(settings).length > 0 ? settings : undefined
}

/** 冲突清单里代表「工作流设置」的那一项（设置没有 id，用这个固定键）。 */
export const SETTINGS_CONFLICT_ID = 'settings'

/** 两份设置是否相同（缺省与缺省相等）。 */
export function sameSettings(
  a: WorkflowSettings | undefined,
  b: WorkflowSettings | undefined,
): boolean {
  return (
    a?.outputRoot === b?.outputRoot &&
    (a?.mode ?? 'auto') === (b?.mode ?? 'auto') &&
    (a?.reuse ?? 'auto') === (b?.reuse ?? 'auto') &&
    a?.setGoal === b?.setGoal &&
    a?.runState === b?.runState &&
    sameSessionChoice(a, b)
  )
}

/** 交接：`false` 原样；对象只认字符串 `note`（空白说明 = 缺省）；其余值当没写（= 交执行结果）。 */
export function readHandoff(raw: unknown): Handoff | false | undefined {
  if (raw === false) return false
  if (!isPlainObject(raw) || typeof raw.note !== 'string') return undefined
  return canonicalHandoff({ note: raw.note })
}

/** 交接的规范写法：空白说明 = 缺省（交执行结果、不附说明）。 */
export function canonicalHandoff(
  handoff: Handoff | false | undefined,
): Handoff | false | undefined {
  if (handoff === undefined || handoff === false) return handoff
  return handoff.note.trim() === '' ? undefined : { note: handoff.note }
}

/** 两份交接是否相同（按规范写法比；缺省与缺省相等）。 */
export function sameHandoff(
  a: Handoff | false | undefined,
  b: Handoff | false | undefined,
): boolean {
  return JSON.stringify(canonicalHandoff(a) ?? null) === JSON.stringify(canonicalHandoff(b) ?? null)
}

/** 两条边的 `data` 内容是否相同（条件、标签、交接、写入方式）。 */
export function sameEdgeData(a: EdgeData | undefined, b: EdgeData | undefined): boolean {
  return (
    a?.when === b?.when &&
    a?.label === b?.label &&
    a?.update === b?.update &&
    sameHandoff(a?.handoff, b?.handoff)
  )
}

/** 边的"内容"＝端点 + `data`（条件、标签、交接）；边没有独立的视图态。 */
export function sameEdgeContent(a: WorkflowEdge, b: WorkflowEdge): boolean {
  return a.source === b.source && a.target === b.target && sameEdgeData(a.data, b.data)
}

/** 深拷一份边的 `data`。 */
function cloneEdgeData(data: EdgeData): EdgeData {
  const copy: EdgeData = { ...data }
  if (data.handoff !== undefined && data.handoff !== false) copy.handoff = { ...data.handoff }
  return copy
}

/** 从原始对象里挑出边 `data` 的已知键。 */
function readEdgeData(raw: unknown): EdgeData | undefined {
  if (!isPlainObject(raw)) return undefined
  const data: EdgeData = {}
  if (typeof raw.when === 'string') data.when = raw.when
  if (typeof raw.label === 'string') data.label = raw.label
  const handoff = readHandoff(raw.handoff)
  if (handoff !== undefined) data.handoff = handoff
  if (raw.update === true) data.update = true
  return Object.keys(data).length > 0 ? data : undefined
}

// ─────────────────────────────────────────────────────────────
// 资源节点与输入节点
// ─────────────────────────────────────────────────────────────

export function isStep(node: WorkflowNode): node is StepNode {
  return node.type !== RESOURCE_TYPE && node.type !== INPUT_TYPE && node.type !== TRIGGER_TYPE
}

export function isTrigger(node: WorkflowNode): node is TriggerNode {
  return node.type === TRIGGER_TYPE
}

export function isInput(node: WorkflowNode): node is InputNode {
  return node.type === INPUT_TYPE
}

export function isResource(node: WorkflowNode): node is ResourceNode {
  return node.type === RESOURCE_TYPE
}

/**
 * 资源节点 `data` 的已知键：名字与描述空白就当没写；内容里认不出的项（不是对象、种类不认识、
 * 没有字符串 `value`）直接略过；自定义不带 `note`。
 */
export function readResourceData(raw: unknown): ResourceData {
  if (!isPlainObject(raw)) return { items: [] }
  const data: ResourceData = { items: [] }
  if (typeof raw.label === 'string' && raw.label !== '') data.label = raw.label
  const description = filled(raw.description)
  if (description !== undefined) data.description = description
  // 颜色只认色板里的名字；不认识的当没写（回落按类型的颜色）。
  if (isStepColor(raw.color)) data.color = raw.color
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      if (!isPlainObject(entry) || typeof entry.value !== 'string') continue
      const kind = RESOURCE_KINDS.find((candidate) => candidate === entry.kind)
      if (kind === undefined) continue
      // 文件、文件夹路径里旧的 `{assets}/…` 读进来就换成 `{workflow}/…`，存盘时写新的。
      const value =
        kind === 'file' || kind === 'folder' ? upgradeWorkflowPath(entry.value) : entry.value
      const item: ResourceItem = { kind, value }
      const note = kind === 'text' ? undefined : filled(entry.note)
      if (note !== undefined) item.note = note
      data.items.push(item)
    }
  }
  const view = readView(raw.view)
  if (view !== undefined) data.view = view
  const preset = readPreset(raw.preset)
  if (preset !== undefined) {
    data.preset = preset
    // 记忆卡那一项由引用定：固定是 `{memory}/<id>`，只留这一处的说明。
    if (preset.memory !== '') {
      const note = data.items[0]?.note
      data.items = [
        {
          kind: 'folder',
          value: memoryPath(preset.memory),
          ...(note === undefined ? {} : { note }),
        },
      ]
    }
  }
  return data
}

/** 一个数夹进范围、取整；不是有限数就是 `undefined`。 */
function clampInt(value: unknown, [lo, hi]: readonly [number, number]): number | undefined {
  if (!isFiniteNumber(value)) return undefined
  return Math.min(hi, Math.max(lo, Math.round(value)))
}

/**
 * 展示设置：宽高缺一个就当没开展示；越界的数夹回范围；`item` 只认非负整数（指向的项能不能展示由画布判断，
 * 认不出时回落到第一个能展示的）；`fit` 的缺省值 `contain` 不写盘。
 */
export function readView(raw: unknown): ResourceView | undefined {
  if (!isPlainObject(raw)) return undefined
  const width = clampInt(raw.width, VIEW_LIMITS.width)
  const height = clampInt(raw.height, VIEW_LIMITS.height)
  if (width === undefined || height === undefined) return undefined
  const view: ResourceView = { width, height }
  if (isFiniteNumber(raw.item) && Number.isInteger(raw.item) && raw.item >= 0) view.item = raw.item
  const zoom = clampInt(raw.zoom, VIEW_LIMITS.zoom)
  if (zoom !== undefined) view.zoom = zoom
  const fit = VIEW_FITS.find((candidate) => candidate === raw.fit)
  if (fit !== undefined) view.fit = fit
  if (raw.adapt === false) view.adapt = false
  const look = VIEW_LOOKS.find((candidate) => candidate === raw.look)
  if (look !== undefined) view.look = look
  if (raw.hideTitle === true) view.hideTitle = true
  const lines = readLineView(raw.lines)
  if (lines !== undefined) view.lines = lines
  const table = readTableView(raw.table)
  if (table !== undefined) view.table = table
  const gallery = readGalleryView(raw.gallery)
  if (gallery !== undefined) view.gallery = gallery
  return view
}

/** 筛选词最长多少字（再长多半是贴错了）。 */
export const LINE_FILTER_MAX = 500
/** 匹配的行前后最多各带几行。 */
export const LINE_CONTEXT_MAX = 10

/** 只看匹配的行：没写字当没筛；上下文夹到 0–{@link LINE_CONTEXT_MAX}。键序固定（写盘、比较都用它）。 */
export function readLineFilter(raw: unknown): LineFilter | undefined {
  if (!isPlainObject(raw) || typeof raw.pattern !== 'string') return undefined
  const pattern = raw.pattern.slice(0, LINE_FILTER_MAX)
  if (pattern === '') return undefined
  const filter: LineFilter = { pattern }
  if (raw.regex === true) filter.regex = true
  if (raw.caseSensitive === true) filter.caseSensitive = true
  if (raw.invert === true) filter.invert = true
  const context = clampInt(raw.context, [0, LINE_CONTEXT_MAX])
  if (context !== undefined && context > 0) filter.context = context
  return filter
}

/** 一组设置全是缺省（空对象）就当没写。 */
function nonEmpty<V extends object>(value: V): V | undefined {
  return Object.keys(value).length === 0 ? undefined : value
}

function readLineView(raw: unknown): LineView | undefined {
  if (!isPlainObject(raw)) return undefined
  const view: LineView = {}
  const from = VIEW_FROMS.find((candidate) => candidate === raw.from)
  if (from !== undefined) view.from = from
  const filter = readLineFilter(raw.filter)
  if (filter !== undefined) view.filter = filter
  if (raw.levels === false) view.levels = false
  return nonEmpty(view)
}

/** 表头的字：去掉首尾空白、不要重复的，最多记 64 列。 */
function readColumns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const names = raw
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim())
  return [...new Set(names.filter((name) => name !== ''))].slice(0, 64)
}

function readTableView(raw: unknown): TableView | undefined {
  if (!isPlainObject(raw)) return undefined
  const view: TableView = {}
  const from = VIEW_FROMS.find((candidate) => candidate === raw.from)
  if (from !== undefined) view.from = from
  const hide = readColumns(raw.hide)
  if (hide.length > 0) view.hide = hide
  if (raw.bars === true) view.bars = true
  if (
    isPlainObject(raw.sort) &&
    typeof raw.sort.column === 'string' &&
    raw.sort.column.trim() !== ''
  ) {
    view.sort = {
      column: raw.sort.column.trim(),
      ...(raw.sort.desc === true ? { desc: true } : {}),
    }
  }
  return nonEmpty(view)
}

function readGalleryView(raw: unknown): GalleryView | undefined {
  if (!isPlainObject(raw)) return undefined
  const view: GalleryView = {}
  const layout = GALLERY_LAYOUTS.find((candidate) => candidate === raw.layout)
  if (layout !== undefined && layout !== 'wall') view.layout = layout
  if (isPlainObject(raw.grid)) {
    const columns = clampInt(raw.grid.columns, [1, GALLERY_GRID_MAX.columns])
    const rows = clampInt(raw.grid.rows, [1, GALLERY_GRID_MAX.rows])
    if (columns !== undefined && rows !== undefined) view.grid = { columns, rows }
  }
  const show = FOLDER_SHOWS.find((candidate) => candidate === raw.show)
  if (show !== undefined) view.show = show
  const order = FOLDER_ORDERS.find((candidate) => candidate === raw.order)
  if (order !== undefined) view.order = order
  if (raw.hero === false) view.hero = false
  if (typeof raw.match === 'string' && raw.match.trim() !== '') {
    view.match = raw.match.trim().slice(0, FOLDER_MATCH_MAX)
  }
  if (raw.list === 'grid') view.list = 'grid'
  if (raw.time === true) view.time = true
  return nonEmpty(view)
}

/** 资源预设：认得的种类才留。记忆没写引用（早先按范围存的卡）留空，校验时报出来；类型认不出按步骤记忆。 */
function readPreset(raw: unknown): ResourcePreset | undefined {
  if (!isPlainObject(raw) || raw.kind !== 'memory') return undefined
  const memory = typeof raw.memory === 'string' ? raw.memory.trim() : ''
  const type = MEMORY_TYPES.find((candidate) => candidate === raw.type) ?? 'step'
  return { kind: 'memory', memory, type }
}

/** 资源节点 `data` 的规范写法（读入的规范化 + 固定键序），写盘与比较都用它。 */
export function canonicalResource(data: ResourceData): ResourceData {
  const normalized = readResourceData(data)
  const out: Record<string, unknown> = {}
  for (const key of RESOURCE_KEYS) {
    if (key === 'preset') {
      if (normalized.preset !== undefined) {
        const { kind, memory, type } = normalized.preset
        out.preset = { kind, memory, type }
      }
      continue
    }
    if (key === 'view') {
      if (normalized.view !== undefined) {
        const ordered: Record<string, unknown> = {}
        for (const viewKey of VIEW_KEYS) {
          if (normalized.view[viewKey] !== undefined) ordered[viewKey] = normalized.view[viewKey]
        }
        out.view = ordered
      }
      continue
    }
    if (key === 'items') {
      out.items = normalized.items.map((item) => {
        const ordered: Record<string, unknown> = {}
        for (const itemKey of ITEM_KEYS) {
          if (item[itemKey] !== undefined) ordered[itemKey] = item[itemKey]
        }
        return ordered
      })
      continue
    }
    const value = normalized[key]
    if (value !== undefined) out[key] = value
  }
  return out as unknown as ResourceData
}

/** 深拷一份资源节点的 `data`（内容数组与每一项都不和原件共用）。 */
export function cloneResourceData(data: ResourceData): ResourceData {
  const copy = { ...data, items: data.items.map((item) => ({ ...item })) }
  if (data.preset !== undefined) copy.preset = { ...data.preset }
  if (data.view !== undefined) copy.view = structuredClone(data.view)
  return copy
}

/** 一段文字：去掉首尾空白后为空就当没写。 */
function filled(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * 输入节点 `data` 的已知键，顺手规范化：选项去空、去重；不认识的交互方式当单行文字；
 * 默认值按交互方式取形（文字题 / 单选是一段文字，多选是若干选项）。没有字符串 `question` 时给空串（编译级）。
 */
export function readInputData(raw: unknown): InputData {
  if (!isPlainObject(raw)) return { question: '' }
  const kind = INPUT_KINDS.find((candidate) => candidate === raw.kind) ?? 'text'
  const data: InputData = { question: typeof raw.question === 'string' ? raw.question : '' }
  if (kind !== 'text') data.kind = kind
  const choice = kind === 'choice' || kind === 'multi'
  if (choice && Array.isArray(raw.options)) {
    const options: string[] = []
    for (const item of raw.options) {
      if (typeof item !== 'string') continue
      const option = item.trim()
      if (option !== '' && !options.includes(option)) options.push(option)
    }
    if (options.length > 0) data.options = options
  }
  const fallback = readAnswer(kind, raw.default)
  if (fallback !== undefined) data.default = fallback
  if (!choice) {
    const placeholder = filled(raw.placeholder)
    if (placeholder !== undefined) data.placeholder = placeholder
  }
  const hint = filled(raw.hint)
  if (hint !== undefined) data.hint = hint
  if (raw.required === true) data.required = true
  if (choice && raw.other === true) data.other = true
  return data
}

/**
 * 一份回答按交互方式取形：文字题与单选是一段文字（空白 = 没回答），多选是去空、去重后的若干项
 * （一项都没有 = 没回答）。形状对不上（比如多选给了一段文字）时也尽量接住。
 */
export function readAnswer(
  kind: InputData['kind'] | 'text',
  raw: unknown,
): InputAnswer | undefined {
  if (kind === 'multi') {
    const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
    const picked: string[] = []
    for (const item of items) {
      if (typeof item !== 'string') continue
      const value = item.trim()
      if (value !== '' && !picked.includes(value)) picked.push(value)
    }
    return picked.length > 0 ? picked : undefined
  }
  const text = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw
  if (typeof text !== 'string' || text.trim() === '') return undefined
  return kind === 'choice' ? text.trim() : text
}

/** 输入节点 `data` 的规范写法（读入的规范化 + 固定键序），写盘与比较都用它。 */
export function canonicalInput(data: InputData): InputData {
  const normalized = readInputData(data)
  const out: Record<string, unknown> = {}
  for (const key of INPUT_KEYS) {
    const value = normalized[key]
    if (value !== undefined) out[key] = value
  }
  return out as unknown as InputData
}

/** 两个节点的内容是否相同（类型 + `data`；坐标不算）。 */
export function sameNodeContent(a: WorkflowNode, b: WorkflowNode): boolean {
  if (isTrigger(a) || isTrigger(b)) {
    return (
      isTrigger(a) &&
      isTrigger(b) &&
      JSON.stringify(canonicalTrigger(a.data)) === JSON.stringify(canonicalTrigger(b.data))
    )
  }
  if (isInput(a) || isInput(b)) {
    return (
      isInput(a) &&
      isInput(b) &&
      JSON.stringify(canonicalInput(a.data)) === JSON.stringify(canonicalInput(b.data))
    )
  }
  if (isResource(a) || isResource(b)) {
    return (
      isResource(a) &&
      isResource(b) &&
      JSON.stringify(canonicalResource(a.data)) === JSON.stringify(canonicalResource(b.data))
    )
  }
  return sameNodeData(a.data, b.data)
}

/** 一项内容的简称：文件与文件夹取最后一段，网址取主机名，skill 取名字，自定义取 `custom`。 */
export function itemShortName(item: ResourceItem): string {
  const value = item.value.trim()
  if (item.kind === 'file' || item.kind === 'folder') {
    return (
      value
        .split(/[\\/]/u)
        .filter((part) => part !== '' && part !== '.')
        .pop() ?? value
    )
  }
  if (item.kind === 'url') {
    const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/iu.exec(value)?.[1]
    return host ?? value
  }
  if (item.kind === 'skill' || item.kind === 'mcp') return value
  return 'custom'
}

/** 起 id 用的简称：文件去掉扩展名（`spec.md` → `spec`），自定义叫 `custom`，其余同 {@link itemShortName}。 */
function idStem(item: ResourceItem): string {
  if (item.kind === 'text') return 'custom'
  const name = itemShortName(item)
  if (item.kind !== 'file') return name
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name.replace(/^\.+/u, '')
}

/**
 * 给资源起一个节点 id：按名字（没有就按第一项的简称，文件不带扩展名）换掉文件名里不许出现的字符，前面加 `res-`；
 * 撞名（大小写不敏感）就加 `-2`、`-3`…
 */
export function resourceIdFor(data: ResourceData, taken: (id: string) => boolean): string {
  const first = data.items[0]
  const name = data.label?.trim() || (first === undefined ? '' : idStem(first)) || 'resource'
  // 文件名里不许出现的字符（Windows 非法字符、空白、控制字符）换成 `-`。
  const safe = [...name]
    .map((ch) => (/[<>:"/\\|?*\s]/u.test(ch) || (ch.codePointAt(0) ?? 0) < 32 ? '-' : ch))
    .join('')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '')
    .replace(/\.+$/u, '')
  const base = `res-${safe === '' ? 'resource' : safe}`.slice(0, 60)
  if (!taken(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`
    if (!taken(candidate)) return candidate
  }
}

/**
 * 把 `JSON.parse` 的结果规范化成我们的文档形状。
 *
 * 保存级破损（顶层不是对象 / `nodes` 或 `edges` 不是数组 / 元素不是对象 /
 * 缺 `id` / 缺 `source` / `target` / 坐标非法）→ `document: null` + 保存级问题。
 * 其余问题（未知字段、未知 `type`、`position` 缺失、悬空 edge…）在**保留文档**的前提下
 * 逐条报出，交给上层按级别处置。
 */
export function normalizeDocument(input: unknown): ParseOutcome {
  const problems: ValidationProblem[] = []

  if (!isPlainObject(input)) {
    return {
      document: null,
      problems: [problem('save', 'schema_invalid', '顶层不是一个 JSON 对象')],
    }
  }
  if (!Array.isArray(input.nodes)) {
    return {
      document: null,
      problems: [problem('save', 'schema_invalid', '顶层缺少 nodes 数组')],
    }
  }
  if (!Array.isArray(input.edges)) {
    return {
      document: null,
      problems: [problem('save', 'schema_invalid', '顶层缺少 edges 数组')],
    }
  }

  const nodes: WorkflowNode[] = []
  for (const [index, raw] of input.nodes.entries()) {
    if (!isPlainObject(raw)) {
      problems.push(problem('save', 'schema_invalid', `nodes[${index}] 不是一个对象`))
      continue
    }
    if (typeof raw.id !== 'string' || raw.id === '') {
      problems.push(problem('save', 'node_id_missing', `nodes[${index}] 缺少 id`))
      continue
    }
    const position = readPoint(raw.position)
    if (position === null) {
      problems.push(
        problem('hint', 'position_filled', `节点 ${raw.id} 没有合法坐标，将由布局补位`, {
          node: raw.id,
        }),
      )
    }
    if (raw.type === RESOURCE_TYPE) {
      nodes.push({
        id: raw.id,
        type: RESOURCE_TYPE,
        position: position ?? { x: 0, y: 0 },
        data: readResourceData(raw.data),
      })
      continue
    }
    if (raw.type === TRIGGER_TYPE) {
      nodes.push({
        id: raw.id,
        type: TRIGGER_TYPE,
        position: position ?? { x: 0, y: 0 },
        data: readTriggerData(raw.data),
      })
      continue
    }
    if (raw.type === INPUT_TYPE) {
      nodes.push({
        id: raw.id,
        type: INPUT_TYPE,
        position: position ?? { x: 0, y: 0 },
        data: readInputData(raw.data),
      })
      continue
    }
    if (typeof raw.type === 'string' && raw.type !== NODE_TYPE) {
      problems.push(
        problem(
          'warning',
          'unknown_node_type',
          `节点 ${raw.id} 的 type="${raw.type}" 未知，按 ${NODE_TYPE} 渲染`,
          {
            node: raw.id,
          },
        ),
      )
    }
    nodes.push({
      id: raw.id,
      type: NODE_TYPE,
      // 坐标缺失留 (0,0) 占位，由上层跑布局补位并回写。
      position: position ?? { x: 0, y: 0 },
      data: readNodeData(raw.data),
    })
  }

  const edges: WorkflowEdge[] = []
  for (const [index, raw] of input.edges.entries()) {
    if (!isPlainObject(raw)) {
      problems.push(problem('save', 'schema_invalid', `edges[${index}] 不是一个对象`))
      continue
    }
    if (typeof raw.source !== 'string' || typeof raw.target !== 'string') {
      problems.push(problem('save', 'edge_field_missing', `edges[${index}] 缺少 source 或 target`))
      continue
    }
    if (typeof raw.id !== 'string' || raw.id === '') {
      problems.push(
        problem('save', 'edge_field_missing', `edges[${index}] 缺少 id`, {
          edge: `${raw.source}->${raw.target}`,
        }),
      )
      continue
    }
    const data = readEdgeData(raw.data)
    edges.push({
      id: raw.id,
      source: raw.source,
      target: raw.target,
      sourceHandle: null,
      targetHandle: null,
      ...(data === undefined ? {} : { data }),
    })
  }

  const viewport = readViewport(input.viewport)
  if (viewport === null) {
    problems.push(
      problem('hint', 'position_filled', 'viewport 缺失或非法，已回落 {x:0,y:0,zoom:1}'),
    )
  }

  const settings = readSettings(input.settings)
  return {
    document: {
      ...(isWorkflowId(input.workflowId) ? { workflowId: input.workflowId } : {}),
      nodes,
      edges,
      viewport: viewport ?? { x: 0, y: 0, zoom: 1 },
      ...(settings === undefined ? {} : { settings }),
    },
    problems,
  }
}

/** `JSON.parse` + {@link normalizeDocument}。解析失败就是保存级。 */
export function readDocument(text: string): ParseOutcome {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return {
      document: null,
      problems: [
        problem(
          'save',
          'json_parse_failed',
          `JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
        ),
      ],
    }
  }
  return normalizeDocument(parsed)
}

// ─────────────────────────────────────────────────────────────
// 写出（canonical writer）
// ─────────────────────────────────────────────────────────────

/**
 * 写盘时一项 `data` 的值：产出先取规范写法，微停只认开着的 `true`（别的都当没写，老文件逐字节不变）。
 */
function dataValue(data: NodeData, key: (typeof DATA_KEYS)[number]): unknown {
  if (key === 'output') return canonicalOutput(data.output)
  if (key === 'pauseAfter') return data.pauseAfter === true ? true : undefined
  if (key === 'ports') return canonicalPorts(data.ports)
  if (key === 'bindings') return canonicalBindings(data.bindings)
  return data[key]
}

/** 按固定键序挑键——凡是键序表之外的字段一律不写（白名单）。 */
function pickNode(node: WorkflowNode): Record<string, unknown> {
  const position = { x: normalizeCoord(node.position.x), y: normalizeCoord(node.position.y) }
  if (isInput(node)) {
    return { id: node.id, type: INPUT_TYPE, position, data: canonicalInput(node.data) }
  }
  if (isTrigger(node)) {
    return { id: node.id, type: TRIGGER_TYPE, position, data: canonicalTrigger(node.data) }
  }
  if (isResource(node)) {
    return { id: node.id, type: RESOURCE_TYPE, position, data: canonicalResource(node.data) }
  }
  const data: Record<string, unknown> = {}
  for (const key of DATA_KEYS) {
    const value = dataValue(node.data, key)
    if (value !== undefined) data[key] = value
  }
  return {
    id: node.id,
    type: NODE_TYPE,
    position,
    data,
  }
}

function pickEdge(edge: WorkflowEdge): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: null,
    targetHandle: null,
  }
  const data: Record<string, unknown> = {}
  for (const key of EDGE_DATA_KEYS) {
    const value = key === 'handoff' ? canonicalHandoff(edge.data?.handoff) : edge.data?.[key]
    if (value !== undefined) data[key] = value
  }
  if (Object.keys(data).length > 0) out.data = data
  return out
}

/**
 * Canonical 写出。**同一份文档两次写出必得逐字节相同的文本**，而不同文档的差异
 * 被限制在改动的那一个块里（2 空格缩进的每节点／每边一个多行块）。
 */
export function writeDocument(document: WorkflowDocument): string {
  const settings = readSettings(document.settings)
  const payload = {
    ...(document.workflowId === undefined ? {} : { workflowId: document.workflowId }),
    nodes: document.nodes.map(pickNode),
    edges: document.edges.map(pickEdge),
    viewport: {
      x: normalizeCoord(document.viewport.x),
      y: normalizeCoord(document.viewport.y),
      zoom: normalizeCoord(document.viewport.zoom),
    },
    // 设置排在最后、全缺省时不写：老文件逐字节不变。
    ...(settings === undefined
      ? {}
      : {
          settings: {
            ...(settings.outputRoot === undefined ? {} : { outputRoot: settings.outputRoot }),
            ...(settings.mode === undefined ? {} : { mode: settings.mode }),
            ...(settings.reuse === undefined ? {} : { reuse: settings.reuse }),
            ...(settings.setGoal === undefined ? {} : { setGoal: settings.setGoal }),
            ...(settings.runState === undefined ? {} : { runState: settings.runState }),
            ...(settings.preset === undefined ? {} : { preset: settings.preset }),
            ...(settings.model === undefined ? {} : { model: { ...settings.model } }),
            ...(settings.permission === undefined ? {} : { permission: settings.permission }),
          },
        }),
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}

/** 深拷贝一份文档（工具做读-改-写时用，避免就地改调用方的对象）。 */
export function cloneDocument(document: WorkflowDocument): WorkflowDocument {
  return {
    ...(document.workflowId === undefined ? {} : { workflowId: document.workflowId }),
    nodes: document.nodes.map((node): WorkflowNode => {
      if (isInput(node)) {
        return { ...node, position: { ...node.position }, data: cloneInputData(node.data) }
      }
      if (isTrigger(node)) {
        return { ...node, position: { ...node.position }, data: cloneTriggerData(node.data) }
      }
      return isResource(node)
        ? { ...node, position: { ...node.position }, data: cloneResourceData(node.data) }
        : { ...node, position: { ...node.position }, data: cloneNodeData(node.data) }
    }),
    edges: document.edges.map((edge) => ({
      ...edge,
      ...(edge.data === undefined ? {} : { data: cloneEdgeData(edge.data) }),
    })),
    viewport: { ...document.viewport },
    ...(document.settings === undefined ? {} : { settings: { ...document.settings } }),
  }
}

/** 版本和执行计划只保留图的内容，工作流身份由当前文件持有。 */
export function withoutWorkflowId(document: WorkflowDocument): WorkflowDocument {
  if (document.workflowId === undefined) return document
  const { workflowId: _workflowId, ...content } = document
  return content
}

/** 按 `id` 找节点。 */
export function findNode(document: WorkflowDocument, id: string): WorkflowNode | undefined {
  const key = idKey(id)
  return document.nodes.find((node) => idKey(node.id) === key)
}

/** 一个节点的入边（**含回边**）。 */
export function incomingEdges(document: WorkflowDocument, id: string): WorkflowEdge[] {
  const key = idKey(id)
  return document.edges.filter((edge) => idKey(edge.target) === key)
}

/** 一个节点的出边。 */
export function outgoingEdges(document: WorkflowDocument, id: string): WorkflowEdge[] {
  const key = idKey(id)
  return document.edges.filter((edge) => idKey(edge.source) === key)
}
