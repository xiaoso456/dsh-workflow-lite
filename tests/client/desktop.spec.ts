import { describe, expect, it, vi } from 'vitest'
import { createDesktop, type DesktopApp, type SessionRemote } from '../../src/client/app/desktop.ts'

const app = (id: string): DesktopApp => ({ id, name: id, default: false, icon: null })

function remoteOf(
  lookup: (path: string) => Promise<{ ok: true; value: readonly DesktopApp[] } | { ok: false }>,
): SessionRemote & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    canOpenWorkspacePath: async () => ({ ok: true, value: true }),
    workspacePathApplications: ({ path }) => {
      calls.push(path)
      return lookup(path)
    },
    openWorkspacePath: async () => ({ ok: true, value: null }),
  }
}

describe('desktop 程序表缓存', () => {
  it('按扩展名（大小写无关）合并在途请求并缓存，无扩展名按完整路径，重连清空旧表', async () => {
    const release: Array<() => void> = []
    const remote = remoteOf(
      (path) =>
        new Promise((resolve) => {
          if (path.endsWith('.txt')) {
            release.push(() => resolve({ ok: true, value: [app('txt')] }))
          } else {
            resolve({ ok: true, value: [app('viewer')] })
          }
        }),
    )
    const desktop = createDesktop()
    desktop.attach(remote)
    const signal = new AbortController().signal

    expect(desktop.cached('C:\\a\\one.PNG')).toBeUndefined()
    await desktop.applications('C:\\a\\one.PNG', signal)
    expect(desktop.cached('/b/two.png')?.[0]?.id).toBe('viewer')
    await desktop.applications('/b/two.png', signal)
    await desktop.applications('/b/three.md', signal)
    expect(remote.calls).toEqual(['C:\\a\\one.PNG', '/b/two.png', '/b/three.md'])

    desktop.warm('/a/1.txt')
    const second = desktop.applications('/a/2.txt', signal)
    expect(remote.calls.filter((p) => p.endsWith('.txt'))).toHaveLength(1)
    release[0]?.()
    expect((await second)?.[0]?.id).toBe('txt')

    await desktop.applications('/a/Makefile', signal)
    expect(desktop.cached('/b/Makefile')).toBeUndefined()

    desktop.attach(remote)
    expect(desktop.cached('/a/x.png')).toBeUndefined()
  })

  it('查询失败不写缓存，下次重新询问', async () => {
    const lookup = vi
      .fn<(path: string) => Promise<{ ok: true; value: readonly DesktopApp[] } | { ok: false }>>()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true, value: [] })
    const desktop = createDesktop()
    desktop.attach(remoteOf(lookup))
    const signal = new AbortController().signal

    expect(await desktop.applications('/a/x.zip', signal)).toBeNull()
    expect(desktop.cached('/a/y.zip')).toBeUndefined()
    await desktop.applications('/a/x.zip', signal)
    expect(desktop.cached('/a/y.zip')).toEqual([])
  })
})
