/**
 * dsh-workflow-lite — `workflow_lite` 工具给模型看的那一面：工具说明（`DESCRIPTION`）与参数声明（`PARAMETERS`）。
 *
 * 这两段文字模型逐字读到，改措辞就是改工具的行为；参数的 TypeScript 形状在 `args.ts`，两边要同构。
 * @module @xiaoso/dsh-workflow-lite/host/tool/schema
 */

import { STEP_COLORS, STEP_ICONS } from '../../shared/appearance.ts'
import { FOLDER_ORDER_CHOICES, LOOK_CHOICES, VIEW_SIZE_KEYS } from '../../shared/display.ts'
import { DEFAULT_OUTPUT_ROOT, WORKSPACE_ROOT } from '../../shared/outputPaths.ts'
import { INSTANCE_VAR } from '../../shared/pathVars.ts'
import { NODE_STATUSES, RUN_STATUSES } from '../../shared/runState.ts'
import { SOURCE_KINDS } from '../../shared/trigger.ts'
import {
  ACTIONS,
  EXECUTION_MODES,
  FOLDER_SHOWS,
  GALLERY_LAYOUTS,
  INPUT_KINDS,
  MEMORY_TYPES,
  RESOURCE_KINDS,
  REUSE_POLICIES,
  VIEW_FITS,
  VIEW_FROMS,
} from '../../shared/types.ts'
import { TAG_OPS, VERSION_OPS } from './manageActions.ts'
import { OUTPUT_FILTERS } from './triggerActions.ts'

export const DESCRIPTION = `管理、执行轻量工作流。一张工作流图由步骤、资源、输入、触发卡片和它们之间的线组成。
这里只说每个动作做什么。怎么做见 skill：新建、修改、管理工作流读 workflow-authoring，触发卡片读 workflow-trigger，执行和运行状态读 workflow-run-state。

查看
- list：列出工作流、节点模板、记忆库、各触发卡片的状态。
- read：读图。不给 node 回索引与问题，不含正文；给 node 回那一个节点的全部内容。
- check：列出一张图的全部问题。
- host_info：这台机器上可选的预设、模型、权限、MCP 服务，插件设置，HTTP 触发的端口状态。

执行
- compile：新建一个工作流实例，回执行计划。full=true 只预览，不建实例。
- resume：取一个已有实例的计划和进度。用户点「执行」后发来实例 id 时用它。
- runs：列出工作流实例。
- state：查看或修改实例的运行状态。
- dispatch：按步骤的执行设置建一个子代理做这一步。计划里写了「插件派发」时用。
- decline：回报这次触发不需要执行。

编辑
- create：新建空图。rename_workflow、delete_workflow：改名、删除。
- write_node：写一个步骤；带 input 时写一个输入节点（执行前问用户的问题）。
- write_resource：写一个资源节点（一项或多项文件、文件夹、网址、skill、MCP 服务、文字）；带 memory 时加一张记忆卡。
- set_label：改显示名。delete_node：删节点和它的线。
- connect、disconnect：加线、删线。步骤 → 步骤是先后，步骤 → 资源是写，资源 → 步骤是读，输入 → 步骤是把回答交给它。
- configure：改工作流设置。
- save_as_template：把一个步骤存成节点模板。

触发
- write_trigger：写触发卡片的定义（trigger）、开关和运行设置（local）。
- test_trigger：试一张卡片：跑它的命令，看会不会触发，不发进会话。
- trigger_queue：处理排队中的触发。

管理
- version：存下的版本。tag：工作流的标签。
- export_workflow、import_workflow：导出、导入工作流包。export_skill：导出成 skill。

写入规则（write_node / write_resource / write_trigger / configure / state）
- 节点用 id 指定，不用显示名。
- 没给的字段：新建时用缺省，修改时不动。
- 对象按字段合并，数组整份替换。
- 清除或恢复缺省：对象给 null，文字给空串。`

/**
 * 对象字段也收 `null`（统一规则：对象给 null 恢复缺省）。DSH 按参数声明严格校验，不写成「对象或 null」模型给的 null 到不了插件。
 * 说明挂在外层，两支里不重复。
 */
function orNull<const S extends { type: 'object'; description?: string }>(spec: S) {
  const { description, ...shape } = spec
  return {
    oneOf: [shape, { type: 'null' }] as const,
    ...(description === undefined ? {} : { description }),
  }
}

