import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { SkillViewer } from '../../src/host/hostFs.ts'
import type { PackDeps } from '../../src/host/pack/exporter.ts'
import { applyPack } from '../../src/host/pack/importer.ts'
import { inspectPack } from '../../src/host/pack/inspect.ts'
import { publishPack } from '../../src/host/pack/publisher.ts'
import { classify } from '../../src/host/remote/classify.ts'
import { download, type FetchLike, isUnreachable } from '../../src/host/remote/download.ts'
import { type RemoteDeps, stageEntry } from '../../src/host/remote/fetchers.ts'
import {
  checkOrigins,
  listOrigins,
  recordOrigin,
  relinkOrigin,
  unlinkOrigin,
} from '../../src/host/remote/origins.ts'
import { probeMirrors } from '../../src/host/remote/probe.ts'
import { readLink } from '../../src/host/remote/read.ts'
import {
  addSource,
  listSources,
  refreshSources,
  removeSource,
  saveSource,
} from '../../src/host/remote/sources.ts'
import { applyUpdate, previewUpdate } from '../../src/host/remote/update.ts'
import type { Outcome } from '../../src/host/store/repoResult.ts'
import { createRepository, type Repository } from '../../src/host/store/repository.ts'
import { emptySourceIndex, type SourceEntry, type SourceIndex } from '../../src/shared/source.ts'
import { NODE_TYPE, type WorkflowDocument } from '../../src/shared/types.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-remote-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function expectOk<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
  return outcome.result
}

const noSkills: SkillViewer = async () => ({
  skills: { list: async () => [], get: async () => undefined },
})

interface Side {
  dataDir: string
  repository: Repository
  deps: PackDeps
}

async function side(label: string): Promise<Side> {
  const dataDir = join(root, label, 'data')
  await mkdir(dataDir, { recursive: true })
  const repository = createRepository({ dataDir })
  return {
    dataDir,
    repository,
    deps: {
      dataDir,
      repository,
      skills: noSkills,
      skillsRoot: join(root, label, 'skills'),
      plugin: '9.9.9',
      now: () => Date.UTC(2026, 11, 9),
    },
  }
}

function graph(prompt: string): WorkflowDocument {
  return {
    nodes: [{ id: 'write', type: NODE_TYPE, position: { x: 0, y: 0 }, data: { prompt } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

async function saveVersion(repository: Repository, name: string, prompt: string): Promise<void> {
  expectOk(await repository.save(name, graph(prompt), { baseHash: null }))
  expectOk(await repository.saveVersion(name, prompt))
}

/** 假的网站：`https://example.test/flows/` 下面就是发布的那个文件夹；记下每次请求的地址。 */
function site(folder: string, seen: string[] = []): FetchLike {
  const base = 'https://example.test/flows/'
  return async (url) => {
    seen.push(url)
    if (!url.startsWith(base)) return new Response('nope', { status: 404 })
    const name = decodeURIComponent(url.slice(base.length))
    try {
      const bytes = await readFile(join(folder, name))
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': name.endsWith('.json') ? 'application/json' : 'application/zip',
        },
      })
    } catch {
      return new Response('missing', { status: 404 })
    }
  }
}

const INDEX = 'https://example.test/flows/wflite.json'
/** 测试里的自带来源：没有这个地址，读不到也照样列着。 */
const BUILTIN = 'https://builtin.test/wflite.json'

/** 连不上：Node 的 fetch 把原因放在 cause 里。 */
const refused: FetchLike = async () => {
  throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
}

/** 一直不回，直到被取消。 */
const hang: FetchLike = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')))
  })

