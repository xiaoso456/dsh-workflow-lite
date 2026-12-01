/**
 * dsh-workflow-lite — 步骤库的内容，与「库 → 画布」的拖放载荷。
 *
 * 内置步骤是**起点不是规范**：开箱即用的提示词骨架，插进图里之后随便改。没有它们，
 * 一张新图只能从空白提示词写起。文案全部走 locale 词典（键名在这里，正文在 `i18n/library.ts`）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/library
 */

import { presetAppearance } from '../../shared/appearance.ts'
import type {
  Handoff,
  InputData,
  InputKind,
  NodeData,
  WorkflowNode,
  WorkflowSettings,
} from '../../shared/types.ts'
import { INPUT_TYPE, NODE_TYPE, RESOURCE_TYPE } from '../../shared/types.ts'
import type { LocaleKey, T } from '../i18n.ts'
import { COL_STEP, NODE_W } from './layout.ts'

export interface StepPreset {
  /** 建议的节点 id（撞名由 `uniqueNodeId` 加序号）。 */
  id: string
  labelKey: LocaleKey
  descKey: LocaleKey
  promptKey: LocaleKey
  /** 产出契约；`false` = 显式声明不产出文件。 */
  output?: string | false
  /** 产出文件的生成规则（进计划的「产出要求」）。 */
  ruleKey?: LocaleKey
}

/** 呈现顺序 = 一条常见主线的顺序。 */
export const PRESETS: readonly StepPreset[] = [
  {
    id: 'scan',
    labelKey: 'preset.scan.label',
    descKey: 'preset.scan.desc',
    promptKey: 'preset.scan.prompt',
    ruleKey: 'preset.scan.rule',
    output: 'scan-notes.md',
  },
  {
    id: 'implement',
    labelKey: 'preset.implement.label',
    descKey: 'preset.implement.desc',
    promptKey: 'preset.implement.prompt',
    ruleKey: 'preset.implement.rule',
    output: 'changes.md',
  },
  {
    id: 'review',
    labelKey: 'preset.review.label',
    descKey: 'preset.review.desc',
    promptKey: 'preset.review.prompt',
    ruleKey: 'preset.review.rule',
    output: 'review.md',
  },
  {
    id: 'fix',
    labelKey: 'preset.fix.label',
    descKey: 'preset.fix.desc',
    promptKey: 'preset.fix.prompt',
    ruleKey: 'preset.fix.rule',
    output: 'fix-notes.md',
  },
  {
    id: 'report',
    labelKey: 'preset.report.label',
    descKey: 'preset.report.desc',
    promptKey: 'preset.report.prompt',
    output: false,
  },
  // SpecRune 流程的步骤：派生图按步骤编号映射到它们（见 `host/deriveGraph.ts`），
  // 也可以直接拖到自己的图里用。
  {
    id: 'create-task',
    labelKey: 'preset.create-task.label',
    descKey: 'preset.create-task.desc',
    promptKey: 'preset.create-task.prompt',
    output: false,
  },
  {
    id: 'explore',
    labelKey: 'preset.explore.label',
    descKey: 'preset.explore.desc',
    promptKey: 'preset.explore.prompt',
    output: false,
  },
  {
    id: 'research',
    labelKey: 'preset.research.label',
    descKey: 'preset.research.desc',
    promptKey: 'preset.research.prompt',
    ruleKey: 'preset.research.rule',
    output: 'research-notes.md',
  },
  {
    id: 'context',
    labelKey: 'preset.context.label',
    descKey: 'preset.context.desc',
    promptKey: 'preset.context.prompt',
    output: false,
  },
  {
    id: 'activate',
    labelKey: 'preset.activate.label',
    descKey: 'preset.activate.desc',
    promptKey: 'preset.activate.prompt',
    output: false,
  },
  {
    id: 'criteria',
    labelKey: 'preset.criteria.label',
    descKey: 'preset.criteria.desc',
    promptKey: 'preset.criteria.prompt',
    output: false,
  },
  {
    id: 'rollback',
    labelKey: 'preset.rollback.label',
    descKey: 'preset.rollback.desc',
    promptKey: 'preset.rollback.prompt',
    output: false,
  },
  {
    id: 'retrospective',
    labelKey: 'preset.retrospective.label',
    descKey: 'preset.retrospective.desc',
    promptKey: 'preset.retrospective.prompt',
    output: false,
  },
  {
    id: 'spec-update',
    labelKey: 'preset.spec-update.label',
    descKey: 'preset.spec-update.desc',
    promptKey: 'preset.spec-update.prompt',
    output: false,
  },
  {
    id: 'commit',
    labelKey: 'preset.commit.label',
    descKey: 'preset.commit.desc',
    promptKey: 'preset.commit.prompt',
    output: false,
  },
]

