/**
 * dsh-workflow-lite — 画布看主机：给资源选文件、文件夹、Skill 时列出主机上有什么。
 *
 * 都走 RPC（`host/list`、`host/skills`、`host/skill`）。Skill 清单按「会话 + 工作区」记一份，
 * 一页里只问一次——选 Skill 是顺手的事，不该每点一下都等一趟。看某个 skill 的全文时才去读它。
 * 顺带捎上桌面能力（用系统程序打开 SKILL.md、在文件管理器里显示）、记忆库，以及能选的预设、模型
 * （步骤的执行设置用，和工作流设置读的是同一份清单）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/host
 */

import type {
  HostAgentsResponse,
  HostListResponse,
  HostMcpResponse,
  HostSkillResponse,
  HostSkillsResponse,
} from '../../shared/wire/host.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'
import { agentCatalog } from './agents.ts'
import type { Desktop } from './desktop.ts'
import { type MemoryStore, memoryStore } from './memories.ts'

export interface HostAccess {
  /** 会话的工作区（列目录的起点，相对路径按它解析）；不知道就是 `undefined`。 */
  cwd: string | undefined
  /** 用系统程序打开文件；宿主没有桌面能力时为 `undefined`。 */
  desktop: Desktop | undefined
  /** 列一个目录；不给就是工作区。 */
  list(path?: string): Promise<HostListResponse>
  /** 会话里的 agent 能用的 skill。 */
  skills(): Promise<HostSkillsResponse>
  /** 这个 DSH 配好的 MCP 服务（启用的、停用的都在）。 */
  mcpServers(): Promise<HostMcpResponse>
  /** 读一个 skill 的全文。 */
  skill(name: string): Promise<HostSkillResponse>
  /** 插件的记忆库（记忆卡引用的就是它里面的一条）。 */
  memories: MemoryStore
  /** 能选的预设、模型，以及插件能不能按步骤的执行设置建执行者（同一个会话只问一次）。 */
  agents(): Promise<HostAgentsResponse>
}

const skillCache = new Map<string, Promise<HostSkillsResponse>>()

export function createHostAccess(
  rpc: WorkflowLiteRpc,
  where: { cwd?: string | undefined; session?: string | undefined; desktop?: Desktop | undefined },
): HostAccess {
  const { cwd, session } = where
  const scope = {
    ...(cwd === undefined ? {} : { cwd }),
    ...(session === undefined ? {} : { session }),
  }
  return {
    cwd,
    desktop: where.desktop,
    list: (path) =>
      rpc.call('host/list', {
        ...(path === undefined ? {} : { path }),
        ...(cwd === undefined ? {} : { cwd }),
      }),
    skills: () => {
      const key = `${session ?? ''}\n${cwd ?? ''}`
      let pending = skillCache.get(key)
      if (pending === undefined) {
        pending = rpc.call('host/skills', scope)
        // 失败了不记：下次再点再问。
        pending.catch(() => skillCache.delete(key))
        skillCache.set(key, pending)
      }
      return pending
    },
    skill: (name) => rpc.call('host/skill', { name, ...scope }),
    // 不缓存：服务是会停用、启用的，灰着的状态每次现看。
    mcpServers: () => rpc.call('host/mcpServers', {}),
    memories: memoryStore(rpc),
    agents: () => agentCatalog(rpc, session),
  }
}