describe('下载（download）', () => {
  const body = (text: string, init: ResponseInit = {}): Response =>
    new Response(new TextEncoder().encode(text), init)

  it('镜像取不到时改从原地址取，trace 里记着原因', async () => {
    const seen: string[] = []
    const fetch: FetchLike = async (url) => {
      seen.push(url)
      return url.startsWith('https://gh-proxy.com/') ? body('x', { status: 502 }) : body('{}')
    }
    const url = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
    const got = expectOk(
      await download(url, {
        fetch,
        mirror: 'https://gh-proxy.com/',
        maxBytes: 100,
        timeoutMs: 1000,
      }),
    )
    expect(seen).toEqual([`https://gh-proxy.com/${url}`, url])
    const fell = got.changed ? got.trace.mirror : undefined
    expect(fell !== undefined && 'fellBack' in fell && fell.fellBack).toContain('502')
    expect(fell?.mirror).toBe('gh-proxy.com')
  })

  it('经镜像取到时 trace 写镜像名和实际地址，基准还是原地址', async () => {
    const fetch: FetchLike = async () => body('{}')
    const url = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
    const got = expectOk(
      await download(url, { fetch, mirror: 'jsdelivr', maxBytes: 100, timeoutMs: 1000 }),
    )
    expect(got.changed && got.trace.mirror).toEqual({
      mirror: 'jsDelivr',
      url: 'https://cdn.jsdelivr.net/gh/o/r@main/wflite.json',
    })
    expect(got.changed && got.base).toBe(url)
  })

  it('超过上限、404、304', async () => {
    const big: FetchLike = async () => body('x'.repeat(50))
    const options = { mirror: '', maxBytes: 10, timeoutMs: 1000 }
    const tooBig = await download('https://a.test/x', { ...options, fetch: big })
    expect(!tooBig.ok && tooBig.error.message).toContain('太大')
    const missing = await download('https://a.test/x', {
      ...options,
      fetch: async () => body('', { status: 404 }),
    })
    expect(!missing.ok && missing.error.message).toContain('404')
    const same = expectOk(
      await download('https://a.test/x', {
        ...options,
        etag: '"1"',
        fetch: async () => new Response(null, { status: 304 }),
      }),
    )
    expect(same.changed).toBe(false)
    expect((await download('file:///etc/passwd', { ...options, fetch: big })).ok).toBe(false)
  })

  it('没连通（连不上、超时）带标记和原地址，镜像也没连通时照留；服务器回错不带', async () => {
    const url = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
    const options = { mirror: '', maxBytes: 100, timeoutMs: 1000 }
    const down = await download(url, { ...options, fetch: refused })
    if (down.ok) throw new Error('应当失败')
    expect(down.error.message).toContain('ECONNREFUSED')
    expect(isUnreachable(down.error)).toBe(true)
    expect(down.error.detail).toEqual({ unreachable: true, url })

    const viaMirror = await download(url, { ...options, mirror: 'jsdelivr', fetch: refused })
    expect(!viaMirror.ok && viaMirror.error.detail).toEqual({ unreachable: true, url })

    const slow = await download(url, { ...options, timeoutMs: 20, fetch: hang })
    if (slow.ok) throw new Error('应当超时')
    expect(slow.error.message).toContain('秒')
    expect(isUnreachable(slow.error)).toBe(true)

    const missing = await download(url, {
      ...options,
      fetch: async () => body('', { status: 404 }),
    })
    expect(!missing.ok && isUnreachable(missing.error)).toBe(false)
  })

  it('镜像测速：通的给毫秒数，不通的给原因；不是 GitHub 的地址不测', async () => {
    const seen: string[] = []
    const fetch: FetchLike = async (url, init) => {
      seen.push(url)
      if (url.startsWith('https://gh-proxy.org/')) return body('', { status: 502 })
      if (url.startsWith('https://cdn.jsdelivr.net/')) return refused(url, init)
      return body('{}')
    }
    const probes = await probeMirrors(fetch, 'https://github.com/o/r/tree/main')
    expect(probes.map((item) => [item.mirror, item.ms === null])).toEqual([
      ['https://gh-proxy.com/', false],
      ['https://gh-proxy.org/', true],
      ['jsdelivr', true],
    ])
    expect(probes[1]?.error).toContain('502')
    expect(probes[2]?.error).toContain('ECONNREFUSED')
    expect(seen).toContain(
      'https://gh-proxy.com/https://raw.githubusercontent.com/o/r/main/wflite.json',
    )
    expect(await probeMirrors(fetch, 'https://example.test/wflite.json')).toEqual([])
  })
})