/** 步骤库的分组。 */
export type PresetGroup = 'common' | 'specrune'

/**
 * 步骤库的分组：只引用 `PRESETS` 的 id，同一个预设可以在多组出现——通用语境与 SpecRune 语境
 * 各看一次（方案 A：复用 id，不重复定义文案与样式）。
 */
export const PRESET_GROUPS: Readonly<Record<PresetGroup, readonly string[]>> = {
  common: ['scan', 'implement', 'review', 'fix', 'report'],
  specrune: [
    'create-task',
    'explore',
    'research',
    'context',
    'activate',
    'criteria',
    'implement',
    'review',
    'fix',
    'rollback',
    'retrospective',
    'spec-update',
    'commit',
    'report',
  ],
}

/** 一组里的预设（按组内顺序）；组里引用了不存在的 id 时跳过。`groups` 可注入，测试用。 */
export function presetsOf(
  group: PresetGroup,
  groups: Readonly<Record<PresetGroup, readonly string[]>> = PRESET_GROUPS,
): StepPreset[] {
  return groups[group]
    .map((id) => PRESETS.find((preset) => preset.id === id))
    .filter((preset): preset is StepPreset => preset !== undefined)
}

/** 步骤库预设节的顺序（渲染顺序）。 */
const LIBRARY_GROUP_ORDER: readonly PresetGroup[] = ['common', 'specrune']

/** 组 → 这一节的标题键。 */
const GROUP_TITLES: Readonly<Record<PresetGroup, LocaleKey>> = {
  common: 'lib.builtin',
  specrune: 'lib.specrune',
}

/** 步骤库的一节：组、标题键、这一节渲染的预设与计数（渲染与测试共用，计数就是项数）。 */
export interface LibrarySection {
  id: PresetGroup
  titleKey: LocaleKey
  items: StepPreset[]
  count: number
}

/**
 * 步骤库的预设节（顺序即渲染顺序）。「基础」与「我的步骤」不是预设组，不在这里。
 * `groups` 可注入，测试用它构造缺失 id 的组视图。
 */
export function librarySections(
  groups: Readonly<Record<PresetGroup, readonly string[]>> = PRESET_GROUPS,
): LibrarySection[] {
  return LIBRARY_GROUP_ORDER.map((id) => {
    const items = presetsOf(id, groups)
    return { id, titleKey: GROUP_TITLES[id], items, count: items.length }
  })
}

/** 默认示例只摆这条主线（新增的预设不进示例，免得示例跟着步骤库变）。 */
const STARTER_STEPS: readonly string[] = ['scan', 'implement', 'review', 'fix', 'report']

/** 一张示例流程的图数据（空态的「插入示例流程」按它建图）。 */
export interface StarterGraph {
  settings: WorkflowSettings
  nodes: WorkflowNode[]
  edges: {
    source: string
    target: string
    when?: string
    handoff?: Handoff | false
    update?: boolean
  }[]
}

/** 示例流程的 id：画布空态按它选一张。 */
export type StarterId = 'default' | 'specrune'

/** 空态「插入示例流程」菜单里的一项。 */
export interface StarterExample {
  id: StarterId
  labelKey: LocaleKey
  build(t: T): StarterGraph
}

/**
 * 右侧面板正在看步骤库里的哪一项（与画布上的选中互斥）。
 * `new` = 正在新建一个「我的步骤」，`seed` 是预填的内容（复制内置步骤时带过来）。
 */
export type LibraryFocus =
  | { kind: 'preset'; id: string }
  | { kind: 'template'; name: string }
  | { kind: 'new'; seed: NodeData; name: string }

/** 空白步骤的建议 id。 */
export const BLANK_ID = 'step'

/** 输入节点的建议 id。 */
export const INPUT_ID = 'ask'

/**
 * 输入的四种交互（呈现顺序）与文案。步骤库里只有一个「用户输入」，拖到画布上默认是一句话，
 * 在属性面板里切换交互方式。
 */
export const INPUT_KIND_OPTIONS: readonly { kind: InputKind; labelKey: LocaleKey }[] = [
  { kind: 'text', labelKey: 'input.kind.text' },
  { kind: 'textarea', labelKey: 'input.kind.textarea' },
  { kind: 'choice', labelKey: 'input.kind.choice' },
  { kind: 'multi', labelKey: 'input.kind.multi' },
]

