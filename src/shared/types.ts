/**
 * dsh-workflow-lite — 文件格式、线格式与校验词汇表。
 *
 * 事实源是 `workflows/<图名>.json`：React Flow 原生三件套 `{ nodes, edges, viewport }`
 * 加我们自己的 `data`。本模块**只放类型与常量，不 import 任何 DSH 包、不含副作用**，
 * 好让 host / client / 单测三边直接共用。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/types
 */

// ─────────────────────────────────────────────────────────────
// 图 JSON（事实源）
// ─────────────────────────────────────────────────────────────

/** 步骤节点的类型标记。读到未知 `type` 按步骤渲染并报**警告**。 */
export const NODE_TYPE = 'wfNode'

/**
 * 资源节点的类型标记：一组给步骤用的东西（文件、文件夹、网址、Skill、自定义）。
 * 步骤写它（步骤 → 资源，写的是其中的文件与文件夹）、读它（资源 → 步骤）。
 */
export const RESOURCE_TYPE = 'wfResource'

/** 输入节点的类型标记：执行前问用户的一个问题，连到用得着回答的步骤上（输入 → 步骤）。 */
export const INPUT_TYPE = 'wfInput'

/**
 * 触发节点的类型标记：条件满足时由插件在会话里发起一次执行（见 `shared/trigger.ts`）。
 * 不连线，触发的是整个工作流。
 */
export const TRIGGER_TYPE = 'wfTrigger'

/** 一张图 = 一个 JSON 的顶层形状（React Flow 原生三件套 + 可选的工作流设置）。 */
export interface WorkflowDocument {
  /** 仓储维护的工作流身份。版本和独立的图内容可以没有这个字段。 */
  workflowId?: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  viewport: Viewport
  /** 整张工作流的设置；全是缺省值时整键不写（老文件不受影响）。 */
  settings?: WorkflowSettings
}

/**
 * 执行方式：
 * - `auto` 不规定，由主 agent 自己决定（缺省）；
 * - `serial` 主 agent 本人逐个执行；
 * - `subagent` 主 agent 当 leader，每个节点派一个子代理；
 * - `team` 主 agent 当 Team Lead，节点交给 Agent Team 的队员。
 */
export const EXECUTION_MODES = ['auto', 'serial', 'subagent', 'team'] as const
export type ExecutionMode = (typeof EXECUTION_MODES)[number]

/**
 * 复用执行者：同一个步骤再次执行时（循环的下一轮、重试、中断后继续）交给谁。
 * - `auto` 不规定（缺省）；
 * - `reuse` 交回上次做它的那个子代理或队员，接着之前的上下文；
 * - `fresh` 每次都派新的，上下文干净。
 * 串行时没有执行者，这一项不进计划。
 */
export const REUSE_POLICIES = ['auto', 'reuse', 'fresh'] as const
export type ReusePolicy = (typeof REUSE_POLICIES)[number]

/**
 * 新建会话用的模型：DSH 里的服务商 id 与模型 id（只存标识，不存地址、密钥），可再带一档思考强度
 * （这个模型自己的档位 id；缺省 = 模型的默认档）。
 */
export interface ModelChoice {
  provider: string
  model: string
  effort?: string
}

/**
 * 新建会话时用什么跑：agent 预设 id、模型、运行权限（DSH 的权限预设名，如 `workspace-write`）。
 * 缺省 = 跟随（触发卡片跟随工作流，工作流跟随 DSH 的默认）。新建的触发卡片权限直接写成 `TRIGGER_PERMISSION`。
 * 只在插件新建会话时用（触发器新建、画布「执行」新建），发进现成的会话时沿用那个会话的。
 */
/**
 * 一个步骤的执行者用什么跑（步骤的执行设置）：agent 预设、模型（含思考强度）。设了任何一项，
 * 执行方式是「主 agent + 子代理」或「Agent Team」时这一步由插件派发（见 `shared/executor.ts`）。
 */
export type ExecutorChoice = Pick<SessionChoice, 'preset' | 'model'>

export interface SessionChoice {
  preset?: string
  model?: ModelChoice
  permission?: string
}

/**
 * 新建触发卡片写上的权限：完全权限。没人守着回答授权请求，要授权的那一步会一直等下去。
 * 写在卡片上（`DEFAULT_TRIGGER`），不是执行时的兜底：没写权限的卡片照样跟随工作流，「跟随工作流」说的就是工作流那边的。
 */
export const TRIGGER_PERMISSION = 'danger-full-access'

/**
 * 设了的东西没用上、回退了默认：
 * `preset` 预设不在了或坏了；`model` 模型不在了；`effort` 这个模型没有这一档（用模型的默认档）；
 * `unsupported` 这个 DSH 不能只给一个会话换模型；`failed` 装的时候出了错；
 * `permission` 这个权限 DSH 里没有或设不上；`permissionUnsupported` 这个 DSH 不能给会话设权限。
 */
export type ChoiceFallback =
  | { kind: 'preset'; preset: string }
  | { kind: 'model'; provider: string; model: string }
  | { kind: 'effort'; model: string; effort: string }
  | { kind: 'unsupported' }
  | { kind: 'failed'; message: string }
  | { kind: 'permission'; permission: string }
  | { kind: 'permissionUnsupported'; permission: string }

/** 插件新建的一个会话设了什么、哪几项没用上（实例的来源、触发记录里记的）。 */
export interface SessionAgent extends SessionChoice {
  /** 没用上、回退了默认的那几项；都用上了没有这个键。 */
  fallbacks?: ChoiceFallback[]
}

