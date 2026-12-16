/**
 * dsh-workflow-lite — 工作流包（`pack/*`）与来源（`remote/*`）两组接口要的依赖，从宿主那份 {@link RpcDeps} 里拼出来。
 *
 * 两组都要：导入时记住来源要用来源那边的依赖，取来源的包又要用包那边的。放在这里，两组互不引用。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/featureDeps
 */

import type { PackDeps } from '../pack/exporter.ts'
import type { RemoteDeps } from '../remote/fetchers.ts'
import { BUILTIN_SOURCES } from '../remote/store.ts'
import { optionalString, type RpcDeps } from './shared.ts'

export function packDeps(deps: RpcDeps): PackDeps {
  return {
    dataDir: deps.dataDir(),
    repository: deps.repository,
    ...(deps.skills === undefined ? {} : { skills: deps.skills }),
    skillsRoot: deps.pack.skillsRoot,
    plugin: deps.pack.plugin,
    ...(deps.pack.validate === undefined ? {} : { validate: deps.pack.validate }),
    ...(deps.pack.mcp === undefined ? {} : { mcp: deps.pack.mcp }),
    catalog: () => deps.sessions.catalog(),
  }
}

/** 来源相关的操作要的东西：取文件用宿主的 `fetch`（测试里换成假的），镜像读活配置。 */
export function remoteDeps(deps: RpcDeps): RemoteDeps {
  return {
    pack: packDeps(deps),
    fetch: deps.fetch ?? ((url, init) => fetch(url, init)),
    mirror: () => deps.config.live().downloadMirror,
    now: () => Date.now(),
    builtins: BUILTIN_SOURCES,
  }
}

/** 请求里看 skill 时站在哪个工作区、哪个会话。 */
export function readScope(input: Record<string, unknown>): { cwd?: string; session?: string } {
  const cwd = optionalString(input, 'cwd')
  const session = optionalString(input, 'session')
  return {
    ...(cwd === undefined ? {} : { cwd }),
    ...(session === undefined ? {} : { session }),
  }
}