/** `display`（write_resource 的 resource 里、write_node 的 outputs 每项里）：在画布上展示资源里的一项。 */
const DISPLAY_SHAPE = {
  type: 'object',
  description: '在画布上展示资源里的一项；null = 不展示。',
  additionalProperties: false,
  properties: {
    show: { type: 'boolean', description: 'false = 关掉展示。' },
    size: {
      type: 'string',
      enum: [...VIEW_SIZE_KEYS],
      description: '预设尺寸，缺省 m。',
    },
    width: { type: 'number', description: '展示区宽（画布像素），优先于 size。' },
    height: { type: 'number', description: '展示区高（画布像素），优先于 size。' },
    zoom: { type: 'number', description: '缩放百分比，缺省 100。' },
    fit: {
      type: 'string',
      enum: [...VIEW_FITS],
      description: '图片：完整缩放（缺省）/ 铺满裁边 / 原大。',
    },
    item: { type: 'number', description: '展示第几项（从 0 数），缺省第一个能展示的。' },
    adapt: { type: 'boolean', description: '写它的步骤按卡片适配产出，缺省 true。' },
    look: { type: 'string', enum: [...LOOK_CHOICES], description: '卡片外观，缺省跟随用户设置。' },
    hideTitle: { type: 'boolean', description: '不选中、不悬停时藏起标题。' },
    lines: orNull({
      type: 'object',
      description: '日志、纯文本怎么看。',
      additionalProperties: false,
      properties: {
        from: {
          type: 'string',
          enum: [...VIEW_FROMS],
          description: '从末尾还是开头看，缺省自动。',
        },
        filter: { type: 'string', description: '只显示含这段字的行。' },
        regex: { type: 'boolean', description: 'filter 按正则。' },
        context: { type: 'number', description: '匹配前后各带几行。' },
      },
    }),
    table: orNull({
      type: 'object',
      description: 'CSV / TSV 怎么看。',
      additionalProperties: false,
      properties: {
        from: {
          type: 'string',
          enum: [...VIEW_FROMS],
          description: '从末尾还是开头看，缺省自动。',
        },
        hide: { type: 'array', items: { type: 'string' }, description: '卡片里藏起的列名。' },
        sort: { type: 'string', description: '按哪列排。' },
        desc: { type: 'boolean', description: '从大到小。' },
        bars: { type: 'boolean', description: '数字列画浅条。' },
      },
    }),
    folder: orNull({
      type: 'object',
      description: '文件夹怎么展示。',
      additionalProperties: false,
      properties: {
        show: {
          type: 'string',
          enum: [...FOLDER_SHOWS],
          description: '图片墙或文件列表，缺省有图就排图片墙。',
        },
        layout: { type: 'string', enum: [...GALLERY_LAYOUTS], description: '图片墙的排法。' },
        order: {
          type: 'string',
          enum: [...FOLDER_ORDER_CHOICES],
          description: '排序，缺省 newest。',
        },
        match: { type: 'string', description: '只看名字对得上的，如 *.png。' },
      },
    }),
  },
} as const

const DISPLAY_PARAMETER = orNull(DISPLAY_SHAPE)

/** 去掉各层的 `description`，只留结构：同一份形状第二次出现时用，说明不重复占提示词。 */
function bare<const S>(spec: S): S {
  if (Array.isArray(spec)) return spec.map((entry) => bare(entry)) as S
  if (typeof spec !== 'object' || spec === null) return spec
  return Object.fromEntries(
    Object.entries(spec)
      .filter(([key, value]) => key !== 'description' || typeof value !== 'string')
      .map(([key, value]) => [key, bare(value)]),
  ) as S
}