describe('分类（classify）', () => {
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

  it('zip 是包，源清单是清单，网页和别的 JSON 说明原因', () => {
    expect(classify(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]), '').kind).toBe('package')
    const index = classify(
      bytes(JSON.stringify({ format: 1, kind: 'dsh-workflow-lite.source', workflows: [] })),
      'application/json',
    )
    expect(index.kind).toBe('index')
    const page = classify(bytes('<!doctype html><html></html>'), 'text/html')
    expect(page.kind === 'other' && page.message).toContain('网页')
    expect(classify(bytes('{"a":1}'), 'application/json').kind).toBe('other')
  })
})

describe('发布、发现、记住来源、检查与更新', () => {
  /** 作者那边：一张两版的工作流，发布到文件夹（带网址）。 */
  async function author(): Promise<{ from: Side; folder: string }> {
    const from = await side('from')
    expectOk(await from.repository.create('review'))
    await saveVersion(from.repository, 'review', '第一版')
    await saveVersion(from.repository, 'review', '第二版')
    const folder = join(root, 'pub')
    await mkdir(folder, { recursive: true })
    return { from, folder }
  }

  async function publish(from: Side, folder: string, versions: number[]) {
    return expectOk(
      await publishPack(from.deps, {
        name: 'review',
        versions,
        pack: [],
        folder,
        baseUrl: 'https://example.test/flows',
      }),
    )
  }

  function remote(to: Side, folder: string, seen: string[] = []): RemoteDeps {
    return {
      pack: to.deps,
      fetch: site(folder, seen),
      mirror: () => '',
      now: () => 1000,
      builtins: [BUILTIN],
    }
  }

  it('发布到文件夹写包和清单，再发一次只更新这一条', async () => {
    const { from, folder } = await author()
    const first = await publish(from, folder, [1, 2])
    expect(first).toMatchObject({ created: true, entries: 1, version: 2 })
    const index = JSON.parse(await readFile(join(folder, 'wflite.json'), 'utf8'))
    expect(index.workflows[0]).toMatchObject({ id: first.entry, version: 2 })
    expect(index.workflows[0].sha256).toMatch(/^[a-f0-9]{64}$/u)
    const second = await publish(from, folder, [1, 2])
    expect(second).toMatchObject({ created: false, entries: 1 })
  })

  it('读链接、加来源、导入并记住来源，来源更新后检查、预览、切到新版', async () => {
    const { from, folder } = await author()
    const { entry } = await publish(from, folder, [1, 2])
    const to = await side('to')
    const deps = remote(to, folder)

    // 读链接：是清单，列出这一条。
    const read = expectOk(await readLink(deps, INDEX))
    expect(read.kind).toBe('index')
    if (read.kind !== 'index') return
    expect(read.source.entries.map((item) => item.id)).toEqual([entry])
    expect(read.source.added).toBe(false)

    // 加成来源：自带的来源排最前，可以移除（之后不再列出）。
    expectOk(await addSource(deps, INDEX))
    let sources = await listSources(deps)
    expect(sources.map((source) => source.url)).toEqual([BUILTIN, INDEX])
    await removeSource(deps, BUILTIN)
    sources = await listSources(deps)
    expect(sources.map((source) => source.url)).toEqual([INDEX])

    // 从清单取这一条、导入时记住来源。
    const staged = expectOk(await stageEntry(deps, INDEX, entry))
    const preview = expectOk(await inspectPack(to.deps, { token: staged.token }))
    expect(preview.origin).toMatchObject({ url: INDEX, entry, from: 'index' })
    const applied = expectOk(
      await applyPack(to.deps, {
        token: staged.token,
        mode: 'new',
        name: 'review',
        remember: true,
      }),
    )
    expect(applied.origin).toMatchObject({ url: INDEX, entry })
    if (applied.origin === undefined) return
    await recordOrigin(deps, applied.name, applied.origin, applied.latest)
    let origins = await listOrigins(deps)
    expect(origins).toMatchObject([
      { workflow: 'review', received: 2, latest: 2, current: { upstream: 2 } },
    ])
    const versions = expectOk(await to.repository.listVersions('review'))
    expect(versions.map((version) => version.upstream).sort()).toEqual([1, 2])

    // 清单里的这一条对本机是「已导入」。
    sources = await refreshSources(deps)
    expect(sources[0]?.entries[0]?.local).toEqual({ workflow: 'review', received: 2 })

    // 来源没连通：照列上次读到的，标上没连通；再读通了就清掉。
    const offline = await refreshSources({ ...deps, fetch: refused }, INDEX)
    const stale = offline.find((source) => source.url === INDEX)
    expect(stale).toMatchObject({ unreachable: true })
    expect(stale?.error).toContain('ECONNREFUSED')
    expect(stale?.entries).toHaveLength(1)
    const again = (await refreshSources(deps, INDEX)).find((source) => source.url === INDEX)
    expect(again?.unreachable).toBeUndefined()
    expect(again?.error).toBeUndefined()

    // 作者发了第三版：检查出有更新。
    await saveVersion(from.repository, 'review', '第三版')
    await publish(from, folder, [1, 2, 3])
    origins = expectOk(await checkOrigins(deps))
    expect(origins[0]).toMatchObject({ state: 'update', latest: 3 })

    // 预览：只加第三版，现在用的是来源的版本，缺省切过去。
    const update = expectOk(await previewUpdate(deps, { workflow: 'review' }))
    expect(update.versions.filter((row) => row.fresh)).toMatchObject([{ n: 3, upstream: 3 }])
    expect(update).toMatchObject({
      unsaved: false,
      target: { n: 3, upstream: 3 },
      defaultSwitch: true,
      nothing: false,
    })
    const done = expectOk(
      await applyUpdate(deps, { token: update.token, workflow: 'review', switch: true }),
    )
    expect(done).toMatchObject({ added: [3], switched: 3, saved: null })
    origins = await listOrigins(deps)
    expect(origins[0]).toMatchObject({ received: 3, latest: 3, state: 'latest' })
    const current = expectOk(await to.repository.listVersions('review')).find((v) => v.current)
    expect(current?.n).toBe(3)
  })

  it('本机改过（没存）时缺省留在现在这版；选了切就先自动存', async () => {
    const { from, folder } = await author()
    const { entry } = await publish(from, folder, [1, 2])
    const to = await side('to')
    const deps = remote(to, folder)
    const staged = expectOk(await stageEntry(deps, INDEX, entry))
    const applied = expectOk(
      await applyPack(to.deps, {
        token: staged.token,
        mode: 'new',
        name: 'review',
        remember: true,
      }),
    )
    if (applied.origin === undefined) throw new Error('没有记住来源')
    await recordOrigin(deps, applied.name, applied.origin, applied.latest)

    expectOk(await to.repository.save('review', graph('本机改的'), { baseHash: null }))
    await saveVersion(from.repository, 'review', '第三版')
    await publish(from, folder, [1, 2, 3])

    const update = expectOk(await previewUpdate(deps, { workflow: 'review' }))
    expect(update).toMatchObject({ unsaved: true, defaultSwitch: false, autoSave: 4 })
    const stayed = expectOk(
      await applyUpdate(deps, { token: update.token, workflow: 'review', switch: false }),
    )
    expect(stayed).toMatchObject({ added: [3], switched: null, saved: null })
    // 没存的改动原样还在。
    const doc = (await to.repository.load('review')).document
    expect(JSON.stringify(doc)).toContain('本机改的')
  })

  it('换地址、解除关联；来源读不到时标成 broken', async () => {
    const { from, folder } = await author()
    const { entry } = await publish(from, folder, [1, 2])
    const to = await side('to')
    const deps = remote(to, folder)
    const staged = expectOk(await stageEntry(deps, INDEX, entry))
    const applied = expectOk(
      await applyPack(to.deps, {
        token: staged.token,
        mode: 'new',
        name: 'review',
        remember: true,
      }),
    )
    if (applied.origin === undefined) throw new Error('没有记住来源')
    await recordOrigin(deps, applied.name, applied.origin, applied.latest)

    const broken = { ...deps, fetch: (async () => new Response('', { status: 404 })) as FetchLike }
    const checked = expectOk(await checkOrigins(broken))
    expect(checked[0]).toMatchObject({ state: 'broken' })
    expect(checked[0]?.error).toContain('404')
    expect(checked[0]?.unreachable).toBeUndefined()

    // 没连通的记下来（界面据此建议镜像）；再查通了就清掉。
    const offline = expectOk(await checkOrigins({ ...deps, fetch: refused }))
    expect(offline[0]).toMatchObject({ state: 'broken', unreachable: true })
    expect((await listOrigins(deps))[0]?.unreachable).toBe(true)
    const back = expectOk(await checkOrigins(deps))
    expect(back[0]?.unreachable).toBeUndefined()
    expect(back[0]?.error).toBeUndefined()

    const moved = expectOk(await relinkOrigin(deps, 'review', INDEX))
    expect(moved.url).toBe(INDEX)
    expectOk(await unlinkOrigin(deps, 'review'))
    expect(await listOrigins(deps)).toEqual([])
  })

  it('只查一张时回的也是整张记录，没查的那张照原样', async () => {
    const { from, folder } = await author()
    const { entry } = await publish(from, folder, [1, 2])
    const to = await side('to')
    const deps = remote(to, folder)
    for (const name of ['review', 'review-copy']) {
      const staged = expectOk(await stageEntry(deps, INDEX, entry))
      const applied = expectOk(
        await applyPack(to.deps, { token: staged.token, mode: 'new', name, remember: true }),
      )
      if (applied.origin === undefined) throw new Error('没有记住来源')
      await recordOrigin(deps, applied.name, applied.origin, applied.latest)
    }
    const before = (await listOrigins(deps)).find((view) => view.workflow === 'review-copy')
    await saveVersion(from.repository, 'review', '第三版')
    await publish(from, folder, [1, 2, 3])
    const checked = expectOk(await checkOrigins(deps, 'review'))
    expect(checked.map((view) => view.workflow)).toEqual(['review', 'review-copy'])
    expect(checked[0]).toMatchObject({ state: 'update', latest: 3 })
    expect(checked[1]).toEqual(before)
  })
})