export interface WorkflowSettings extends SessionChoice {
  /**
   * 产出根目录：相对路径（相对工作区）或绝对路径，存规范化后的写法（`shared/outputPaths.ts`）。
   * 编译时每个产出文件都拼在它下面。缺省 = 工作区根。
   */
  outputRoot?: string
  /** 执行方式；缺省 = `auto`（`auto` 不写盘）。 */
  mode?: Exclude<ExecutionMode, 'auto'>
  /** 复用执行者；缺省 = `auto`（`auto` 不写盘）。 */
  reuse?: Exclude<ReusePolicy, 'auto'>
  /**
   * 设定目标：计划开头让主 agent 先用 `create_goal` 把这次执行设成会话目标，做完标记完成。
   * 缺省 = 开（开时不写盘，只存关掉的 `false`）。
   */
  setGoal?: false
  /**
   * 记录运行状态：打开后每次编译建一个工作流实例，带一份由主 agent 维护的 YAML 状态文件
   * 缺省 = 关（关时不写盘）。
   */
  runState?: true
}

export interface Viewport {
  x: number
  y: number
  zoom: number
}

export interface Point {
  x: number
  y: number
}

/** 图里的节点：步骤、资源、输入，或触发。 */
export type WorkflowNode = StepNode | ResourceNode | InputNode | TriggerNode

export interface StepNode {
  /** 身份，**创建后不可改**；同时是载荷文件名 ⇒ 受文件名约束。图内**大小写不敏感唯一**。 */
  id: string
  type: typeof NODE_TYPE
  /** **存盘**。缺失（或 `(0,0)`）→ 布局补位并回写，不算保存级。 */
  position: Point
  data: NodeData
}

/**
 * 资源节点：一组独立于某一次运行的东西，几个步骤可以先后写它、读它。一个资源里可以放好几项。
 * `id` 与步骤共用一个命名空间（图内大小写不敏感唯一），但不产生载荷文件。
 * 一条线都没连的资源交给整个工作流（每个步骤都能用）。
 */
export interface ResourceNode {
  id: string
  type: typeof RESOURCE_TYPE
  position: Point
  data: ResourceData
}

/**
 * 资源里一项的种类：
 * - `file` 文件、`folder` 文件夹：`value` 是路径。绝对路径原样用；相对路径在有步骤写这个资源时
 *   放在产出根目录下，只被读时相对工作区（见 `shared/outputPaths.ts` 的 `resolveItemPath`）；
 *   记忆（{@link MemoryPreset}）例外，在插件的记忆库里（`{memory}/<id>`）；
 * - `url` 网址；`skill` DSH 能识别的 skill 名；`mcp` DSH 里配的 MCP 服务名；
 *   `text` 自定义（一段原样交给执行者的提示词）。
 */
export const RESOURCE_KINDS = ['file', 'folder', 'url', 'skill', 'mcp', 'text'] as const
export type ResourceKind = (typeof RESOURCE_KINDS)[number]

/** 步骤能写的种类（其余的只能读）。 */
export const WRITABLE_KINDS: readonly ResourceKind[] = ['file', 'folder']

export interface ResourceItem {
  kind: ResourceKind
  /** 路径 / 网址 / skill 名 / 自定义的正文。空 = 编译级。 */
  value: string
  /** 这一项怎么用（写文件时是生成要求）。进计划；`text` 不用它。 */
  note?: string
}

export interface ResourceData {
  /** 名字：卡片标题，也是计划里称呼它的方式。缺省回落成内容摘要。**不得含换行或 `|`**。 */
  label?: string
  /** 一句话描述（给人看：卡片上显示）。**不进计划**。 */
  description?: string
  /** 内容，按添加顺序。 */
  items: ResourceItem[]
  /** 卡片的颜色（色板里的名字）；缺省按类型（普通资源 / 预设）的颜色。不进计划。 */
  color?: string
  /** 预设：带专门写法与一键入口的一类资源（见 `shared/presets.ts`）；缺省 = 普通资源。 */
  preset?: ResourcePreset
  /**
   * 在画布上展示其中一项（图片、网页、Markdown、文本）；缺省 = 不展示。
   * 不算计划的改动（改了不通知模型），但写它的步骤的任务描述里会带上展示尺寸（见 `adapt`）。
   */
  view?: ResourceView
}

/** 图片在展示区里怎么放：适应（缺省，不写盘）、填满、按 `zoom` 的原大比例。 */
export const VIEW_FITS = ['contain', 'cover', 'actual'] as const
export type ViewFit = (typeof VIEW_FITS)[number]

/**
 * 看板（网页、开着适配）贴在画布上的样子。不写 = 跟着「设置 → 外观」里的默认走。只是看起来的样子，不进计划。
 * - `card` 展示卡：有边框、卡面、标题行；
 * - `clear` 柔边镂空：不画卡片，看板透明地贴在画布上，后面垫一层四边渐隐的画布底色（画布的点在内容下面淡出）；
 * - `bare` 纯镂空：同上但不垫底，画布的点透过来；
 * - `glass` 毛玻璃：半透明卡面，后面的画布模糊着透出来。
 */
export const VIEW_LOOKS = ['card', 'clear', 'bare', 'glass'] as const
export type ViewLook = (typeof VIEW_LOOKS)[number]

/** 展示区尺寸与内容缩放的取值范围（画布像素 / 百分比）。 */
export const VIEW_LIMITS = {
  width: [160, 1600],
  height: [100, 1200],
  zoom: [25, 400],
} as const

/**
 * 资源卡在画布上展示一项内容。卡片大小与内容缩放分开：
 * - `width` / `height`：展示区的大小（画布像素，不含标题行）；网页是排版尺寸；
 * - `zoom`：内容显示多大（百分比）。网页按 `width × height` 排版、整张等比缩放（卡片在画布上占「大小 × 缩放」），
 *   Markdown / 文本是字号，图片在 `fit = actual` 时是原大的百分比。缺省都是 100。
 */
