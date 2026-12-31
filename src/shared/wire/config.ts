/**
 * dsh-workflow-lite — 线格式：`config/*` 端点形状：工作流中心「设置」页的插件设置。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/wire/config
 */

// ── 插件设置（工作流中心「设置」页）──────────────────────

/** 设置页能改的几项（插件 Config 里给人用的那几个，`routePrefix` 这类接线细节不露）。 */
export const PLUGIN_CONFIG_KEYS = [
  'dataDir',
  'maxNodes',
  'saveDebounceMs',
  'maxResultBytes',
  'installSkill',
  'triggerPort',
  'triggerHost',
  'triggerShell',
  'triggerOutputLines',
  'downloadMirror',
  'sidebarEntry',
  'toolOnDemand',
] as const
export type PluginConfigKey = (typeof PLUGIN_CONFIG_KEYS)[number]

export interface PluginConfigValues {
  dataDir: string
  maxNodes: number
  saveDebounceMs: number
  maxResultBytes: number
  installSkill: boolean
  triggerPort: number
  /** HTTP 触发的监听地址（IPv4）。 */
  triggerHost: string
  /** 轮询、监听默认用的 shell（程序的完整路径）；空串 = 系统的。 */
  triggerShell: string
  /** 轮询、监听最近的输出每张卡片最多留几行。 */
  triggerOutputLines: number
  /** 下载镜像：空串 = 不用；`jsdelivr`；或一个地址前缀（见 `shared/remoteLink.ts`）。 */
  downloadMirror: string
  /** DSH 左侧边栏里有没有「工作流」这一行（插件详情页也能改）。 */
  sidebarEntry: boolean
  /** 会话加载过相关 skill 才带上工具（插件详情页也能改）；关了 `installSkill` 时不起作用。 */
  toolOnDemand: boolean
}

/** 最近的输出每张卡片留几行：能填的范围和缺省。 */
export const OUTPUT_LINES = { min: 20, max: 5000, fallback: 300 } as const

/** 本机一块网卡的 IPv4 地址（设置页列出来给人选监听地址）。 */
export interface ListenInterface {
  /** 网卡名（如 `Wi-Fi`、`eth0`）。 */
  name: string
  address: string
}

/** 要重启 DSH 才生效的几项（装配时定住的）。 */
export const RESTART_CONFIG_KEYS: readonly PluginConfigKey[] = ['dataDir', 'installSkill']

/**
 * `config/get` / `config/set` 的回答。`available: false` = 这个 DSH 没有设置服务，页面只读地显示现值。
 * `defaults` 是去掉用户改动后的值（schema 默认值，或 profile 里更底层给的值），「恢复默认」就回到它。
 */
export interface PluginConfigView {
  available: boolean
  writable: boolean
  revision: number
  values: PluginConfigValues
  defaults: PluginConfigValues
  /** 用户改过的那几项。 */
  overridden: PluginConfigKey[]
  /** 本机各块网卡（不含回环），选监听地址用。 */
  interfaces?: ListenInterface[]
}

/** `config/set`：改几项、把几项恢复默认；`revision` 是读到时的修订号，别人先改了就拒绝。 */
export interface PluginConfigWrite {
  revision: number
  set?: Partial<PluginConfigValues>
  reset?: PluginConfigKey[]
}
