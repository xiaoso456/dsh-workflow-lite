/**
 * dsh-workflow-lite — 这台 DSH 的 MCP 服务清单长什么样：一项服务、它的连接状态、整份清单。
 *
 * 宿主端从 DSH 读出来（`host/mcp/`）、经 `host/mcpServers` 交给界面；「检查」的规则（`check.ts`）、
 * 界面上的状态显示都只认这份形状，不碰 DSH 的内部结构。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/mcp/catalog
 */

/** 一个 MCP 服务。`source`：从哪看出来——MCP 管理服务、loader 条目，还是已注册工具的 `mcp__<服务>__` 前缀。 */
export interface McpServer {
  name: string
  enabled: boolean
  /** mcp-client 的传输方式（`stdio` / `streamable-http`）；看不出来就不带。 */
  transport?: string
  /** 插件注册的（不在 DSH 的 MCP 配置里）；看不出来就不带。 */
  plugin?: true
  /** 启用的服务眼下连没连上；读不到（早先的 DSH、认不出的状态）就不带。 */
  live?: McpLive
  source: 'manager' | 'loader' | 'tools'
}

/** MCP 服务的连接状态（DSH 的状态名照搬，认得的才列）。 */
export type McpLiveState =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'waiting-credentials'
  | 'failed'
  | 'closed'

/** 连接状态与附带的细节；细节都是有就带、没有不带，界面不靠它们。 */
export interface McpLive {
  state: McpLiveState
  /** 已注册的工具数：数工具名里 `mcp__<服务>__` 开头的。 */
  tools?: number
  /** 重连到第几次、一共几次。 */
  attempt?: number
  maxAttempts?: number
  /** 最近一次连接错误。 */
  error?: string
}

/** 整份清单。 */
export interface McpCatalog {
  servers: McpServer[]
  /** 哪一处都没读到时为假（界面只能手写服务名，「检查」也不按名字提醒）。 */
  available: boolean
  /**
   * 配好的服务都列出来了（含停用的）。只靠工具名兜底、或有一处格式认不出时为假：
   * 选服务时照样列出读到的，但不能说没列出来的就是「没有配」。
   */
  complete: boolean
}