describe('记下上次和镜像的关系', () => {
  const GH = 'https://raw.githubusercontent.com/o/r/main/wflite.json'
  const VIA = `https://gh-proxy.org/${GH}`
  const index = JSON.stringify({
    format: 1,
    kind: 'dsh-workflow-lite.source',
    name: '测试源',
    description: '',
    workflows: [
      {
        id: 'e1',
        name: 'review',
        description: '',
        tags: [],
        version: 2,
        updatedAt: '',
        url: 'review.wflite.zip',
      },
    ],
  })
  /** 镜像那边按 `mirrorUp` 通或回 502，原地址总是通的。 */
  function served(mirrorUp: boolean): FetchLike {
    return async (url) =>
      url.startsWith('https://gh-proxy.org/') && !mirrorUp
        ? new Response('', { status: 502 })
        : new Response(index, { headers: { 'content-type': 'application/json' } })
  }
  function remoteVia(to: Side, fetch: FetchLike, mirror: string): RemoteDeps {
    return { pack: to.deps, fetch, mirror: () => mirror, now: () => 1000, builtins: [] }
  }
  const mirrorOf = async (deps: RemoteDeps) =>
    (await listSources(deps)).find((source) => source.url === GH)?.mirror

  it('来源：经镜像取到记镜像和实际地址；镜像没取到记原因；直连或没读到就去掉', async () => {
    const to = await side('to')
    const on = remoteVia(to, served(true), 'https://gh-proxy.org/')
    expectOk(await addSource(on, GH))
    expect(await mirrorOf(on)).toEqual({ mirror: 'gh-proxy.org', url: VIA })

    await refreshSources(remoteVia(to, served(false), 'https://gh-proxy.org/'), GH)
    const fell = await mirrorOf(on)
    expect(fell !== undefined && 'fellBack' in fell && fell.fellBack).toContain('502')

    await refreshSources(remoteVia(to, served(true), ''), GH)
    expect(await mirrorOf(on)).toBeUndefined()

    await refreshSources(on, GH)
    expect(await mirrorOf(on)).toEqual({ mirror: 'gh-proxy.org', url: VIA })
    await refreshSources(remoteVia(to, refused, 'https://gh-proxy.org/'), GH)
    expect(await mirrorOf(on)).toBeUndefined()
  })

  it('记住的来源：检查时一样记下，直连后去掉', async () => {
    const to = await side('to')
    expectOk(await to.repository.create('review'))
    const on = remoteVia(to, served(true), 'https://gh-proxy.org/')
    await recordOrigin(on, 'review', { url: GH, entry: 'e1' }, 1)
    const checked = expectOk(await checkOrigins(on))
    expect(checked[0]).toMatchObject({
      state: 'update',
      latest: 2,
      mirror: { mirror: 'gh-proxy.org', url: VIA },
    })
    const direct = expectOk(await checkOrigins(remoteVia(to, served(true), '')))
    expect(direct[0]?.mirror).toBeUndefined()
  })
})

