/**
 * 从链接导入、来源（「发现」页）、记住来源后的检查与更新、导出的「导出方式」：真浏览器里走一遍，结论以 RPC / 磁盘为准。
 *
 * 自备一次性实例（shots 环境）和一个本机 HTTP 服务：
 * - `/` 当「网上的文件夹」：作者那边用一份单独的仓库「发布到文件夹」，浏览器这边从这个地址发现、导入，作者再发版后检查、更新；
 * - `/broken/…` 一律 500，当读不到的来源；
 * - `/mirror/<原地址>` 当下载镜像：GitHub 的地址经它取，取的还是那个文件夹里的文件。
 * 要一个带 DevTools 端口的 Chrome（`node tests/lib/cdp-chrome-launch.mjs 9222`）；改了前端先 `pnpm run build`。
 *
 * usage: node --experimental-strip-types tests/cdp-remote.mjs
 */

import { mkdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publishPack } from '../src/host/pack/publisher.ts'
import { BUILTIN_SOURCES } from '../src/host/remote/store.ts'
import { createRepository } from '../src/host/store/repository.ts'
import { saveGraph, sleep } from './lib/big-canvas.mjs'
import { bootToCanvas, screenshot, setReactInput } from './lib/canvas-harness.mjs'
import { openPage, waitFor } from './lib/cdp-session.mjs'
import { rpc } from './lib/web-session.mjs'
import { installShotsCookie, SHOTS_SESSION_TITLE, startShotsEnv } from './support/shots-env.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const SCRATCH = join(HERE, 'runs', 'cdp-remote')
const PUB = join(SCRATCH, 'pub')
const FLOW = 'remote-flow'
const SHOT = (name) => `cdp-remote/${name}.png`
/** 镜像那一步用的 GitHub 地址（实际经本机的「镜像」取，不联网）。 */
const GITHUB_DIR = 'https://raw.githubusercontent.com/demo/flows/main/'

let step = 0
function check(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function pass(message) {
  step += 1
  console.log(`  ${String(step).padStart(2)} ${message}`)
}

const exists = (testId) => `document.querySelector('[data-testid="${testId}"]') !== null`
const gone = (testId) => `document.querySelector('[data-testid="${testId}"]') === null`
const click = (selector) =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return false; el.click(); return true; })()`
const clickId = (testId) => click(`[data-testid="${testId}"]`)
const textOf = (testId) => `document.querySelector('[data-testid="${testId}"]')?.textContent ?? ''`
const checked = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.getAttribute('aria-checked') === 'true'`
const disabled = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.disabled === true`
const enabled = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.disabled === false`