/** 工具的参数声明（隐式开放对象根；`required` 内联写）。导出供测试直接编译成 JSON Schema 校验。 */
export const PARAMETERS = {
  action: {
    type: 'string',
    enum: [...ACTIONS],
    required: true,
    description: '要做的动作。',
  },
  workflow: { type: 'string', description: '工作流名。' },
  workflow_id: {
    type: 'string',
    description: 'compile：触发消息里给的工作流 ID，代替 workflow。',
  },
  node: {
    type: 'string',
    description: '节点 id。write_resource、write_trigger 不给就是新建；read 不给就是读整张图。',
  },
  content: {
    type: 'string',
    description: 'write_node：步骤的提示词。',
  },
  label: {
    type: 'string',
    description: 'write_node / set_label：显示名，缺省显示 id。',
  },
  output: {
    type: 'string',
    description: 'write_node：产出文件的路径，相对产出根目录。只有一个产出、不带规则时用。',
  },
  outputs: {
    type: 'array',
    description: 'write_node：全部产出文件，代替 output。自动建好资源并连上。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', required: true, description: '路径，相对产出根目录。' },
        rule: {
          type: 'string',
          description: '这份文件的写法要求，存成资源项的 note。',
        },
        display: {
          ...bare(DISPLAY_PARAMETER),
          description: '在画布上展示这个产出，字段同 resource.display。',
        },
      },
    },
  },
  description: {
    type: 'string',
    description: 'write_node：一句话描述，给人看，不进计划。',
  },
  icon: {
    type: 'string',
    enum: ['', ...STEP_ICONS],
    description: 'write_node：卡片图标。',
  },
  color: {
    type: 'string',
    enum: ['', ...STEP_COLORS],
    description: 'write_node：卡片颜色。',
  },
  no_output: {
    type: 'boolean',
    description: 'write_node：true = 这一步不产出文件。',
  },
  pause_after: {
    type: 'boolean',
    description: 'write_node：微停。true = 这一步做完后停下，等用户确认再往下走；false = 取消。',
  },
  from_template: {
    type: 'string',
    description: 'write_node：用这个名字的节点模板填内容，同时给的字段优先。',
  },
  to: {
    type: 'string',
    description:
      'rename_workflow：新图名 / save_as_template：节点模板名（缺省 = 步骤 id）/ tag 的 rename：新标签名。',
  },
  source: { type: 'string', description: 'connect / disconnect：起点的节点 id。' },
  target: { type: 'string', description: 'connect / disconnect：终点的节点 id。' },
  when: {
    type: 'string',
    description:
      'connect / disconnect（步骤 → 步骤）：条件，判定词（pass / fail）或一句自然语言；缺省无条件。',
  },
  handoff: {
    type: 'string',
    enum: ['result', 'none'],
    description:
      'connect（步骤 → 步骤）：result 把上游的执行结果交给下游（缺省）/ none 只管先后。线已存在时只改交接。',
  },
  handoff_note: {
    type: 'string',
    description: 'connect（步骤 → 步骤）：交接说明，下游拿到执行结果后怎么用。',
  },
  update: {
    type: 'boolean',
    description:
      'connect（步骤 → 资源）：true 在原文件上更新 / false 整份写出。缺省：资源还没有步骤写就整份写出，已经有就更新。',
  },
  memory: {
    type: 'object',
    description: 'write_resource：加一张记忆卡，不能同时带 node、resource。',
    additionalProperties: false,
    properties: {
      type: {
        type: 'string',
        enum: [...MEMORY_TYPES],
        description:
          'workflow 整个流程共用 / step 只给一个步骤。缺省：给了 step 就是 step，引用已有的按它的类型。',
      },
      id: {
        type: 'string',
        description: '记忆 id。库里有就引用那一条，没有就用它新建；缺省按工作流名起。',
      },
      step: { type: 'string', description: '步骤记忆给哪一步（步骤 id）。' },
      name: { type: 'string', description: '新建时的名称，缺省用 id。' },
      description: { type: 'string', description: '新建时的一句话描述。' },
    },
  },
  resource: {
    type: 'object',
    description: 'write_resource：资源的内容。',
    additionalProperties: false,
    properties: {
      label: { type: 'string', description: '名字。' },
      description: { type: 'string', description: '一句话描述，给人看，不进计划。' },
      color: {
        type: 'string',
        enum: ['', ...STEP_COLORS],
        description: '卡片颜色，缺省按类型。',
      },
      items: {
        type: 'array',
        description: '全部内容，按顺序。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: {
              type: 'string',
              enum: [...RESOURCE_KINDS],
              required: true,
              description:
                'file、folder 填路径（绝对路径，或相对路径：有步骤写它时相对产出根目录，只被读时相对工作区）/ url 填网址 / skill 填 skill 名 / mcp 填 MCP 服务名（见 host_info）/ text 填一段文字。',
            },
            value: {
              type: 'string',
              required: true,
              description: '内容，按 kind 填。',
            },
            note: {
              type: 'string',
              description: '说明：读的写怎么用，写的写文件的写法要求。text 不用。',
            },
          },
        },
      },
      display: DISPLAY_PARAMETER,
    },
  },
  goal: {
    type: 'string',
    description: 'compile：用户说的本次目标。',
  },
  full: {
    type: 'boolean',
    description: 'compile：true = 预览整份计划，不建实例、不写文件。',
  },
  output_root: {
    type: 'string',
    description: `configure：产出根目录，绝对路径或相对工作区；${INSTANCE_VAR} 是实例 id，${WORKSPACE_ROOT} 是工作区根目录。缺省 ${DEFAULT_OUTPUT_ROOT}。`,
  },
  run_state: {
    type: 'boolean',
    description: 'configure：记录运行状态，缺省关。',
  },
  instance: {
    type: 'string',
    description: 'resume / state / dispatch：实例 id，缺省是本会话当前的实例。',
  },
  status: {
    type: 'string',
    enum: [...RUN_STATUSES],
    description: 'state：整体状态。waiting 是停下等用户；done / failed / cancelled 才算结束。',
  },
  message: {
    type: 'string',
    description: 'dispatch：交接内容；没有就不给。任务描述和汇报要求由插件带上。',
  },
  agent_name: {
    type: 'string',
    description: 'dispatch：子代理名字，缺省由插件起。',
  },
  note: {
    type: 'string',
    description:
      'state：整体的一句说明（waiting 写等什么，failed / cancelled 写原因）/ version 的 save、note：版本说明。',
  },
  nodes: {
    type: 'array',
    description: 'state：要改的步骤，每个步骤一项。时间、轮次、流水由插件补。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', required: true, description: '步骤 id，大小写与图一致。' },
        status: { type: 'string', enum: [...NODE_STATUSES], description: '步骤状态。' },
        summary: { type: 'string', description: '结论，200 字以内。' },
        outputs: {
          type: 'array',
          items: { type: 'string' },
          description: '这一轮实际写出的文件路径。',
        },
        verdict: {
          type: 'string',
          description: '判定，取它出边的条件值之一。有条件出边的步骤 done 时必填。',
        },
        error: { type: 'string', description: '失败原因，failed 时必填。' },
        by: { type: 'string', description: '谁做的：self / subagent / 队员名。' },
      },
    },
  },
  log: { type: 'string', description: 'state：往流水追加一条说明。' },
  input: {
    type: 'object',
    description: 'write_node：输入节点的内容。',
    additionalProperties: false,
    properties: {
      question: { type: 'string', description: '问题，一行；新建时必填。' },
      kind: {
        type: 'string',
        enum: [...INPUT_KINDS],
        description: 'text 一句话（缺省）/ textarea 多行 / choice 单选 / multi 多选。',
      },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: '选项（choice / multi）。',
      },
      default: { type: 'string', description: '默认回答：文字题的文字、单选的一个选项。' },
      defaults: { type: 'array', items: { type: 'string' }, description: '多选的默认选项。' },
      placeholder: { type: 'string', description: '输入框里的灰字，不算回答。' },
      hint: { type: 'string', description: '填写时显示的说明。' },
      required: { type: 'boolean', description: '必填。' },
      other: {
        type: 'boolean',
        description: 'choice / multi：允许用户不选选项、自己填写。',
      },
    },
  },
  answers: {
    type: 'array',
    description: 'compile：对输入节点的回答，每个输入一项；没给的用默认值。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', required: true, description: '输入节点 id。' },
        value: { type: 'string', description: '文字题、单选的回答。' },
        values: { type: 'array', items: { type: 'string' }, description: '多选选中的项。' },
      },
    },
  },
  fire: {
    type: 'string',
    description:
      '触发编号。compile / decline：触发消息里给的那个 / read 触发卡片：看这一次的全文 / trigger_queue 的 cancel：取消哪一次。',
  },
  reason: {
    type: 'string',
    description: 'decline：不需要执行的原因，一句话。',
  },
  trigger: {
    type: 'object',
    description: 'write_trigger：触发卡片的定义。',
    additionalProperties: false,
    properties: {
      label: { type: 'string', description: '名字。' },
      note: {
        type: 'string',
        description: '触发说明，每次触发原样交给执行的模型。',
      },
      condition: {
        type: 'string',
        description: '触发条件，每次先由模型按它判断要不要执行。',
      },
      source: orNull({
        type: 'object',
        description: '触发方式。',
        additionalProperties: false,
        properties: {
          kind: {
            type: 'string',
            enum: [...SOURCE_KINDS],
            description:
              'schedule 定时 / listen 监视程序的输出 / http 收到请求 / after 另一个工作流结束。换类型时旧类型的设置不保留。',
          },
          schedule: orNull({
            type: 'object',
            description: 'schedule：定时规则。',
            additionalProperties: false,
            properties: {
              kind: {
                type: 'string',
                enum: ['daily', 'every', 'cron'],
                description: '规则类型。',
              },
              time: { type: 'string', description: 'daily：HH:MM。' },
              moreTimes: {
                type: 'array',
                items: { type: 'string' },
                description: 'daily：同一天另外的时刻。',
              },
              weekdays: {
                type: 'array',
                items: { type: 'number' },
                description: 'daily：1 = 周一 … 7 = 周日；[] = 每天（缺省）。',
              },
              seconds: { type: 'number', description: 'every：间隔秒数。' },
              expression: { type: 'string', description: 'cron：五段表达式。' },
            },
          }),
          check: orNull({
            type: 'object',
            description: 'schedule：到点先跑一条检查命令，满足才触发；缺省没有。',
            additionalProperties: false,
            properties: {
              command: {
                type: 'string',
                required: true,
                description: '命令；{workflow} 是工作流目录，{workspace} 是会话工作区。',
              },
              when: {
                type: 'string',
                enum: ['every', 'success', 'change'],
                description: '每次成功（缺省）/ 由失败变为成功 / 输出变了时触发。',
              },
            },
          }),
          command: {
            type: 'string',
            description:
              'listen：常驻运行的命令；{workflow} 是工作流目录，{workspace} 是会话工作区。',
          },
          when: {
            type: 'string',
            enum: ['done', 'failed', 'any'],
            description: 'after：成功时（缺省）/ 失败时 / 不论结果。',
          },
          workflow: { type: 'string', description: 'after：等哪个工作流跑完。' },
        },
      }),
      filter: orNull({
        type: 'object',
        description: '过滤（定时检查、listen、http 才有）。',
        additionalProperties: false,
        properties: {
          merge: {
            type: 'number',
            description: '合并窗口（秒），0 = 不合并。缺省：listen、http 是 5，schedule 是 0。',
          },
          dedupe: { type: 'number', description: '去重时长（分钟），缺省 0 = 不去重。' },
          include: {
            type: 'array',
            items: { type: 'string' },
            description: '含其中一个才触发。',
          },
          exclude: {
            type: 'array',
            items: { type: 'string' },
            description: '含其中任何一个就不触发。',
          },
        },
      }),
      launch: orNull({
        type: 'object',
        description: '执行设置。',
        additionalProperties: false,
        properties: {
          session: {
            type: 'string',
            enum: ['new', 'last', 'fixed'],
            description: '发进哪个会话：每次新建（缺省）/ 接着上一次的 / 固定一个。',
          },
          overlap: {
            type: 'string',
            enum: ['skip', 'queue', 'parallel'],
            description: '上次执行未结束时：跳过（缺省）/ 排队 / 同时运行。',
          },
          queueMax: { type: 'number', description: '最多排几个（缺省 10，0 = 不限）。' },
          catchUp: { type: 'boolean', description: '定时：DSH 没开时错过的补一次（缺省不补）。' },
          maxPerHour: { type: 'number', description: '每小时最多几次（缺省 60，0 = 不限）。' },
          maxFailures: {
            type: 'number',
            description: '连续失败几次自动停用（缺省 3，0 = 不停用）。',
          },
          preset: {
            type: 'string',
            description: '新建会话用的 Agent 预设 id（见 host_info），缺省跟随工作流。',
          },
          model: orNull({
            type: 'object',
            description: '新建会话用的模型（id 见 host_info），缺省跟随工作流。',
            additionalProperties: false,
            properties: {
              provider: { type: 'string', required: true, description: '服务商 id。' },
              model: { type: 'string', required: true, description: '模型 id。' },
              effort: { type: 'string', description: '思考强度档位 id，缺省用模型的默认档。' },
            },
          }),
          permission: {
            type: 'string',
            description:
              '新建会话的运行权限 id（见 host_info）。新卡片是完全权限；空串 = 跟随工作流。',
          },
        },
      }),
    },
  },
  local: {
    type: 'object',
    description: 'write_trigger：开关和运行设置。可以不带 trigger，单独改。',
    additionalProperties: false,
    properties: {
      enabled: { type: 'boolean', description: '开关，新卡片是关着的。' },
      workspace: {
        type: 'string',
        description: '会话工作区（绝对路径）：新会话建在这里，命令里的 {workspace} 也是它。',
      },
      shell: {
        type: 'string',
        description:
          '跑命令的 shell，程序的完整路径（read 工作流带 include: ["shells"] 能看到可选的）；缺省跟随插件设置。',
      },
      cwd: {
        type: 'string',
        description:
          '命令在哪个目录里跑：{workspace}/…、{workflow}/… 或绝对路径；缺省是卡片目录 {workflow}/triggers/<卡片 id>。',
      },
      session: {
        type: 'string',
        description: 'launch.session 是 fixed 时发进哪个会话：会话 id，或 current（当前会话）。',
      },
      hook: {
        type: 'string',
        description: 'http：地址的最后一段（字母、数字、中文、- _），缺省用工作流名。',
      },
      token: { type: 'string', description: 'http：令牌，至少 16 位；缺省随机生成。' },
      noToken: { type: 'boolean', description: 'http：true = 不校验令牌。' },
      resetToken: { type: 'boolean', description: 'http：true = 换一个随机的新令牌。' },
    },
  },
  include: {
    type: 'array',
    items: { type: 'string', enum: ['history', 'output', 'queue', 'shells'] },
    description:
      'read 时多带哪些内容。整张图：shells 可用的 shell、history 所有触发卡片的记录；一张触发卡片：history 触发记录、output 最近的命令输出、queue 排着的。',
  },
  limit: { type: 'number', description: 'read：history、output 带几条，缺省 10，最多 50。' },
  workspace: {
    type: 'string',
    description: 'test_trigger：会话工作区（绝对路径），缺省用卡片上的。',
  },
  seconds: { type: 'number', description: 'test_trigger（listen）：跑几秒，缺省 10，最多 60。' },
  poke: {
    type: 'string',
    description:
      'test_trigger（listen）：启动 1 秒后跑这条命令来制造事件，运行环境和卡片的命令相同。',
  },
  body: { type: 'string', description: 'test_trigger（http）：试用的请求体。' },
  queue: {
    type: 'string',
    enum: ['waive', 'clear', 'cancel'],
    description:
      'trigger_queue：waive 视为上次执行已结束，放行下一个 / clear 清空 / cancel 取消一个（带 fire）。',
  },
  all: { type: 'boolean', description: 'runs：true = 列所有会话的实例，缺省只列本会话的。' },
  mode: {
    type: 'string',
    enum: [...EXECUTION_MODES],
    description:
      'configure：执行方式。auto 由主 agent 决定（缺省）/ serial 主 agent 自己依次做 / subagent 派子代理 / team 用 Agent 团队。',
  },
  reuse: {
    type: 'string',
    enum: [...REUSE_POLICIES],
    description:
      'configure：步骤再次执行时交给谁。auto 由主 agent 决定（缺省）/ reuse 交回上次的执行者 / fresh 每次新派。',
  },
  set_goal: {
    type: 'boolean',
    description: 'configure：设定目标，把每次执行设成会话目标；缺省开。',
  },
  preset: {
    type: 'string',
    description:
      'Agent 预设 id（见 host_info）。configure：插件新建会话时用，缺省跟随 DSH / write_node：派出去做这一步的执行者用，缺省跟随主 agent。',
  },
  model: orNull({
    type: 'object',
    description: '模型（id 见 host_info），整组一起写。用处和缺省同 preset。',
    additionalProperties: false,
    properties: {
      provider: { type: 'string', required: true, description: '服务商 id。' },
      model: { type: 'string', required: true, description: '模型 id。' },
      effort: { type: 'string', description: '思考强度档位 id，缺省用模型的默认档。' },
    },
  }),
  permission: {
    type: 'string',
    description: 'configure：插件新建会话的运行权限 id（见 host_info），缺省跟随 DSH。',
  },
  output_filter: {
    type: 'string',
    enum: [...OUTPUT_FILTERS],
    description: 'read 触发卡片的 output 只看哪些：全部（缺省）/ 触发了的 / 没跑成的。',
  },
  output_entry: {
    type: 'number',
    description: 'read 触发卡片：看 output 里某一次（填它的 id）的输出行，最多最后 400 行。',
  },
  op: {
    type: 'string',
    enum: [...new Set([...VERSION_OPS, ...TAG_OPS])],
    description: `version：${VERSION_OPS.join(' / ')}（缺省 list）/ tag：${TAG_OPS.join(' / ')}（缺省 list）。`,
  },
  version: {
    type: 'number',
    description:
      '版本号。version 的 restore、note 必填 / export_skill：导出哪一版，缺省是和现在内容相同的那版。',
  },
  versions: {
    type: 'array',
    items: { type: 'number' },
    description: 'export_workflow：带哪几个版本，缺省是和现在内容相同的那版。',
  },
  trigger_switches: {
    type: 'string',
    enum: ['keep', 'off'],
    description:
      'version 的 restore：触发卡片的开关恢复成那一版的（keep，缺省）/ 全部关掉（off）。',
  },
  tags: {
    type: 'array',
    items: { type: 'string' },
    description: 'tag 的 set：这个工作流的全部标签，[] = 全部去掉。',
  },
  tag: { type: 'string', description: 'tag 的 rename / color / delete：哪个标签。' },
  tag_color: {
    type: 'string',
    enum: ['', ...STEP_COLORS],
    description: 'tag 的 color：标签颜色，空串 = 自动。',
  },
  path: {
    type: 'string',
    description:
      '文件路径，相对会话工作区或绝对路径。export_workflow / export_skill：zip 写到哪，可以是已有的目录，缺省工作区 / import_workflow：包文件。',
  },
  replace: {
    type: 'boolean',
    description: 'export_workflow / export_skill：已经有同名的就覆盖。',
  },
  import: {
    type: 'object',
    description: 'import_workflow：怎么导入。',
    additionalProperties: false,
    properties: {
      apply: { type: 'boolean', description: 'true = 导入，缺省只看包里有什么。' },
      as: {
        type: 'string',
        enum: ['new', 'merge'],
        description: 'new 新建（缺省）/ merge 并入本机同名的工作流。',
      },
      name: { type: 'string', description: 'new：工作流名，缺省用包里的。' },
      skills: {
        type: 'array',
        description: '包里的 skill 怎么处理，缺省都不装。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'skill 名。' },
            action: {
              type: 'string',
              required: true,
              enum: ['install', 'skip', 'overwrite', 'rename'],
              description: '装 / 不装 / 覆盖本机的 / 换名装。',
            },
          },
        },
      },
      memories: {
        type: 'array',
        description: '本机已有同 id 的记忆怎么处理，缺省 copy（包里没带内容的用本机的）。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: '记忆 id。' },
            action: {
              type: 'string',
              required: true,
              enum: ['use', 'copy'],
              description: 'use 用本机的 / copy 另存一份导入的。',
            },
          },
        },
      },
      enable: {
        type: 'array',
        items: { type: 'string' },
        description: '导入后打开哪些触发卡片（id），缺省全关。',
      },
      assets: {
        type: 'string',
        enum: ['package', 'local'],
        description: 'merge：同名的资料文件用包里的还是本机的，缺省 local。',
      },
    },
  },
  skill: {
    type: 'object',
    description: 'export_skill：导出的 skill 的信息。',
    additionalProperties: false,
    properties: {
      name: {
        type: 'string',
        required: true,
        description: 'skill 名（小写字母、数字、- 连接）。',
      },
      description: { type: 'string', required: true, description: '一句话说明它做什么。' },
      when_to_use: { type: 'string', description: '什么时候用它。' },
      install: {
        type: 'boolean',
        description: 'true = 装到 ~/.agents/skills，缺省打成 zip。',
      },
    },
  },
} as const