export interface ResourceView {
  /** 展示第几项；缺省 = 第一个能展示的。 */
  item?: number
  width: number
  height: number
  zoom?: number
  /** 图片、图墙的摆放方式；缺省 = 图片 `contain`、图墙 `cover`（缺省值不写）。 */
  fit?: ViewFit
  /** 让写它的步骤按展示尺寸做适配（任务描述里带上尺寸与要求）；缺省 = 要，只有关掉时写 `false`。 */
  adapt?: false
  /** 看板贴在画布上的样子；缺省跟着外观设置。 */
  look?: ViewLook
  /** 不选中、不悬停时把标题行藏起来（位置留着）；卡片外观下不起作用。缺省 = 一直显示。 */
  hideTitle?: true
  /** 日志、纯文本（`.log`、`.txt`、`.jsonl`）怎么看。 */
  lines?: LineView
  /** CSV / TSV 表格怎么看。 */
  table?: TableView
  /** 文件夹（图墙）怎么排。 */
  gallery?: GalleryView
}

/**
 * 只看匹配的行（`invert` = 只看不匹配的），每处可带上下文。匹配时已去掉终端颜色码；一行只看前 4096 个字。
 */
export interface LineFilter {
  /** 要找的字（`regex` 时是 JavaScript 正则，按 Unicode）；最长 500 字。 */
  pattern: string
  regex?: boolean
  /** 区分大小写；缺省不分。 */
  caseSensitive?: boolean
  invert?: boolean
  /** 每处匹配前后各带几行（0–10）。 */
  context?: number
}

/** 看哪一段：`end` 跟着末尾、`start` 从头；不写 = 自动。 */
export const VIEW_FROMS = ['end', 'start'] as const
export type ViewFrom = (typeof VIEW_FROMS)[number]

/** 日志、纯文本。 */
export interface LineView {
  /** 不写 = 自动：`.log`、写它的步骤正在跑、文件很大时停在末尾，别的从头看。 */
  from?: ViewFrom
  filter?: LineFilter
  /** 不按级别给错误、警告行着色；缺省着色。 */
  levels?: false
}

/** CSV / TSV。 */
export interface TableView {
  /** 不写 = 自动：写它的步骤正在跑时看最后几行，别的从头看。 */
  from?: ViewFrom
  /** 卡片里不显示的列（按表头的字；查看框里照样都有）。 */
  hide?: string[]
  /** 数字列的格子底下垫一条按大小比例的浅条。 */
  bars?: true
  /** 按哪一列排（表头的字），`desc` 从大到小；只排读进来的那些行。 */
  sort?: { column: string; desc?: true }
}

/** 图墙的排法：`wall` 图墙（缺省）、`strip` 大图 + 胶片条、`single` 只看最新一张。 */
export const GALLERY_LAYOUTS = ['wall', 'strip', 'single'] as const
export type GalleryLayoutKind = (typeof GALLERY_LAYOUTS)[number]

/** 文件夹里展示什么：`images` 排成图片墙，`files` 列出文件。 */
export const FOLDER_SHOWS = ['images', 'files'] as const
export type FolderShow = (typeof FOLDER_SHOWS)[number]

/** 文件夹按什么排：缺省最新在前，`name` 按文件名（带数字的按大小），`size` 大的在前。 */
export const FOLDER_ORDERS = ['name', 'size'] as const

/** 文件夹（图片墙、文件列表）。 */
export interface GalleryView {
  /** 展示什么：缺省自动（有图片排成图片墙，没有就列文件）。 */
  show?: FolderShow
  /** 图片墙的排法：缺省 `wall`（不写）。 */
  layout?: GalleryLayoutKind
  /** 图墙固定几列 × 几行（不写 = 按卡片大小自动排）；卡片拖大，格子跟着变大、张数不变。 */
  grid?: { columns: number; rows: number }
  /** 顺序（图片墙、文件列表都按它）。 */
  order?: (typeof FOLDER_ORDERS)[number]
  /** 图墙里最新一张不占大格。 */
  hero?: false
  /** 只看名字对得上的：`*.json, report-*`，逗号或空格隔开，`*` 是任意几个字，不分大小写。 */
  match?: string
  /** 文件列表排成格子（缺省一行一项）。 */
  list?: 'grid'
  /** 文件列表带修改时间。 */
  time?: true
}

/** 文件夹「只看」最长多少字。 */
export const FOLDER_MATCH_MAX = 200

/** 图墙固定排法最多几列、几行。 */
export const GALLERY_GRID_MAX = { columns: 8, rows: 6 } as const

/** 资源预设的种类（资源卡上的类型标记，见 `shared/presets.ts`）。以后的预设加在这里。 */
export const RESOURCE_PRESETS = ['memory'] as const
export type ResourcePresetKind = (typeof RESOURCE_PRESETS)[number]

/**
 * 记忆的类型（库里那条记忆建好就定下，决定默认说明）：
 * - `workflow` 工作流记忆：整个工作流的做法，卡片不连线；
 * - `step` 步骤记忆：一步的做法，连在那一步上（步骤 → 记忆）。
 */
