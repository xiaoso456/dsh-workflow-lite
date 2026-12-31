/** 用真的 cordis 装插件，宿主服务给假的：启动时数据目录出错，插件要照常在，好了之后自己恢复。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { WorkflowLiteSettings } from '../../src/host/config.ts'
import { workflowFile } from '../../src/host/store/paths.ts'
import { apply, inject, name } from '../../src/index.ts'
import {
  endpointName,
  routePath,
  WORKFLOW_LITE_ENDPOINTS,
  type WorkflowLiteEndpoint,
} from '../../src/shared/wire.ts'

interface Route {
  path: string
  fetch: (request: Request) => Promise<Response>
}
interface Tool {
  execute: (args: unknown, exec?: unknown) => Promise<unknown>
}

let root: string
let routes: Map<string, Route>
let tools: Tool[]
let stop: () => Promise<unknown>

function settings(dataDir: string): WorkflowLiteSettings {
  const values = {
    dataDir,
    maxNodes: 200,
    saveDebounceMs: 400,
    maxResultBytes: 262_144,
    installSkill: true,
    triggerPort: 0,
    triggerHost: '127.0.0.1',
    triggerShell: '',
    triggerOutputLines: 200,
    downloadMirror: '',
    sidebarEntry: true,
    toolOnDemand: true,
  }
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { get: () => value }]),
  ) as unknown as WorkflowLiteSettings
}

async function call(endpoint: WorkflowLiteEndpoint): Promise<unknown> {
  const path = routePath(endpoint)
  const route = routes.get(path)
  if (route === undefined) throw new Error(`HTTP 404: ${path}`)
  const response = await route.fetch(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'client-request',
        rpcId: crypto.randomUUID(),
        method: endpointName(endpoint),
        payload: {},
      }),
    }),
  )
  return ((await response.json()) as { result: unknown }).result
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'workflow-startup-'))
  routes = new Map()
  tools = []
  const ctx = new Context()
  const provide = (service: string, value: unknown): void => {
    ctx.provide(service as never)
    ctx.set(service as never, value as never)
  }
  provide('tools', {
    include: (source: { getAll: () => Tool[] }) => {
      tools.push(...source.getAll())
      return () => {}
    },
  })
  provide('connection', {
    fetch: {
      register: (route: Route) => {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
  })
  const config = settings(root)
  await mkdir(join(root, 'workflows'))
  await writeFile(
    workflowFile(root, '日报'),
    JSON.stringify({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }),
  )
  // 一份坏的升级记录：启动时的升级每次都会失败，直到它没了。
  await writeFile(join(root, '.migration-workflow-id.json'), '"坏的"')
  const fiber = ctx.plugin({ name, inject, apply: (inner: Context) => apply(inner, config) })
  await fiber.await()
  stop = () => Promise.resolve(fiber.dispose())
})

afterEach(async () => {
  await stop()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

it('旧数据升级失败时路由和工具都在、说得出原因、不碰旧图；原因没了不用重启就恢复', async () => {
  expect(routes.size).toBe(WORKFLOW_LITE_ENDPOINTS.length)
  expect(tools).toHaveLength(1)
  const before = await readFile(workflowFile(root, '日报'), 'utf8')
  const broken = { code: 'io_error', message: expect.stringContaining('工作流迁移记录无效') }
  expect(await call('graph/list')).toMatchObject({ ok: false, error: broken })
  expect(await tools[0]?.execute({ action: 'list' })).toMatchObject({ error: broken })
  // 设置页不受影响：数据目录有问题时要能去改它。
  expect(await call('config/get')).toMatchObject({ ok: true })
  expect(await readFile(workflowFile(root, '日报'), 'utf8')).toBe(before)

  await rm(join(root, '.migration-workflow-id.json'))
  expect(await call('graph/list')).toMatchObject({
    ok: true,
    value: { workflows: [{ name: '日报', workflowId: expect.any(String) }] },
  })
  expect(await tools[0]?.execute({ action: 'list' })).toMatchObject({
    workflows: [{ name: '日报' }],
  })
})