function graph(prompt) {
  return {
    nodes: [{ id: 'write', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}

// ── 作者那边：一份单独的仓库，发布到 PUB ──
const authorDir = join(SCRATCH, 'author')
await rm(SCRATCH, { recursive: true, force: true })
await mkdir(authorDir, { recursive: true })
await mkdir(PUB, { recursive: true })
const author = createRepository({ dataDir: authorDir })
const authorDeps = {
  dataDir: authorDir,
  repository: author,
  skillsRoot: join(SCRATCH, 'author-skills'),
  plugin: '0.0.0',
  now: () => Date.now(),
}
async function authorVersion(prompt) {
  const saved = await author.save(FLOW, graph(prompt), { baseHash: null })
  if (!saved.ok) throw new Error(saved.error.message)
  const version = await author.saveVersion(FLOW, prompt)
  if (!version.ok) throw new Error(version.error.message)
}

// ── 本机 HTTP 服务：文件夹、读不到的来源、镜像 ──
/** 经镜像取过的地址（看镜像真的被用上）。 */
const mirrored = []
const server = createServer(async (request, response) => {
  const path = decodeURIComponent((request.url ?? '/').split('?')[0])
  if (path.startsWith('/broken/')) {
    response.writeHead(500)
    response.end('down')
    return
  }
  let name = path.replace(/^\//u, '')
  if (path.startsWith('/mirror/')) {
    const original = path.slice('/mirror/'.length)
    mirrored.push(original)
    if (!original.startsWith(GITHUB_DIR)) {
      response.writeHead(404)
      response.end('not mirrored')
      return
    }
    name = original.slice(GITHUB_DIR.length)
  }
  try {
    const bytes = await readFile(join(PUB, name))
    response.writeHead(200, {
      'content-type': name.endsWith('.json') ? 'application/json' : 'application/zip',
    })
    response.end(bytes)
  } catch {
    response.writeHead(404)
    response.end('missing')
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const BASE = `http://127.0.0.1:${server.address().port}/`
const INDEX = `${BASE}wflite.json`

async function publish(versions) {
  const out = await publishPack(authorDeps, {
    name: FLOW,
    versions,
    pack: [],
    folder: PUB,
    baseUrl: BASE,
    sourceName: '本机测试来源',
  })
  if (!out.ok) throw new Error(out.error.message)
  return out.result
}

if (!(await author.create(FLOW)).ok) throw new Error('作者那边建不了工作流')
await authorVersion('第一版：读资料')
await authorVersion('第二版：读资料并总结')
const published = await publish([1, 2])

// 本机 HTTP 服务不走代理。
process.env.NO_PROXY = ['127.0.0.1', 'localhost', process.env.NO_PROXY].filter(Boolean).join(',')
process.env.no_proxy = process.env.NO_PROXY

const env = await startShotsEnv({
  dataDir: join(SCRATCH, 'data'),
  workspaceDir: join(SCRATCH, 'ws'),
  home: join(SCRATCH, 'home'),
})

/** 本机这张的当前版本（`current` 那一条）。 */
async function currentVersion() {
  const listed = await rpc('graph/versions', { name: FLOW })
  return { list: listed.versions, current: listed.versions.find((version) => version.current) }
}

async function setMirror(value) {
  const config = await rpc('config/get', {})
  await rpc('config/set', {
    revision: config.revision,
    ...(value === '' ? { reset: ['downloadMirror'] } : { set: { downloadMirror: value } }),
  })
}

let session
try {
  session = await openPage()
  await session.send('Network.clearBrowserCookies').catch(() => {})
  await installShotsCookie(session, env.base, env.cookie)
  // 自带的来源要联网：有的话先移除，只看本机的。
  for (const url of BUILTIN_SOURCES) await rpc('remote/sourceRemove', { url })
  await saveGraph('canvas-anchor', graph('占位'))
  await bootToCanvas(session, 'canvas-anchor', {
    width: 1440,
    height: 900,
    sessionTitle: SHOTS_SESSION_TITLE,
  })

  // ── 发现：添加来源、看到这条 ──
  await session.evaluate(clickId('wl-hub-open'))
  await waitFor(session, exists('wl-hub-discover'))
  await session.evaluate(clickId('wl-hub-discover'))
  await waitFor(session, exists('wl-discover'))
  // 「添加」是收来源和工作流的唯一入口：长条（能选文件）、能读的东西。
  await waitFor(session, exists('wl-disc-add-open'))
  await session.evaluate(clickId('wl-disc-add-open'))
  await waitFor(session, exists('wl-disc-add-input'))
  check(await session.evaluate(exists('wl-disc-kinds')), '「添加」时应列出能读的东西')
  check(
    await session.evaluate(
      `document.querySelector('[data-testid="wl-disc-add-pane"] [data-testid="wl-pack-pick"]') !== null`,
    ),
    '「添加」应能选文件',
  )
  check(!(await session.evaluate(exists('wl-hub-wf-import'))), '「工作流」页不该再有导入')
  await screenshot(session, SHOT('discover-add'))
  await setReactInput(session, '[data-testid="wl-disc-add-input"]', INDEX)
  await session.evaluate(clickId('wl-disc-add-read'))
  await waitFor(session, exists(`wl-src-import-${published.entry}`), { timeoutMs: 20_000 })
  check(!(await session.evaluate(exists('wl-disc-add-pane'))), '加好之后右栏应换成这个来源')
  const title = await session.evaluate(textOf('wl-disc-title'))
  check(title === '本机测试来源', `来源名应是「本机测试来源」，实得 ${title}`)
  pass('「发现」里添加来源后列出其中的工作流')
  await screenshot(session, SHOT('discover'))

  // ── 读不到的地址：加不进来，原因写在输入框下面 ──
  await session.evaluate(clickId('wl-disc-add-open'))
  await waitFor(session, exists('wl-disc-add-input'))
  await setReactInput(session, '[data-testid="wl-disc-add-input"]', `${BASE}broken/wflite.json`)
  await session.evaluate(clickId('wl-disc-add-read'))
  await waitFor(session, exists('wl-disc-add-error'), { timeoutMs: 20_000 })
  const addError = await session.evaluate(textOf('wl-disc-add-error'))
  check(addError.includes('500'), `读不到的来源应说出原因（500），实得 ${addError}`)
  const sources = await rpc('remote/sources', {})
  check(sources.sources.length === 1, '读不到的来源不该加进来')
  pass('读不到的地址加不进来，输入框下面写着原因')
  await screenshot(session, SHOT('discover-broken'))
  await setReactInput(session, '[data-testid="wl-disc-add-input"]', '')
  await session.evaluate(clickId('wl-disc-add-back'))
  await waitFor(session, exists(`wl-src-import-${published.entry}`))

  // ── 导入（记住来源默认勾着） ──
  await session.evaluate(clickId(`wl-src-import-${published.entry}`))
  await waitFor(session, exists('wl-disc-import'), { timeoutMs: 20_000 })
  check(
    await session.evaluate(
      `document.querySelector('[data-testid="wl-pack-remember"] input')?.checked === true`,
    ),
    '导入预览里「记住来源」应默认勾着',
  )
  pass('点「导入」在右栏出导入预览，「记住来源」默认勾着')
  await screenshot(session, SHOT('discover-preview'))
  // 预览时标题右边是「返回来源」（检查、移除收起），点了回到清单，再点「导入」照样能进。
  check(!(await session.evaluate(exists('wl-disc-check'))), '预览时标题右边不该还是「检查」')
  await session.evaluate(clickId('wl-disc-import-back'))
  await waitFor(session, exists(`wl-src-import-${published.entry}`))
  check(!(await session.evaluate(exists('wl-disc-import'))), '点「返回来源」后预览应收起')
  check(await session.evaluate(exists('wl-disc-check')), '回到清单后标题右边应是「检查」')
  await session.evaluate(clickId(`wl-src-import-${published.entry}`))
  await waitFor(session, exists('wl-disc-import'), { timeoutMs: 20_000 })
  pass('预览时标题右边「返回来源」回到清单，再点「导入」重新进预览')
  await waitFor(session, enabled('wl-pack-do-import'))
  await session.evaluate(clickId('wl-pack-do-import'))
  await waitFor(session, exists('wl-pack-confirm-pop'))
  await sleep(300)
  await session.evaluate(clickId('wl-pack-confirm'))
  await waitFor(session, exists('wl-disc-notice'), { timeoutMs: 20_000 })
  const origins = await rpc('remote/origins', {})
  check(
    origins.origins.length === 1 && origins.origins[0].received === 2,
    `导入后应记住来源、收过 v2，实得 ${JSON.stringify(origins.origins)}`,
  )
  await waitFor(session, exists(`wl-src-imported-${published.entry}`))
  pass('导入后记住了来源，清单里这一条标「已导入」')

  // ── 已导入 → 工作流页选中它，来源一栏「已有最新版」 ──
  await session.evaluate(clickId(`wl-src-imported-${published.entry}`))
  await waitFor(session, exists('wl-origin'), { timeoutMs: 20_000 })
  await waitFor(
    session,
    `${JSON.stringify('已有最新版')} === (document.querySelector('[data-testid="wl-origin-state"]')?.textContent ?? '').trim()`,
    { timeoutMs: 20_000 },
  )
  pass('「已导入」跳到「工作流」页选中它，来源一栏「已有最新版」')
  await screenshot(session, SHOT('origin-latest'))

  // ── 作者发第三版：在「发现」页检查、从这里更新；回到「工作流」页版本已经跟上 ──
  await authorVersion('第三版：读资料、总结并给建议')
  await publish([1, 2, 3])
  await session.evaluate(clickId('wl-hub-discover'))
  await waitFor(session, exists('wl-disc-check'))
  await session.evaluate(clickId('wl-disc-check'))
  await waitFor(session, exists(`wl-src-update-${published.entry}`), { timeoutMs: 20_000 })
  pass('「发现」页「检查」后这一条换成「查看更新」')
  await session.evaluate(clickId(`wl-src-update-${published.entry}`))
  await waitFor(session, exists('wl-update-versions'), { timeoutMs: 20_000 })
  check(await session.evaluate(checked('wl-update-switch')), '用的是来源的版本：缺省应切到新版')
  check(await session.evaluate(exists('wl-update-row-v3')), '更新对话框里应有新的 v3（来源 v3）')
  pass('从「发现」页打开更新对话框，列出新的 v3、缺省切过去')
  await screenshot(session, SHOT('update-from-discover'))
  await session.evaluate(clickId('wl-update-do'))
  await waitFor(session, gone('wl-update-dialog'), { timeoutMs: 20_000 })
  await waitFor(session, exists('wl-disc-notice'))
  await waitFor(session, exists(`wl-src-imported-${published.entry}`), { timeoutMs: 20_000 })
  let now = await currentVersion()
  check(
    now.current?.n === 3 && now.current.upstream === 3,
    `应切到 v3（来源 v3），实得 ${JSON.stringify(now.current)}`,
  )
  pass('「发现」页里更新完：一句结果，这一条回到「已导入」，本机切到 v3')
  await session.evaluate(clickId('wl-hub-workflows'))
  await waitFor(session, exists('wl-ver-3-upstream'), { timeoutMs: 20_000 })
  await waitFor(
    session,
    `${JSON.stringify('已有最新版')} === (document.querySelector('[data-testid="wl-origin-state"]')?.textContent ?? '').trim()`,
    { timeoutMs: 20_000 },
  )
  pass('回到「工作流」页：版本列表已有「来源 v3」，来源一栏「已有最新版」')
  await screenshot(session, SHOT('after-update'))

  // ── 本机改过没存 + 作者发第四版：缺省留在现在这版，新版只进「版本」 ──
  const disk = await rpc('graph/load', { name: FLOW })
  await rpc('graph/save', {
    name: FLOW,
    document: graph('本机改过：加了一步'),
    baseHash: disk.hash,
  })
  await authorVersion('第四版：换了个写法')
  await publish([1, 2, 3, 4])
  await session.evaluate(clickId('wl-origin-check'))
  await waitFor(session, exists('wl-origin-view'), { timeoutMs: 20_000 })
  await waitFor(session, exists(`wl-hub-wf-origin-${FLOW}`))
  pass('「工作流」页「检查更新」后来源一栏换成「查看更新」，左栏行上标「有更新」')
  await session.evaluate(clickId('wl-origin-view'))
  await waitFor(session, exists('wl-update-versions'), { timeoutMs: 20_000 })
  check(await session.evaluate(checked('wl-update-stay')), '有没存的改动：缺省应留在现在这版')
  check(await session.evaluate(exists('wl-update-row-unsaved')), '应单独一行「没存的改动」')
  pass('有没存的改动时更新对话框缺省「留在现在这版」，没存的改动单独一行')
  await screenshot(session, SHOT('update-unsaved'))
  await session.evaluate(clickId('wl-update-do'))
  await waitFor(session, gone('wl-update-dialog'), { timeoutMs: 20_000 })
  await waitFor(session, exists('wl-pack-notice'), { timeoutMs: 20_000 })
  const kept = await rpc('graph/load', { name: FLOW })
  check(
    kept.document.nodes[0]?.data.prompt === '本机改过：加了一步',
    `留在现在这版：内容不该变，实得 ${kept.document.nodes[0]?.data.prompt}`,
  )
  now = await currentVersion()
  check(
    now.list.some((version) => version.n === 4 && version.upstream === 4) &&
      now.current === undefined,
    `新版应作为 v4（来源 v4）进「版本」、现在的内容不属于任何版本，实得 ${JSON.stringify(now.list)}`,
  )
  await waitFor(session, exists('wl-ver-4-upstream'), { timeoutMs: 20_000 })
  pass('更新后本机改动原样留着，来源 v4 进了「版本」，「工作流」页顶上一句结果')
  await screenshot(session, SHOT('after-update-unsaved'))

  // ── 「发现」页：拖到页面上盖一层「松开就导入」；粘贴包地址直接进「添加」、读出预览 ──
  await session.evaluate(clickId('wl-hub-discover'))
  await waitFor(session, exists(`wl-src-imported-${published.entry}`), { timeoutMs: 20_000 })
  await sleep(600) // 等换页走完、这一页接上拖放
  await session.evaluate(`(() => {
    const dt = new DataTransfer()
    dt.setData('text/uri-list', ${JSON.stringify(`${BASE}${published.file}`)})
    document.querySelector('[data-wl-file-drop]').dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })()`)
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-imp-veil"]')?.getAttribute('data-show') === 'true'`,
  )
  await sleep(250)
  await screenshot(session, SHOT('drop-veil'))
  await session.evaluate(`window.dispatchEvent(new Event('dragend'))`)
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-imp-veil"]')?.getAttribute('data-show') === 'false'`,
  )
  pass('拖着链接到页面上时盖一层「松开就导入」，拖走后收起')
  await session.evaluate(`(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', ${JSON.stringify(`${BASE}${published.file}`)})
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })()`)
  await waitFor(session, exists('wl-disc-add-trace'), { timeoutMs: 20_000 })
  const pastedTrace = await session.evaluate(textOf('wl-disc-add-trace'))
  check(pastedTrace.includes(published.file), `来处应写包的地址，实得 ${pastedTrace}`)
  pass('在「发现」页粘贴包地址：直接进「添加」、读出预览，上方写着从哪取的')
  await screenshot(session, SHOT('paste-preview'))
  await session.evaluate(clickId('wl-disc-add-back'))
  await waitFor(session, gone('wl-disc-add-pane'))

  // ── 下载镜像：GitHub 的地址经镜像取（取不到会退回原地址，见单测）；读到的是源清单就加成来源 ──
  await setMirror(`${BASE}mirror/`)
  await session.evaluate(clickId('wl-disc-add-open'))
  await waitFor(session, exists('wl-disc-add-input'))
  await setReactInput(session, '[data-testid="wl-disc-add-input"]', `${GITHUB_DIR}wflite.json`)
  await waitFor(session, exists('wl-disc-add-kind'))
  await session.evaluate(clickId('wl-disc-add-read'))
  await waitFor(session, gone('wl-disc-add-pane'), { timeoutMs: 20_000 })
  check(
    mirrored.some((url) => url === `${GITHUB_DIR}wflite.json`),
    `应经镜像取源清单，实得 ${JSON.stringify(mirrored)}`,
  )
  const viaSources = await rpc('remote/sources', {})
  check(
    viaSources.sources.some((source) => source.url === `${GITHUB_DIR}wflite.json`),
    '经镜像读到的源清单应加成来源',
  )
  pass('设了下载镜像：GitHub 上的源清单经镜像取到，加成来源')
  await screenshot(session, SHOT('mirror-index'))
  await rpc('remote/sourceRemove', { url: `${GITHUB_DIR}wflite.json` })
  await setMirror('')
  await session.evaluate(clickId('wl-hub-workflows'))
  await waitFor(session, exists('wl-hub-wf-export'))

  // ── 导出：最后一步「导出方式」——发布地址、下载或发布到文件夹 ──
  await session.evaluate(clickId('wl-hub-wf-export'))
  await waitFor(session, exists('wl-pack-next'))
  await session.evaluate(clickId('wl-pack-next'))
  await waitFor(session, exists('wl-pack-do-export'), { timeoutMs: 20_000 })
  check(
    (await session.evaluate(textOf('wl-pack-do-export'))).includes('下一步'),
    '资源清单底下应是「下一步」',
  )
  check(await session.evaluate(gone('wl-pack-publish')), '资源清单里不该再有发布那一节')
  await session.evaluate(clickId('wl-pack-do-export'))
  await waitFor(session, exists('wl-pack-publish'), { timeoutMs: 20_000 })
  check(await session.evaluate(checked('wl-pack-way-download')), '缺省应是「下载」')
  await setReactInput(session, '[data-testid="wl-pack-source"]', 'ftp://bad')
  await waitFor(session, disabled('wl-pack-download'))
  await setReactInput(session, '[data-testid="wl-pack-source"]', INDEX)
  await waitFor(session, enabled('wl-pack-download'))
  pass('导出第三步「导出方式」：发布地址不对时不让导出')
  await session.evaluate(clickId('wl-pack-way-folder'))
  await waitFor(session, exists('wl-pack-publish-pick'))
  check(await session.evaluate(disabled('wl-pack-do-publish')), '没挑文件夹时不让发布')
  pass('选「发布到文件夹」：出文件夹和网址两行，没挑文件夹不让发布')
  await screenshot(session, SHOT('export-folder'))
  await session.evaluate(clickId('wl-pack-step-resources'))
  await waitFor(session, exists('wl-pack-do-export'))
  await session.evaluate(clickId('wl-pack-do-export'))
  await waitFor(session, exists('wl-pack-way-folder'))
  check(
    (await session.evaluate(checked('wl-pack-way-folder'))) &&
      (await session.evaluate(
        `document.querySelector('[data-testid="wl-pack-source"]')?.value === ${JSON.stringify(INDEX)}`,
      )),
    '回上一步再回来，填的东西应还在',
  )
  pass('回资源清单再回来，导出方式和发布地址都还在')
  await session.evaluate(clickId('wl-pack-way-download'))
  await waitFor(session, exists('wl-pack-download'))
  await screenshot(session, SHOT('export-download'))
  await session.evaluate(clickId('wl-pack-download'))
  await waitFor(session, exists('wl-pack-notice'), { timeoutMs: 30_000 })
  const exported = await session.evaluate(textOf('wl-pack-notice'))
  check(exported.includes('.wflite.zip'), `应说导出了，实得 ${exported}`)
  pass('点「导出」下载包，回到版本页一句结果')
  console.log(`通过 ${step} 项`)
} finally {
  session?.close()
  await env.stop()
  server.close()
  await rm(join(SCRATCH, 'home'), { recursive: true, force: true }).catch(() => {})
}