/** 交互方式的显示名。 */
export function inputKindLabel(kind: InputKind): LocaleKey {
  return INPUT_KIND_OPTIONS.find((option) => option.kind === kind)?.labelKey ?? 'input.kind.text'
}

/** 新输入节点的 `data`：一句话，带一个起手的问题（空问题挡编译）。 */
export function inputData(t: T): InputData {
  return { question: t('input.seed.text') }
}

/** 内置步骤实例化成节点的 `data`。 */
export function presetData(preset: StepPreset, t: T): NodeData {
  const look = presetAppearance(preset.id)
  return {
    label: t(preset.labelKey),
    description: t(preset.descKey),
    icon: look.icon,
    color: look.color,
    prompt: t(preset.promptKey),
    ...(preset.output === undefined
      ? {}
      : {
          output:
            typeof preset.output === 'string' && preset.ruleKey !== undefined
              ? [{ path: preset.output, rule: t(preset.ruleKey) }]
              : preset.output,
        }),
  }
}

/**
 * 示例流程：侦察 → 实现 → 审查，通过去汇总，未通过去修复再回到审查。
 * 一次把能用的东西都摆出来，比任何说明文字都快：
 * - 顺序、条件分支（通过 / 未通过）、循环（修完回到审查），线上附交接说明；
 * - 用户输入：执行前问「这次要做什么」（多行文字、必填，交给侦察与实现）和「审查要多严格」（单选，交给审查）；
 * - 资源：每一步的产出挂在它右下方；审查报告由修复在原文件上打钩、汇总读它的最终版；
 *   「项目资料」一张卡放文件夹、文件、网址三项，侦察和实现都读它；
 *   「团队约定」是一段自定义提示词，一条线都不连 = 交给每一步；
 * - 设置：打开「记录运行状态」，执行后能在实例里看进度。
 */
export function starterGraph(t: T): StarterGraph {
  const x = (column: number): number => 80 + column * COL_STEP
  // 第 0 列放执行前要问的、几步都要看的；步骤从第 1 列排起。
  const at: Record<string, [number, number]> = {
    scan: [x(1), 120],
    implement: [x(2), 120],
    review: [x(3), 120],
    report: [x(4), 120],
    // 修复放在汇总下面、资源那一排再往下：未通过的线往下走，修完的回线回到审查。
    fix: [x(4), 520],
  }
  const nodes: WorkflowNode[] = [
    {
      id: 'ask-goal',
      type: INPUT_TYPE,
      position: { x: x(0) + 18, y: 140 },
      data: {
        question: t('starter.askGoal'),
        kind: 'textarea',
        placeholder: t('starter.askGoalPlaceholder'),
        hint: t('starter.askGoalHint'),
        required: true,
      },
    },
    {
      // 审查前头、步骤那一排上方：回答只交给审查。
      id: 'ask-strict',
      type: INPUT_TYPE,
      position: { x: x(2) + NODE_W / 2, y: -40 },
      data: {
        question: t('starter.askStrict'),
        kind: 'choice',
        options: [
          t('starter.strict.loose'),
          t('starter.strict.normal'),
          t('starter.strict.strict'),
        ],
        default: t('starter.strict.normal'),
        hint: t('starter.askStrictHint'),
      },
    },
    {
      id: 'res-context',
      type: RESOURCE_TYPE,
      position: { x: x(0), y: 260 },
      data: {
        label: t('starter.contextLabel'),
        description: t('starter.contextDesc'),
        items: [
          { kind: 'folder', value: 'src/', note: t('starter.contextSrc') },
          { kind: 'file', value: 'README.md', note: t('starter.contextReadme') },
          {
            kind: 'url',
            value: 'https://www.conventionalcommits.org/zh-hans/v1.0.0/',
            note: t('starter.contextUrl'),
          },
        ],
      },
    },
    {
      id: 'res-rules',
      type: RESOURCE_TYPE,
      position: { x: x(0), y: 440 },
      data: {
        label: t('starter.rulesLabel'),
        description: t('starter.rulesDesc'),
        items: [{ kind: 'text', value: t('starter.rulesText') }],
      },
    },
  ]
  const edges: StarterGraph['edges'] = []
  for (const preset of PRESETS) {
    if (!STARTER_STEPS.includes(preset.id)) continue
    const [px, py] = at[preset.id] ?? [0, 0]
    const { output: _template, ...data } = presetData(preset, t)
    nodes.push({ id: preset.id, type: NODE_TYPE, position: { x: px, y: py }, data })
    if (typeof preset.output !== 'string') continue
    const resourceId = `res-${preset.output.replace(/\.[^.]+$/u, '')}`
    nodes.push({
      id: resourceId,
      type: RESOURCE_TYPE,
      position: { x: px + 40, y: py + 132 },
      data: {
        items: [
          preset.ruleKey === undefined
            ? { kind: 'file', value: preset.output }
            : { kind: 'file', value: preset.output, note: t(preset.ruleKey) },
        ],
      },
    })
    edges.push({ source: preset.id, target: resourceId })
  }
  edges.push(
    { source: 'scan', target: 'implement' },
    { source: 'implement', target: 'review' },
    { source: 'review', target: 'report', when: 'pass' },
    { source: 'review', target: 'fix', when: 'fail', handoff: { note: t('starter.fixNote') } },
    { source: 'fix', target: 'review', handoff: { note: t('starter.recheckNote') } },
    // 读：每一步读上一步的产出；审查报告被修复就地更新，汇总读它的最终版。
    { source: 'res-scan-notes', target: 'implement' },
    { source: 'res-changes', target: 'review' },
    { source: 'fix', target: 'res-review', update: true },
    { source: 'res-review', target: 'report' },
    { source: 'res-fix-notes', target: 'review' },
    // 项目资料：侦察和实现都读；两个问题的回答分别交给要用它的步骤。
    { source: 'res-context', target: 'scan' },
    { source: 'res-context', target: 'implement' },
    { source: 'ask-goal', target: 'scan' },
    { source: 'ask-goal', target: 'implement' },
    { source: 'ask-strict', target: 'review' },
  )
  return { settings: { runState: true }, nodes, edges }
}