export const MEMORY_TYPES = ['workflow', 'step'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

/**
 * 记忆：引用插件记忆库里的一条（`<dataDir>/memories/<memory>/`，一份 skill 文件夹）。
 * 卡片只存引用和这一处的说明；名称、描述在库里。`type` 抄自库里那条（建好不改），编译时选默认说明用。
 */
export interface MemoryPreset {
  kind: 'memory'
  /** 库里那条记忆的 id（也是它的文件夹名）。 */
  memory: string
  type: MemoryType
}

export type ResourcePreset = MemoryPreset

/**
 * 输入节点：执行前问用户的一个问题。用户点「执行」时先填好它们，编译时**问题与回答**进计划，
 * 占位与说明只给填写的人看，不进计划。
 * `id` 与步骤、文件共用一个命名空间，但不产生载荷文件。
 */
export interface InputNode {
  id: string
  type: typeof INPUT_TYPE
  position: Point
  data: InputData
}

/**
 * 触发节点：什么时候替用户发起一次执行。`id` 与步骤、资源、输入共用一个命名空间，不产生载荷文件，不进计划。
 * 开关、会话工作区、固定会话、脚本目录、shell 也写在这里；触发记录、全部暂停在插件数据库里。
 */
export interface TriggerNode {
  id: string
  type: typeof TRIGGER_TYPE
  position: Point
  data: TriggerData
}

/**
 * 定时规则（时间按本机时区）：每隔多少秒 / 每天（或每周几）几点 / 五段 cron。
 * 「每隔」按秒存：到点直接执行的最短 1 分钟，带检查命令的最短 10 秒（见 shared/trigger.ts 的 `sourceIssue`）。
 */
export type TriggerSchedule =
  | { kind: 'every'; seconds: number }
  | {
      kind: 'daily'
      time: string
      /** 同一天里另外几个时刻（`HH:mm`）；只有一个时刻时不写。 */
      moreTimes?: string[]
      weekdays?: number[]
    }
  | { kind: 'cron'; expression: string }

/** 定时到点先跑命令时，按命令的结果怎么判定：每次成功（退出码 0）/ 由失败变为成功（一直成功不重复触发）/ 输出变了。 */
export type CheckWhen = 'every' | 'success' | 'change'

/** 定时到点先在本机跑的命令和判定；满足判定才执行，命令的输出是背景信息。 */
export interface TriggerCheck {
  command: string
  when: CheckWhen
}

/** 另一个工作流的实例以什么结果结束才触发：成功（`done`）/ 失败（`failed`）/ 不论结果（含取消）。 */
export type AfterWhen = 'done' | 'failed' | 'any'

/**
 * 触发源：什么时候触发。
 * - `schedule` 定时：到点直接执行；带 `check` 的到点先在工作区里跑一次命令，满足判定才执行，输出是背景信息（有 `::trigger::` 行时只算这几行）；
 * - `listen` 监听程序：常驻的 `command`，往标准输出每打一行 `::trigger::` 就是一次触发，标记后面的是背景信息，别的输出都是日志（见 `triggerMark.ts`）；
 * - `http` 别的程序向插件的触发端口发请求，请求体是背景信息；`hook` 是地址里 `/trigger/` 后面那一段（缺省用工作流名），
 *   `token` 是别的程序调用时带上、插件拿来核对的令牌，`noToken` 不核对；
 * - `after` 另一个工作流（固定 ID 写在 `workflow`）的一次执行结束了：那个实例的结果是背景信息。
 *   那个工作流要开着「记录运行状态」，插件才看得出它什么时候结束。
 *
 * 命令里可以写 `{workflow}`（工作流目录，脚本放这里随工作流导出）；以 DSH 进程的身份运行，不进沙箱。
 */
export type TriggerSource =
  | { kind: 'schedule'; schedule: TriggerSchedule; check?: TriggerCheck }
  | { kind: 'listen'; command: string }
  | { kind: 'http'; hook?: string; token?: string; noToken?: true }
  | { kind: 'after'; workflow: string; when?: Exclude<AfterWhen, 'done'> }

export type TriggerSourceKind = TriggerSource['kind']

/**
 * 不花模型调用的过滤（只给带外来内容的：带检查命令的定时、监听、HTTP；到点直接执行的定时、接续没有可筛的）。缺省值不写盘，见 `shared/trigger.ts` 的 `filterOf`。
 */
export interface TriggerFilter {
  /** 合并：这么多秒内的几次触发并成一次，背景信息拼在一起；0 = 不合并。缺省监听、HTTP 5 秒，轮询 0。 */
  merge?: number
  /** 去重：相同的背景信息这么多分钟内只触发一次；缺省 0 = 不去重。 */
  dedupe?: number
  /** 背景信息里有其中任意一个才触发。 */
  include?: string[]
  /** 背景信息里有其中任意一个就不触发。 */
  exclude?: string[]
}

/** 触发后用哪个会话：每次新建 / 沿用这个触发器上一次的 / 固定某一个（{@link TriggerLaunch.sessionId}）。 */
export type TriggerSessionMode = 'new' | 'last' | 'fixed'

/** 上一次还没跑完时：跳过这一次 / 排队等上一次跑完再开 / 照样再开一次。 */
export type TriggerOverlap = 'skip' | 'queue' | 'parallel'

/**
 * 启动方式（缺省值不写盘，见 `shared/trigger.ts` 的 `launchOf`）。
 * `preset` / `model` 覆盖工作流的（{@link SessionChoice}），缺省跟随工作流。
 */
export interface TriggerLaunch extends SessionChoice {
  session?: TriggerSessionMode
  /** 「固定会话」用的那个会话的 id。 */
  sessionId?: string
  overlap?: TriggerOverlap
  /** 排队（`overlap: 'queue'`）时最多排几个，满了再来的跳过；0 = 不限制。 */
  queueMax?: number
  /** DSH 关着期间错过的定时，启动后补一次（缺省不补）。 */
  catchUp?: true
  /** 每小时最多触发几次；0 = 不限制。 */
  maxPerHour?: number
  /** 连续失败几次后自动停用；0 = 不自动停用。 */
  maxFailures?: number
}

export interface TriggerData {
  /** 显示名；缺省或空串时回落渲染 `id`。 */
  label?: string
  source: TriggerSource
  /** 触发说明：每次触发都带给模型的一段话。 */
  note?: string
  /** 触发条件：模型先按它判断这次要不要执行，不要就不开始工作流。 */
  condition?: string
  filter?: TriggerFilter
  launch?: TriggerLaunch
  /** 开着（缺省关着；导出时照原样带走，导入时按它预选）。 */
  enabled?: true
  /** 触发时在哪个工作区里新建会话（绝对路径）。 */
  workspace?: string
  /** 检查命令、监视程序用哪个 shell（程序的完整路径）；缺省跟着插件设置里的默认。 */
  shell?: string
  /** 检查命令、监视程序在哪个目录里跑；缺省是这张卡片的目录 `{workflow}/triggers/<卡片 id>`。可以写 `{workflow}`。 */
  cwd?: string
}

/** 输入的交互方式：单行文字 / 多行文字 / 单选 / 多选。 */
export const INPUT_KINDS = ['text', 'textarea', 'choice', 'multi'] as const
export type InputKind = (typeof INPUT_KINDS)[number]

/** 一份回答：文字题与单选是一段文字，多选是选中的那几项（按选项顺序）。 */
export type InputAnswer = string | string[]

export interface InputData {
  /** 问题：原样进计划。空 = 编译级。**不得含换行**。 */
  question: string
  /** 交互方式；缺省 = `text`（`text` 不写盘）。 */
  kind?: Exclude<InputKind, 'text'>
  /** 选项（单选 / 多选用；其余方式不写）。 */
  options?: string[]
  /** 默认值：文字题是预填的文字，单选是一个选项，多选是若干选项。用户没改就用它。 */
  default?: InputAnswer
  /** 占位：输入框里的灰字。不进计划。 */
  placeholder?: string
  /** 说明：填写时显示在问题下面。不进计划。 */
  hint?: string
  /** 必填：没有回答（也没有默认值）时不能执行。 */
  required?: true
  /** 允许自己填写（单选 / 多选用）：用户可以不选选项，改填自己的答案；这样的回答不在选项里，计划里会注明是用户自填。 */
  other?: true
}

export interface PortSpec {
  name: string
  type: string
  required?: boolean
  multiple?: boolean
  description?: string
}

export interface NodePorts {
  inputs?: PortSpec[]
  outputs?: PortSpec[]
}

/** 具名端口数据绑定源：哪个源节点的哪个输出口。 */
export interface PortBinding {
  node: string
  port: string
}

/** 节点输入端口绑定表：[输入端口名]: 源节点与源输出口。 */
export type PortBindings = Record<string, PortBinding>

export interface NodeData {
  /** 显示名。不要求唯一、不参与寻址与排序；缺省或空串时回落渲染 `id`。**不得含换行或 `|`**。 */
  label?: string
  /** 一句话说明这一步做什么（给人看：步骤库、卡片）。**不进计划**，也不进载荷。 */
  description?: string
  /** 卡片上的图标（图标库里的名字，见 `shared/appearance.ts`）；缺省按 id 猜。不进计划。 */
  icon?: string
  /** 卡片的颜色（色板里的名字）；缺省按 id 猜。不进计划。 */
  color?: string
  /** 提示词正文，逐字交给执行者。**缺失或为空串 = 编译级**（允许落盘、阻塞编译）。 */
  prompt?: string
  /**
   * 本步完成后微停：产出写完先停下来等用户看过、说继续再往下走。
   * 缺省 = 不停（不停时不写盘，只存开着时的 `true`）。
   */
  pauseAfter?: boolean
  /**
   * 执行者用的 agent 预设（执行设置）：执行方式是「主 agent + 子代理」或「Agent Team」时，插件按它派出这一步的执行者。
   * 缺省 = 跟随主 agent。和 `model` 一起见 {@link ExecutorChoice}。
   */
  preset?: string
  /** 执行者用的模型与思考强度（执行设置）；缺省 = 跟随主 agent。 */
  model?: ModelChoice
  /**
   * 产出契约——**只在步骤模板里用**（模板放到画布上时展开成资源节点，每个产出一个文件项）；
   * 图里的产出是资源节点。
   * - 字符串 = 一个产出文件；数组 = 一个或多个，每个可带生成规则；`false` = 不产出文件。
   */
  output?: string | false | OutputSpec[]
  /**
   * 端口声明（具名输入输出口契约；具体连线映射由 `NodeData.bindings` 承载）。
   */
  ports?: NodePorts
  /**
   * 具名端口绑定：{ [inputPortName]: { node: string; port: string } }，一条画布边可承载多条具名绑定。
   */
  bindings?: PortBindings
}

/** 一个产出：文件路径（相对工作区根）+ 可选的生成规则。 */
export interface OutputSpec {
  path: string
  /** 这份产出该怎么写：格式、必须包含什么、给谁看。 */
  rule?: string
}

export interface WorkflowEdge {
  /** 由工具按构造式生成：`<source>-><target>`，带 `when` 时追加 `#<when>`。 */
  id: string
  source: string
  target: string
  /** 恒为 `null`，但**一律写出**（保持 React Flow 原生形状；不在"缺省整键省略"之列）。 */
  sourceHandle: null
  targetHandle: null
  data?: EdgeData
}

export interface EdgeData {
  /** 条件出边的判据；**缺省 = 无条件边**（可以有多条 ⇒ 并行扇出）。空串 = 保存级。 */
  when?: string
  /** 作者手写的语义短标签，不参与任何判定。 */
  label?: string
  /**
   * 交接（只用在步骤 → 步骤的线上）：上游这一次的执行结果交不交给下游。
   * - 缺省 = 交：把上游回复里的结论与要点交给下游；
   * - 对象 = 交，并附一段交接说明（下游拿到之后怎么用）；
   * - `false` = 只管先后，什么都不交。
   * 资源不走这里——资源是独立的节点，谁写谁读看连到它的线。
   */
  handoff?: Handoff | false
  /**
   * 写入方式（只用在步骤 → 资源的线上）：缺省 = 产出（整份写出 / 覆盖）；
   * `true` = 在原文件上更新（先读再改，比如修完在问题清单里打钩）。
   */
  update?: true
}

/** 交接说明（空白说明的规范写法是"不写"，即缺省）。 */
export interface Handoff {
  note: string
}

/** node 的写出键序。 */
export const NODE_KEYS = ['id', 'type', 'position', 'data'] as const

// ─────────────────────────────────────────────────────────────
// 模板
// ─────────────────────────────────────────────────────────────

/** `templates/nodes/<模板名>.json` —— **一个节点的 `data` 本体**（不带 `id` / `position`）。 */
export type NodeTemplate = NodeData

// ─────────────────────────────────────────────────────────────
// 派生：载荷与派发计划
// ─────────────────────────────────────────────────────────────

/** 一次编译的内容寻址标识：图内容哈希前 8 位。同内容 ⇒ 同 planId ⇒ 幂等覆盖。 */
export type PlanId = string

/** 载荷路径形态：`.dispatch/<图名>/<planId>/<节点 id>.md`（派生物，可随时删）。 */
export interface PayloadPath {
  nodeId: string
  /** 绝对路径。 */
  path: string
}

/** 编译器（纯函数）的输入。 */
export interface PlanFacts {
  name: string
  document: WorkflowDocument
  /** 本次目标；缺省时「本次执行」不写这一项。 */
  goal?: string
  /** 工作区路径；取不到时「本次执行」写「工作区：未指定」，「开始之前」让模型先确认。 */
  cwd?: string
  /** 工作流实例 id（预览时是 `{instance}`）；不给就不写。 */
  instance?: string
  /**
   * 用户对输入节点的回答（输入 id → 回答）。**不给 = 预览**：问题照写，回答处写「执行时填写」；
   * 给了（哪怕是空对象）= 真的要执行：没回答的用默认值，必填的还空着就是编译级。
   */
  answers?: Readonly<Record<string, InputAnswer>>
  /** 路径映射：节点 id → 绝对载荷路径（host 侧算好注入，编译器本身不碰磁盘）。 */
  payloadPaths: ReadonlyMap<string, string>
}

/** 编译器（纯函数）的产物。 */
export interface PlanResult {
  plan: string
  problems: ValidationProblem[]
}

// ─────────────────────────────────────────────────────────────
// 校验词汇表（级别的唯一出处：`shared/validate.ts`）
// ─────────────────────────────────────────────────────────────

/**
 * 四级。
 * - `save` 拒绝加载 / 拒绝写入
 * - `compile` 允许落盘、**阻塞编译**
 * - `warning` / `hint` 不阻塞任何操作
 */
export type ValidationLevel = 'save' | 'compile' | 'warning' | 'hint'

/** 可判定的机器码；文案由 UI / 工具各自本地化。 */
export type ValidationCode =
  // 保存级
  | 'json_parse_failed'
  | 'schema_invalid'
  | 'node_id_missing'
  | 'node_id_duplicate'
  | 'node_id_case_collision'
  | 'edge_field_missing'
  | 'edge_dangling'
  | 'edge_id_duplicate'
  | 'when_invalid'
  | 'label_invalid'
  | 'output_invalid'
  | 'name_invalid'
  | 'workflow_dir_collision'
  | 'settings_invalid'
  | 'handoff_invalid'
  | 'resource_edge_invalid'
  | 'resource_invalid'
  | 'input_invalid'
  | 'trigger_invalid'
  | 'port_name_duplicate'
  | 'port_name_empty'
  | 'port_type_invalid'
  | 'port_name_conflict'
  | 'port_conflict'
  // 编译级
  | 'prompt_empty'
  | 'too_many_nodes'
  | 'no_nodes'
  | 'input_question_empty'
  | 'input_options_empty'
  | 'input_missing'
  | 'resource_empty'
  | 'resource_item_empty'
  | 'resource_unwritable'
  | 'memory_invalid'
  | 'E_BINDING_SOURCE_MISSING'
  | 'E_BINDING_PORT_MISSING'
  | 'E_BINDING_NO_EDGE'
  | 'E_BINDING_TYPE_INCOMPATIBLE'
  | 'E_BINDING_REQUIRED_MISSING'
  // 警告
  | 'loop_without_exit'
  | 'mixed_conditional_edges'
  | 'duplicate_edge'
  | 'shared_output'
  | 'resource_overwritten'
  | 'file_looks_folder'
  | 'mcp_unavailable'
  | 'read_and_update'
  | 'input_default_invalid'
  | 'input_options_placeholder'
  | 'memory_missing'
  | 'memory_misplaced'
  | 'pause_after_goal_conflict'
  | 'pause_after_trigger_overlap'
  | 'executor_mode_ignored'
  | 'unknown_node_type'
  | 'unknown_fields_dropped'
  | 'tags_not_updated'
  | 'choice_unavailable'
  // 提示
  | 'branch_not_exhaustive'
  | 'freeform_when'
  | 'multi_back_edges'
  | 'resource_order'
  | 'resource_unread'
  | 'stray_entry'
  | 'position_filled'
  | 'legacy_structure'
  | 'invalid_template'

export interface ValidationProblem {
  level: ValidationLevel
  code: ValidationCode
  message: string
  /** 归属的节点 id（有归属时）。 */
  node?: string
  /** 归属的边 id（有归属时）。 */
  edge?: string
}

// ─────────────────────────────────────────────────────────────
// 工具线格式（唯一工具 workflow_lite）
// ─────────────────────────────────────────────────────────────

export const TOOL_NAME = 'workflow_lite'

export const ACTIONS = [
  'list',
  'read',
  'check',
  'compile',
  'create',
  'write_node',
  'set_label',
  'delete_node',
  'connect',
  'disconnect',
  'rename_workflow',
  'delete_workflow',
  'save_as_template',
  'configure',
  'write_resource',
  'write_trigger',
  'test_trigger',
  'trigger_queue',
  'runs',
  'resume',
  'state',
  'dispatch',
  'decline',
  'host_info',
  'version',
  'tag',
  'export_workflow',
  'import_workflow',
  'export_skill',
] as const

export type Action = (typeof ACTIONS)[number]

/** 失败码只有五个。 */
export type ErrorCode = 'not_found' | 'invalid_args' | 'blocked' | 'conflict' | 'io_error'

/** 变更摘要条目。 */
export interface ChangedEntry {
  kind: 'workflow' | 'node' | 'edge'
  op: 'add' | 'update' | 'delete' | 'rename'
  id: string
  /** 该条变更的细节（例如被连带删掉的 `edge.id` 清单）。 */
  detail?: Record<string, unknown>
}

/** 非阻塞信息（警告与提示共用一条通道，带 `level` 区分）。 */
export interface ToolWarning {
  level: 'warning' | 'hint'
  code: ValidationCode
  message: string
  nodes?: string[]
  workflows?: string[]
}

export interface ToolError {
  error: {
    code: ErrorCode
    message: string
    /** 结构化补充：跨文件操作的「已改 N / 未改 M」清单、解析错误的行列与片段等。 */
    detail?: Record<string, unknown>
  }
}

// ── 各 action 的返回值 ────────────────────────────────────────

/** 模板条目的状态标记（`list` 用）。 */
export interface TemplateEntry {
  name: string
  invalid?: true
  reason?: string
  /** 节点模板的一句话描述（有才给）。 */
  description?: string
  /** 节点模板选的图标与颜色（有才给）。 */
  icon?: string
  color?: string
}

export interface WorkflowEntry {
  name: string
  workflowId?: string
  nodeCount: number
  /** 那份 JSON 的 mtime（选择器"最近修改"的判据）。 */
  updatedAt: number
  invalid?: true
  reason?: string
  /** 存下的版本数（有才给）。 */
  versions?: number
  /** 图里的触发卡片数（有才给）。 */
  triggers?: number
  /** 开着「记录运行状态」（接续触发要靠它看出什么时候跑完；开着才给）。 */
  runState?: true
  /** 本机给它打的标签（有才给；存在 `tags.json`，不在工作流文件里，见 `shared/tags.ts`）。 */
  tags?: string[]
}

/** 工作流的一个版本（`versions/<图名>/<序号>.json`）。 */
/** 切换版本时触发卡片的开关：恢复成那一版的，或全部关掉。 */
export type VersionSwitches = 'keep' | 'off'

export interface VersionEntry {
  /** 序号：v1、v2……新存的接着现有最大的往上数。 */
  n: number
  /** 存下的时间（毫秒时间戳）。 */
  createdAt: number
  /** 说明；没写是空串。 */
  note: string
  /** 切换到别的版本之前自动存的那份：切到的是哪个版本。 */
  autoBefore?: number
  /** 从来源收到的版本：来源那边的编号（「来源 vN」）。 */
  upstream?: number
  nodeCount: number
  /** 这一版里开着的触发卡片数（没有不给）：切换时问恢复当时的开关还是全部关掉。 */
  switchedOn?: number
  /** 内容和磁盘上现在的工作流一样。 */
  current: boolean
  /** 文件坏了读不出来（只能删）。 */
  invalid?: true
}

export interface ListResult {
  workflows: WorkflowEntry[]
  templates: {
    nodes: TemplateEntry[]
  }
  warnings: ToolWarning[]
}

/** 工具 `list` 里记忆库的一条（加记忆时挑已有的引用）。 */
export interface MemoryIndexEntry {
  id: string
  type: MemoryType
  name: string
  description?: string
  /** 当前存的那份引用了它的工作流。 */
  usedBy: string[]
}

/** `read` 不给 `node` 时索引里的一个步骤——**绝不含 `prompt`**；设了执行者的带上 `preset` / `model`。 */
export interface NodeIndexEntry extends ExecutorChoice {
  id: string
  label?: string
  /** 前置步骤（含回边）的 `id`，按 `id` 码位序。 */
  predecessors: string[]
  /** 它读的资源（资源 id）。 */
  reads?: string[]
  /** 它写的资源（资源 id；`update` = 在原文件上更新）。 */
  writes?: { id: string; update?: true }[]
  /** 交给它的用户输入（输入节点 id）。 */
  inputs?: string[]
}

/** 索引里的一个输入节点（不含占位与说明——那是给填写的人看的）。 */
export interface InputIndexEntry {
  id: string
  question: string
  kind: InputKind
  options?: string[]
  default?: InputAnswer
  required?: true
  other?: true
  /** 回答交给哪些步骤；空 = 交给整个工作流。 */
  readers: string[]
}

/** 索引里的一个资源节点（不含描述——那是给人看的）。 */
export interface ResourceIndexEntry {
  id: string
  label?: string
  items: ResourceItem[]
  /** 写它的步骤 id（`update` = 在原文件上更新）。 */
  writers: { id: string; update?: true }[]
  /** 读它的步骤 id；写读都没有 = 交给整个工作流。 */
  readers: string[]
  /** 记忆卡：引用记忆库里的哪一条（`missing` = 库里没有了）。 */
  memory?: { id: string; type: MemoryType; missing?: true }
  /** 开着画布展示时的设置（和 `write_resource` 的 `display` 同名同义）。 */
  display?: ResourceView
}

export interface ReadIndexResult {
  workflow: string
  /** 工作流目录的绝对路径（`{workflow}` 指的那个目录；触发卡片的脚本、资料文件放这里）。 */
  dir?: string
  viewport: Viewport
  /** 工作流设置（有才给）。 */
  settings?: WorkflowSettings
  nodes: NodeIndexEntry[]
  /** 资源节点（有才给）。 */
  resources?: ResourceIndexEntry[]
  /** 输入节点（有才给），按画布上从上到下的顺序。 */
  inputs?: InputIndexEntry[]
  /** 触发卡片的定义和设置（有才给），带上现在的状态；触发记录等读那张卡片才给。 */
  triggers?: TriggerIndexEntry[]
  /** 本机的触发器 shell（仅在 include 要了 shells 时返回）。 */
  triggerShells?: TriggerShellsResponse
  /** 这个工作流所有触发卡片的触发记录，新的在前（仅在 include 要了 history 时返回）。 */
  triggerHistory?: Record<string, unknown>[]
  /** 阻塞编译的问题（有才给）。 */
  problems?: ValidationProblem[]
  warnings: ToolWarning[]
}

/** `check`：一张图的全部问题，和画布顶栏「检查」同一份；空的就是没有问题。 */
export interface CheckResult {
  workflow: string
  /** 图本身的问题（各级都有）和这台机器上用不上的设置，按级别排：保存级、编译级、警告、提示。 */
  issues: ValidationProblem[]
}

/** 跑命令用的 shell 是哪一类，决定命令怎么交给它。 */
export type ShellFamily = 'cmd' | 'powershell' | 'posix'

export interface ShellChoice {
  /** 程序的完整路径。 */
  path: string
  name: string
  family: ShellFamily
}

/** 触发器的 shell 清单，「跟随默认」实际用的是 fallback。 */
export interface TriggerShellsResponse {
  shells: ShellChoice[]
  system: ShellChoice
  /** Windows 设置为空时自动选的 shell。 */
  automatic?: ShellChoice
  fallback: ShellChoice
}

/** `read` 给了 `node=<id>` 时的单节点详情——这里才有正文。 */
export interface ReadNodeResult {
  workflow: string
  node: WorkflowNode
  /** 该节点的出边（按 `id` 码位序）。 */
  edges: WorkflowEdge[]
  warnings: ToolWarning[]
}

/** 图索引里的一张触发卡片：定义和设置，加上现在的状态（触发器不可用时没有）。 */
export type TriggerIndexEntry = { id: string } & TriggerData & {
    state?: string
    problem?: string
    /** 排着队的有几个。 */
    queued?: number
    /** 连续失败了几次（到 `launch.maxFailures` 自动停用）。 */
    failures?: number
  }

export interface WriteResult {
  changed: ChangedEntry[]
  warnings: ToolWarning[]
}

export interface CompileResult {
  plan: string
  /** **只在 `compile` 里出现**，只装编译级问题。 */
  problems: ValidationProblem[]
  warnings: ToolWarning[]
  planId: PlanId
}

/** 工具的成功返回联合。 */
export type ToolSuccess =
  | { action: 'list'; result: ListResult }
  | { action: 'read'; result: ReadIndexResult | ReadNodeResult }
  | { action: 'compile'; result: CompileResult }
  | { action: 'create'; result: WriteResult }
  | { action: 'write_node'; result: WriteResult }
  | { action: 'set_label'; result: WriteResult }
  | { action: 'delete_node'; result: WriteResult }
  | { action: 'connect'; result: WriteResult }
  | { action: 'disconnect'; result: WriteResult }
  | { action: 'rename_workflow'; result: WriteResult }
  | { action: 'delete_workflow'; result: WriteResult }
  | { action: 'save_as_template'; result: WriteResult }
  | { action: 'configure'; result: WriteResult }
  | { action: 'write_resource'; result: WriteResult }
  | { action: 'write_trigger'; result: WriteResult }
  | { action: 'runs'; result: unknown }
  | { action: 'resume'; result: unknown }

// ─────────────────────────────────────────────────────────────
// 图语义（供编译器与画布共用）
// ─────────────────────────────────────────────────────────────

/** 出边的四种形态。 */
export type EdgeShape =
  /** 只有一条出边 */
  | 'sequence'
  /** 多条出边，**全都**没有 `when` ⇒ 全部都会走 */
  | 'fanout'
  /** 多条出边，**全都**有 `when` ⇒ 只走成立的那一条 */
  | 'branch'
  /** 混用 ⇒ 有歧义，警告 */
  | 'mixed'

/** 一个强连通分量＝一个循环体。 */
export interface CycleGroup {
  /** 该 SCC 内的节点 id，按批次序、同批次按 `id` 码位序。 */
  nodes: string[]
  /** 该 SCC 内的回边 id（SCC 内 DFS 指向栈上祖先的边；自环也算）。 */
  backEdges: string[]
  /** 被环外入边指向的入口节点；没有环外入边时按语义挑最像起点的（见 `graph.ts` 的 `loopStart`）。 */
  entry: string
  /** 环上指向环外的条件边 id ⇒ 有出口；空 ⇒ 循环体没有出口（警告）。 */
  exits: string[]
}

/** 执行批次：一批可并行的节点。 */
export interface ExecutionBatch {
  /** 节点 id，按 `id` 码位序。 */
  nodes: string[]
}
