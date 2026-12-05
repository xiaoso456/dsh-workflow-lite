/**
 * `src/host/hostFs.ts`（工作区目录、Skill 列表与读取）与 `src/host/skillView.ts`（按会话 agent 视角获取 Skill 服务）。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  listHostDir,
  listSkills,
  readSkill,
  type SkillLister,
  type SkillViewer,
} from '../../src/host/hostFs.ts'
import { createSkillViewer } from '../../src/host/skillView.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wl-host-'))
  await mkdir(join(root, 'src'))
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'b.md'), 'b')
  await writeFile(join(root, 'a10.txt'), 'a')
  await writeFile(join(root, 'a2.txt'), 'a')
  await writeFile(join(root, '.env'), 'x')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const slash = (path: string): string => path.replace(/\\/gu, '/')

describe('listHostDir', () => {
  it('列目录：文件夹在前按自然序排，相对路径按 cwd 解析，缺失或非目录返回对应错误码', async () => {
    const listed = await listHostDir({ cwd: root })
    if (!listed.ok) throw new Error(listed.error.message)
    expect(listed.result.path).toBe(slash(root))
    expect(listed.result.entries).toEqual([
      { name: 'docs', dir: true },
      { name: 'src', dir: true },
      { name: '.env', dir: false },
      { name: 'a2.txt', dir: false },
      { name: 'a10.txt', dir: false },
      { name: 'b.md', dir: false },
    ])
    expect(listed.result.places[0]).toEqual({ label: 'workspace', path: slash(root) })

    const inner = await listHostDir({ cwd: root, path: 'src' })
    if (!inner.ok) throw new Error(inner.error.message)
    expect(inner.result.parent).toBe(slash(root))
    expect(inner.result.entries).toEqual([])

    const missing = await listHostDir({ cwd: root, path: 'nope' })
    expect(!missing.ok && missing.error.code).toBe('not_found')
    const notDir = await listHostDir({ cwd: root, path: 'b.md' })
    expect(!notDir.ok && notDir.error.code).toBe('invalid_args')
  })
})

describe('listSkills / readSkill', () => {
  const SCOPE = { preset: 'default' }
  const skill = (name: string, modelInvocable = true, path?: string) => ({
    name,
    description: `说明 ${name}`,
    source: 'user-agents',
    ...(path === undefined ? {} : { path }),
    invocation: { modelInvocable },
  })

  function fixture(scope: object | null = SCOPE) {
    const asked: unknown[] = []
    let released = 0
    const skills: SkillLister = {
      list: async (options) => {
        asked.push(options)
        return [
          skill('pdf', true, 'C:\\Users\\me\\.agents\\skills\\pdf\\SKILL.md'),
          skill('secret', false),
        ]
      },
      get: async (name, options) => {
        asked.push({ name, ...options })
        return name === 'pdf'
          ? {
              ...skill('pdf', true, 'C:\\s\\pdf\\SKILL.md'),
              whenToUse: '要读 PDF 时',
              content: '# PDF',
            }
          : undefined
      },
    }
    const viewer: SkillViewer = async () => ({
      skills,
      ...(scope === null ? {} : { scope }),
      release: async () => {
        released += 1
      },
    })
    return { viewer, asked, released: () => released }
  }

  it('listSkills 仅列模型可用的 Skill、规范化路径并归还作用域，不可用时降级', async () => {
    const { viewer, asked, released } = fixture()
    expect(await listSkills(viewer, { cwd: '/w', session: 's1' })).toEqual({
      available: true,
      skills: [
        {
          name: 'pdf',
          description: '说明 pdf',
          source: 'user-agents',
          path: 'C:/Users/me/.agents/skills/pdf/SKILL.md',
        },
      ],
    })
    expect(asked).toEqual([{ cwd: '/w', scope: SCOPE }])
    expect(released()).toBe(1)
    expect(await listSkills(undefined, { cwd: '/w' })).toEqual({ available: false, skills: [] })
  })

  it('readSkill 返回全文、metadata（空值省去），异常或缺失时同样归还作用域', async () => {
    const { viewer, released } = fixture(null)
    expect(await readSkill(viewer, { name: 'pdf' })).toEqual({
      ok: true,
      result: {
        name: 'pdf',
        description: '说明 pdf',
        source: 'user-agents',
        path: 'C:/s/pdf/SKILL.md',
        whenToUse: '要读 PDF 时',
        content: '# PDF',
      },
    })
    const missing = await readSkill(viewer, { name: 'nope' })
    expect(missing.ok === false && missing.error.code).toBe('not_found')
    expect(released()).toBe(2)

    const meta = { author: 'me', version: 2 }
    const withMeta = await readSkill(
      async () => ({
        skills: {
          list: async () => [],
          get: async () => ({ ...skill('pdf'), metadata: meta, content: '# PDF' }),
        },
      }),
      { name: 'pdf' },
    )
    expect(withMeta.ok && withMeta.result.metadata).toEqual(meta)

    let freed = false
    const broken: SkillViewer = async () => ({
      skills: {
        list: async () => [],
        get: async () => {
          throw new Error('boom')
        },
      },
      release: async () => {
        freed = true
      },
    })
    await expect(readSkill(broken, { name: 'pdf' })).rejects.toThrow('boom')
    expect(freed).toBe(true)
    const off = await readSkill(undefined, { name: 'pdf' })
    expect(off.ok === false && off.error.code).toBe('blocked')
  })
})

describe('createSkillViewer', () => {
  const lister = (label: string): SkillLister =>
    ({
      label,
      list: async () => [],
      get: async () => undefined,
    }) as SkillLister
  const fakeCtx = (services: Record<string, unknown>): Context =>
    ({ get: (name: string) => services[name] }) as unknown as Context

  it('在跑会话取预设 skill 服务；空闲会话借默认作用域并归还；服务/作用域缺失安全降级', async () => {
    const global = lister('global')
    const scoped = lister('preset')
    const agent = { ctx: {} }

    const active = createSkillViewer(
      fakeCtx({
        agents: { get: (id: string) => (id === 's1' ? agent : undefined) },
        agentPresets: {
          serviceFor: (live: unknown, name: string) =>
            live === agent && name === 'skills' ? scoped : undefined,
          acquireScope: async () => {
            throw new Error('unexpected acquire')
          },
        },
      }),
      () => global,
    )
    expect(await active('s1')).toMatchObject({ skills: scoped, scope: agent })

    const key = { preset: 'default' }
    let disposed = 0
    const idle = createSkillViewer(
      fakeCtx({
        agents: { get: () => undefined },
        agentPresets: {
          serviceFor: () => undefined,
          acquireScope: async () => ({
            key,
            [Symbol.asyncDispose]: async () => {
              disposed += 1
            },
          }),
        },
      }),
      () => global,
    )
    const idleView = await idle('cold')
    expect(idleView?.skills).toBe(global)
    expect(idleView?.scope).toBe(key)
    await idleView?.release?.()
    expect(disposed).toBe(1)

    expect(await createSkillViewer(fakeCtx({}), () => undefined)('x')).toBeUndefined()
    expect(
      await createSkillViewer(
        fakeCtx({
          agentPresets: {
            serviceFor: () => undefined,
            acquireScope: async () => {
              throw new Error('broken')
            },
          },
        }),
        () => global,
      )('x'),
    ).toEqual({ skills: global })
  })
})