/** SpecRune 步骤编号 → 步骤库预设（与派生图的映射一致）。 */
const SPECRUNE_STARTER_STEPS: readonly (readonly [string, string])[] = [
  ['1.0', 'create-task'],
  ['1.1', 'explore'],
  ['1.2', 'research'],
  ['1.3', 'context'],
  ['1.4', 'activate'],
  ['1.5', 'criteria'],
  ['2.1', 'implement'],
  ['2.2', 'review'],
  ['2.3', 'fix'],
  ['2.4', 'rollback'],
  ['3.1', 'retrospective'],
  ['3.2', 'spec-update'],
  ['3.3', 'commit'],
  ['3.4', 'report'],
]

/** 任务目录里的四份产物（相对路径占位，用户按自己的任务改）。 */
const SPECRUNE_STARTER_RESOURCES = [
  { id: 'task-prd', labelKey: 'starter.specrune.prd', file: 'prd.md' },
  { id: 'task-design', labelKey: 'starter.specrune.design', file: 'design.md' },
  { id: 'task-implement', labelKey: 'starter.specrune.implement', file: 'implement.md' },
  { id: 'task-review', labelKey: 'starter.specrune.review', file: 'review.md' },
] as const

/** 步骤一列、资源一列的起点与间距（与派生图一致）。 */
const SPECRUNE_STEP_X = 80
const SPECRUNE_STEP_Y = 80
const SPECRUNE_STEP_GAP = 132
const SPECRUNE_RESOURCE_X = 520
const SPECRUNE_RESOURCE_Y = 80
const SPECRUNE_RESOURCE_GAP = 256

/**
 * SpecRune 示例流程：workflow.md 的 14 个步骤排一列，任务产物排一列。
 * 与派生图同一套顺序与布局，但这是一张普通的文件图——可以编辑、可以执行；
 * 路径按自己的任务改（资源卡的说明里写着）。
 */