describe('自己做的来源', () => {
  const entry = (id: string, patch: Partial<SourceEntry> = {}): SourceEntry => ({
    id,
    name: `流程 ${id}`,
    description: '',
    tags: [],
    version: 1,
    updatedAt: '2026-12-22T08:00:00.000Z',
    url: `${id}.wflite.zip`,
    ...patch,
  })
  const index = (...workflows: SourceEntry[]): SourceIndex => ({
    ...emptySourceIndex('我的来源'),
    workflows,
  })
  const here = (file: string): Promise<boolean> =>
    access(file).then(
      () => true,
      () => false,
    )

  async function maker(now = () => 1000): Promise<{ me: Side; deps: RemoteDeps }> {
    const me = await side('me')
    return {
      me,
      deps: { pack: me.deps, fetch: refused, mirror: () => '', now, builtins: [] },
    }
  }
  const save = async (deps: RemoteDeps, url: string | undefined, raw: unknown) => {
    const source = expectOk(await saveSource(deps, url, raw))
    if (source.file === undefined) throw new Error('自己做的来源应带文件路径')
    return { ...source, file: source.file }
  }

  it('存好就在来源列表里，文件原样；再做一个是另一个，互不影响', async () => {
    const { deps } = await maker()
    const first = await save(deps, undefined, index(entry('a')))
    const second = await save(deps, undefined, { ...index(entry('b')), name: '另一个' })
    expect(first.url).not.toBe(second.url)
    expect((await listSources(deps)).map((source) => source.name)).toEqual(['我的来源', '另一个'])
    expect(JSON.parse(await readFile(first.file, 'utf8'))).toEqual(index(entry('a')))
  })

  it('改的是那一个；手改过文件，重读就跟上', async () => {
    const { deps } = await maker()
    const made = await save(deps, undefined, index(entry('a')))
    await save(deps, made.url, { ...index(entry('a'), entry('b')), name: '改了名' })
    let list = await listSources(deps)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: '改了名', url: made.url })
    await writeFile(made.file, JSON.stringify(index(entry('c'))))
    list = await refreshSources(deps, made.url)
    expect(list[0]?.entries.map((item) => item.id)).toEqual(['c'])
  })

  it('没填好的整份不写；手改坏的不覆盖；不是自己做的、移除过的不能存', async () => {
    const { deps } = await maker()
    expect((await saveSource(deps, undefined, index(entry('a', { url: '' })))).ok).toBe(false)
    expect(await listSources(deps)).toEqual([])
    const made = await save(deps, undefined, index(entry('a')))
    await writeFile(made.file, '{ 手改坏了')
    expect((await saveSource(deps, made.url, index(entry('b')))).ok).toBe(false)
    expect(await readFile(made.file, 'utf8')).toBe('{ 手改坏了')
    expect((await refreshSources(deps))[0]?.error).toContain('wflite.json')
    for (const url of [
      'https://a.example/wflite.json',
      'local:../../etc',
      'local:0123456789abcdef',
    ])
      expect((await saveSource(deps, url, index())).ok).toBe(false)
  })

  it('移除时删掉清单；文件夹里还放着别的就留着文件夹', async () => {
    const { deps } = await maker()
    const empty = await save(deps, undefined, index(entry('a')))
    const kept = await save(deps, undefined, index(entry('b')))
    const pack = join(dirname(kept.file), 'b.wflite.zip')
    await writeFile(pack, 'x')
    await removeSource(deps, empty.url)
    await removeSource(deps, kept.url)
    expect(await listSources(deps)).toEqual([])
    expect(await here(dirname(empty.file))).toBe(false)
    expect(await here(kept.file)).toBe(false)
    expect(await here(pack)).toBe(true)
  })

  it('列的是本机的工作流就认出来；包从它的文件夹里取，不许跑到外面', async () => {
    const { me, deps } = await maker()
    expectOk(await me.repository.create('review'))
    await saveVersion(me.repository, 'review', '第一版')
    const own = me.repository.workflowByName('review')?.id ?? ''
    const url = '评审 1%25.wflite.zip'
    const made = await save(
      deps,
      undefined,
      index(entry(own, { url }), entry('x', { url: '../x.zip' })),
    )
    expect(made.entries[0]).toMatchObject({
      href: url,
      local: { workflow: 'review', received: 1, own: true },
    })
    expect(made.entries[1]?.local).toBeUndefined()

    const missing = await stageEntry(deps, made.url, own)
    expect(missing.ok ? '' : missing.error.message).toContain('评审 1%.wflite.zip')
    expect((await stageEntry(deps, made.url, 'x')).ok).toBe(false)

    const pub = join(root, 'pub')
    await mkdir(pub, { recursive: true })
    const published = expectOk(
      await publishPack(me.deps, { name: 'review', versions: [1], pack: [], folder: pub }),
    )
    const file = JSON.parse(await readFile(join(pub, 'wflite.json'), 'utf8')).workflows[0].url
    expect(published.entries).toBe(1)
    await copyFile(
      join(pub, decodeURIComponent(file)),
      join(dirname(made.file), '评审 1%.wflite.zip'),
    )
    const staged = expectOk(await stageEntry(deps, made.url, own))
    expect(expectOk(await inspectPack(me.deps, { token: staged.token })).origin).toMatchObject({
      url: made.url,
      entry: own,
    })
  })

  it('重读到一半时存过、移除过的，不被先读到的盖回去', async () => {
    let clock = 1000
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { deps } = await maker(() => clock)
    const slow: RemoteDeps = {
      ...deps,
      builtins: [BUILTIN],
      fetch: async () => {
        await gate
        return new Response('missing', { status: 404 })
      },
    }
    const kept = await save(slow, undefined, index(entry('a')))
    const dropped = await save(slow, undefined, index(entry('b')))
    clock = 2000
    const reading = refreshSources(slow)
    // 让两份清单都读完，只剩慢的那个。
    await new Promise((resolve) => setTimeout(resolve, 30))
    clock = 3000
    await save(slow, kept.url, { ...index(entry('a')), name: '刚存的' })
    await removeSource(slow, dropped.url)
    release()
    expect((await reading).filter((source) => source.builtin !== true)).toMatchObject([
      { name: '刚存的' },
    ])
  })
})