export function specruneStarterGraph(t: T): StarterGraph {
  const nodes: WorkflowNode[] = []
  for (const [index, [id, presetId]] of SPECRUNE_STARTER_STEPS.entries()) {
    const preset = PRESETS.find((entry) => entry.id === presetId)
    if (preset === undefined) continue
    // 产出由资源卡承载（1.1 写三份计划文档、2.2 写审查报告），步骤自己不声明文件。
    // label 带步骤编号（`1.1 需求探索`），与派生图一致：卡片上一眼对得上 `--step`。
    const { output: _output, ...data } = presetData(preset, t)
    nodes.push({
      id,
      type: NODE_TYPE,
      position: { x: SPECRUNE_STEP_X, y: SPECRUNE_STEP_Y + index * SPECRUNE_STEP_GAP },
      data: { ...data, label: `${id} ${data.label}` },
    })
  }
  for (const [index, resource] of SPECRUNE_STARTER_RESOURCES.entries()) {
    nodes.push({
      id: resource.id,
      type: RESOURCE_TYPE,
      position: {
        x: SPECRUNE_RESOURCE_X,
        y: SPECRUNE_RESOURCE_Y + index * SPECRUNE_RESOURCE_GAP,
      },
      data: {
        label: t(resource.labelKey),
        items: [
          {
            kind: 'file',
            value: `.specrune/tasks/<task>/${resource.file}`,
            note: t('starter.specrune.resourceNote'),
          },
        ],
      },
    })
  }
  const edges: StarterGraph['edges'] = [
    // 步骤链：2.2 之后按审查结论分流（未通过去修复，通过去更新规范）。
    { source: '1.0', target: '1.1' },
    { source: '1.1', target: '1.2' },
    { source: '1.2', target: '1.3' },
    { source: '1.3', target: '1.4' },
    { source: '1.4', target: '1.5' },
    { source: '1.5', target: '2.1' },
    { source: '2.1', target: '2.2' },
    { source: '2.2', target: '2.3', when: 'fail' },
    { source: '2.2', target: '3.2', when: 'pass' },
    { source: '2.3', target: '2.1' },
    { source: '3.2', target: '3.3' },
    { source: '3.3', target: '3.4' },
    // 资源读写：1.1 写三份计划文档、2.1 读它们；2.2 写审查报告、2.3 按它修。
    { source: '1.1', target: 'task-prd' },
    { source: '1.1', target: 'task-design' },
    { source: '1.1', target: 'task-implement' },
    { source: 'task-prd', target: '2.1' },
    { source: 'task-design', target: '2.1' },
    { source: 'task-implement', target: '2.1' },
    { source: '2.2', target: 'task-review' },
    { source: 'task-review', target: '2.3' },
  ]
  return { settings: { runState: true }, nodes, edges }
}

/** 空态「插入示例流程」里可选的示例（顺序即菜单顺序）。 */
export const STARTERS: readonly StarterExample[] = [
  { id: 'default', labelKey: 'starter.example.default', build: starterGraph },
  { id: 'specrune', labelKey: 'starter.example.specrune', build: specruneStarterGraph },
]

// ─────────────────────────────────────────────────────────────
// 拖放载荷
// ─────────────────────────────────────────────────────────────

/** 自定义 MIME，免得跟别处的拖放撞车。 */
export const DND_MIME = 'application/x-workflow-lite-step'

/** 从库里拿出来的东西：空白步骤、内置步骤，或磁盘上的节点模板。 */
export type StepSource =
  | { kind: 'blank' }
  /**
   * 一张资源卡（不是步骤，但同样从库里拖、从菜单里加）。从步骤的写点 / 「＋」加的是这一步的产出文件；
   * 别处加的是一张空的资源卡。
   */
  | { kind: 'resource' }
  /** 一个输入节点（执行前问用户的问题）。 */
  | { kind: 'input' }
  /** 一张触发卡片（什么时候自动执行这个工作流）。 */
  | { kind: 'trigger' }
  /** 记忆：从步骤的「＋」加是这一步的记忆，别处加是全局记忆（见 `shared/presets.ts`）。 */
  | { kind: 'memory' }
  | { kind: 'preset'; id: string }
  | { kind: 'template'; name: string }

export function encodeStepSource(source: StepSource): string {
  return JSON.stringify(source)
}

/**
 * 解码。`dataTransfer` 里可能是别的应用拖进来的任意内容，那不是错误而是"不归我们管"：
 * 任何不认识的输入一律返回 `null`，**永不抛异常**。
 *
 * 用 `Map` 查键而不是直接读属性：`JSON.parse('{"__proto__":{"kind":"blank"}}')` 得到的对象
 * 会顺着原型链读出一个它自己并没有的 `kind`；`Map.get` 只认自有键。
 */
export function decodeStepSource(raw: string | null | undefined): StepSource | null {
  if (typeof raw !== 'string' || raw === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const fields = new Map(Object.entries(parsed))
  const text = (key: string): string | null => {
    const value = fields.get(key)
    return typeof value === 'string' && value !== '' ? value : null
  }
  switch (fields.get('kind')) {
    case 'blank':
      return { kind: 'blank' }
    case 'resource':
      return { kind: 'resource' }
    case 'input':
      return { kind: 'input' }
    case 'trigger':
      return { kind: 'trigger' }
    case 'memory':
      return { kind: 'memory' }
    case 'preset': {
      const id = text('id')
      return id === null ? null : { kind: 'preset', id }
    }
    case 'template': {
      const name = text('name')
      return name === null ? null : { kind: 'template', name }
    }
    default:
      return null
  }
}
