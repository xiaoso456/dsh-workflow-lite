/**
 * 从无到有走一遍「发布 → 发现 → 导入 → 更新 → 维护来源」：两个一次性实例，一个当作者、一个当使用者，结论以 RPC / 磁盘为准。
 *
 * - 作者：工作流带一个 skill、一条记忆、资料目录里一份模板；在界面上「导出 → 导出方式 → 发布到文件夹」，
 *   两张工作流发到同一个文件夹（第二次只更新清单里那一条）；本机 HTTP 服务把这个文件夹当成网上的地址；
 * - 使用者：「发现」里添加来源、导入（装 skill 要勾确认，记忆、模板跟着落）；从链接读清单、在清单里导入第二张；
 *   改名之后来源还跟着；画布开着它时作者发了新版，重新打开工作流中心自动查到更新，按选择处理 skill、撞了的模板，
 *   切过去后画布重新加载；换地址到读不到的、再换回来；作者从清单里撤掉一条后显示「来源里没有这一条了」；
 *   解除关联；移除来源再加回来；在「设置」里换下载镜像后 GitHub 的地址经镜像取。
 *
 * 两个实例各有自己的家（`USERPROFILE` / `HOME`），skill 装到各自的 `~/.agents/skills`，不碰本机。
 * 要一个带 DevTools 端口的 Chrome（`node tests/lib/cdp-chrome-launch.mjs 9222`）；改了前端先 `pnpm run build`。
 *
 * usage: node --experimental-strip-types tests/cdp-remote-journey.mjs
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_SOURCES } from '../src/host/remote/store.ts'
import { assetsDir, memoryFolder } from '../src/host/store/paths.ts'
import { addGlobalMemory } from '../src/shared/presets.ts'
import { sleep } from './lib/big-canvas.mjs'
import { bootToCanvas, pressKey, screenshot, setReactInput } from './lib/canvas-harness.mjs'
import { openPage, waitFor } from './lib/cdp-session.mjs'
import { rpc } from './lib/web-session.mjs'
import { installShotsCookie, SHOTS_SESSION_TITLE, startShotsEnv } from './support/shots-env.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const SCRATCH = join(HERE, 'runs', 'cdp-remote-journey')
const PUB = join(SCRATCH, 'pub')
const WEEKLY = 'weekly-report'
const RENAMED = 'my-weekly'
const MEETING = 'meeting-notes'
const SKILL = 'journey-skill'
const MEMORY = 'journey-notes'
const GITHUB_DIR = 'https://raw.githubusercontent.com/demo/flows/main/'
const SHOT = (name) => `cdp-remote-journey/${name}.png`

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
const clickId = (testId) =>
  `(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (el === null) return false; el.click(); return true; })()`
const textOf = (testId) => `document.querySelector('[data-testid="${testId}"]')?.textContent ?? ''`
const checked = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.getAttribute('aria-checked') === 'true'`
const enabled = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.disabled === false`
const disabled = (testId) =>
  `document.querySelector('[data-testid="${testId}"]')?.disabled === true`
const hubRow = (name) => `[data-testid="wl-hub-wf"][data-value=${JSON.stringify(name)}]`
const closeHub = `document.querySelector('[data-testid="wl-hub"] header button[aria-label="关闭"]')?.click()`
const originState = (text) =>
  `${JSON.stringify(text)} === (document.querySelector('[data-testid="wl-origin-state"]')?.textContent ?? '').trim()`

async function click(session, testId) {
  check(await session.evaluate(clickId(testId)), `点不到 ${testId}`)
}

// ── 本机 HTTP 服务：文件夹、读不到的地址、GitHub 镜像 ──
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
await rm(SCRATCH, { recursive: true, force: true })
await mkdir(PUB, { recursive: true })
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const BASE = `http://127.0.0.1:${server.address().port}/`
const INDEX = `${BASE}wflite.json`
process.env.NO_PROXY = ['127.0.0.1', 'localhost', process.env.NO_PROXY].filter(Boolean).join(',')
process.env.no_proxy = process.env.NO_PROXY

// ── 两个实例：各自的数据目录、DSH 家、用户家 ──
const realHome = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME }
async function startSide(label) {
  const user = join(SCRATCH, label, 'user')
  await mkdir(user, { recursive: true })
  process.env.USERPROFILE = user
  process.env.HOME = user
  const env = await startShotsEnv({
    dataDir: join(SCRATCH, label, 'data'),
    workspaceDir: join(SCRATCH, label, 'ws'),
    home: join(SCRATCH, label, 'dsh-home'),
  })
  return {
    label,
    env,
    user,
    data: join(SCRATCH, label, 'data'),
    skills: join(user, '.agents', 'skills'),
  }
}
/** 之后的 `rpc`、`bootToCanvas` 对着这一边。 */
function use(side) {
  process.env.DSH_BASE = side.env.base
  process.env.DSH_AUTH_COOKIE = side.env.cookie
}

const sides = []
const pages = []
try {
  const author = await startSide('author')
  sides.push(author)
  const reader = await startSide('reader')
  sides.push(reader)
  process.env.USERPROFILE = realHome.USERPROFILE
  if (realHome.HOME === undefined) delete process.env.HOME
  else process.env.HOME = realHome.HOME

  // ── 作者的东西：skill、记忆、资料模板，两张工作流各存一版 ──
  use(author)
  // 一个标签页，两边来回切（换实例 = 重新进那边的画布）。
  const authorPage = await openPage()
  pages.push(authorPage)
  await authorPage.send('Network.clearBrowserCookies').catch(() => {})
  await installShotsCookie(authorPage, author.env.base, author.env.cookie)
  await installShotsCookie(authorPage, reader.env.base, reader.env.cookie)

  await mkdir(join(author.skills, SKILL), { recursive: true })
  await writeFile(
    join(author.skills, SKILL, 'SKILL.md'),
    `---\nname: ${SKILL}\ndescription: 周报的写法\n---\n第一版写法`,
  )
  await rpc('memory/create', { type: 'workflow', id: MEMORY, name: '写作约定' })
  await mkdir(memoryFolder(author.data, MEMORY), { recursive: true })
  await writeFile(join(memoryFolder(author.data, MEMORY), 'SKILL.md'), '# 约定\n用短句。')
  const weeklyDoc = (prompt) =>
    addGlobalMemory(
      {
        nodes: [
          { id: 'write', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt } },
          {
            id: 'refs',
            type: 'wfResource',
            position: { x: 0, y: 160 },
            data: {
              items: [
                { kind: 'skill', value: SKILL },
                { kind: 'file', value: '{workflow}/template.md' },
              ],
            },
          },
        ],
        edges: [
          {
            id: 'refs->write',
            source: 'refs',
            target: 'write',
            sourceHandle: null,
            targetHandle: null,
          },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      { memory: MEMORY, type: 'workflow' },
      { x: 300, y: 0 },
    ).document
  /** 写进去、在画布上打开一下（编辑器整理好排版，和在界面上做出来的一样），再存成版本。 */
  async function authorSave(name, document, note) {
    const disk = await rpc('graph/load', { name })
    await rpc('graph/save', { name, document, baseHash: disk.hash })
    await bootToCanvas(authorPage, name, {
      width: 1440,
      height: 900,
      sessionTitle: SHOTS_SESSION_TITLE,
    })
    await sleep(1500)
    await rpc('graph/versionSave', { name, note })
  }
  await rpc('graph/create', { name: WEEKLY })
  await mkdir(assetsDir(author.data, WEEKLY), { recursive: true })
  await writeFile(join(assetsDir(author.data, WEEKLY), 'template.md'), '# 周报模板 v1')
  await authorSave(WEEKLY, weeklyDoc('写本周周报 v1'), '第一版')
  await rpc('graph/create', { name: MEETING })
  await authorSave(
    MEETING,
    {
      nodes: [
        { id: 'm', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt: '整理会议纪要' } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    },
    '第一版',
  )

  /** 作者在界面上把一张工作流发布到 PUB。 */
  async function publishFromUi(name, { first }) {
    const page = authorPage
    if (await page.evaluate(gone('wl-hub'))) {
      await click(page, 'wl-hub-open')
      await waitFor(page, exists('wl-hub-workflows'))
    }
    await click(page, 'wl-hub-workflows')
    await waitFor(page, `document.querySelector(${JSON.stringify(hubRow(name))}) !== null`)
    await page.evaluate(`document.querySelector(${JSON.stringify(hubRow(name))}).click()`)
    await waitFor(
      page,
      `${JSON.stringify(name)} === document.querySelector('[data-testid="wl-hub-wf-title"]')?.textContent`,
    )
    await click(page, 'wl-hub-wf-export')
    await waitFor(page, exists('wl-pack-next'))
    await click(page, 'wl-pack-next')
    await waitFor(page, exists('wl-pack-do-export'), { timeoutMs: 30_000 })
    await click(page, 'wl-pack-do-export')
    await waitFor(page, exists('wl-pack-way-folder'), { timeoutMs: 30_000 })
    await click(page, 'wl-pack-way-folder')
    await waitFor(page, exists('wl-pack-publish-pick'))
    await click(page, 'wl-pack-publish-pick')
    // 先等第一次列目录回来：列回来时会收起地址框（点早了刚打开的地址框又被收掉）。
    await waitFor(page, enabled('wl-picker-here'), { timeoutMs: 20_000 })
    await click(page, 'wl-picker-type')
    await waitFor(page, exists('wl-picker-address'))
    await setReactInput(page, '[data-testid="wl-picker-address"]', PUB)
    await page.evaluate(
      `document.querySelector('[data-testid="wl-picker-address"]').form.requestSubmit()`,
    )
    await waitFor(page, enabled('wl-picker-here'), { timeoutMs: 20_000 })
    await sleep(300)
    await click(page, 'wl-picker-here')
    await waitFor(page, gone('wl-picker-here'))
    const folder = (await page.evaluate(textOf('wl-pack-publish-folder'))).replace(/\\/gu, '/')
    check(
      folder.toLowerCase() === PUB.replace(/\\/gu, '/').toLowerCase(),
      `挑的文件夹应是 PUB，实得 ${folder}`,
    )
    await setReactInput(page, '[data-testid="wl-pack-publish-url"]', BASE)
    await waitFor(page, enabled('wl-pack-do-publish'))
    if (first) await screenshot(page, SHOT('author-publish'))
    await click(page, 'wl-pack-do-publish')
    await waitFor(page, exists('wl-pack-notice'), { timeoutMs: 30_000 })
    return page.evaluate(textOf('wl-pack-notice'))
  }

  const firstNotice = await publishFromUi(WEEKLY, { first: true })
  check(firstNotice.includes('新建了 wflite.json'), `第一次发布应新建清单，实得 ${firstNotice}`)
  const secondNotice = await publishFromUi(MEETING, { first: false })
  check(
    !secondNotice.includes('新建了') && secondNotice.includes('共 2 个工作流'),
    `第二次发布应只往清单里加一条，实得 ${secondNotice}`,
  )
  const index = JSON.parse(await readFile(join(PUB, 'wflite.json'), 'utf8'))
  const entryOf = (name) => index.workflows.find((entry) => entry.name === name)
  check(
    entryOf(WEEKLY) !== undefined && entryOf(MEETING) !== undefined,
    `清单里应有两条：${JSON.stringify(index)}`,
  )
  pass('作者在界面上把两张工作流发布到同一个文件夹：第一次新建清单，第二次只加一条')

  // ── 使用者：发现、导入第一张（装 skill 要确认，记忆、模板跟着落） ──
  use(reader)
  for (const url of BUILTIN_SOURCES) await rpc('remote/sourceRemove', { url })
  await rpc('graph/create', { name: 'anchor' })
  const readerPage = authorPage
  await bootToCanvas(readerPage, 'anchor', {
    width: 1440,
    height: 900,
    sessionTitle: SHOTS_SESSION_TITLE,
  })
  const page = readerPage
  await click(page, 'wl-hub-open')
  await waitFor(page, exists('wl-hub-discover'))
  await click(page, 'wl-hub-discover')
  await waitFor(page, exists('wl-disc-add-open'))
  await click(page, 'wl-disc-add-open')
  await waitFor(page, exists('wl-disc-add-input'))
  await setReactInput(page, '[data-testid="wl-disc-add-input"]', INDEX)
  await click(page, 'wl-disc-add-read')
  const weeklyEntry = entryOf(WEEKLY).id
  const meetingEntry = entryOf(MEETING).id
  await waitFor(page, exists(`wl-src-import-${weeklyEntry}`), { timeoutMs: 20_000 })
  check(await page.evaluate(exists(`wl-src-import-${meetingEntry}`)), '来源里应列出两张')
  pass('使用者在「发现」里添加作者的文件夹地址，列出两张工作流')
  await screenshot(page, SHOT('reader-discover'))

  await click(page, `wl-src-import-${weeklyEntry}`)
  await waitFor(page, exists('wl-disc-import'), { timeoutMs: 20_000 })
  await waitFor(page, exists(`wl-pack-skill-${SKILL}`))
  check(await page.evaluate(disabled('wl-pack-do-import')), '要装 skill 时不勾确认不让导入')
  await click(page, 'wl-pack-trust')
  await waitFor(page, enabled('wl-pack-do-import'))
  await screenshot(page, SHOT('reader-import-preview'))
  await click(page, 'wl-pack-do-import')
  await waitFor(page, exists('wl-pack-confirm-pop'))
  await sleep(300)
  await click(page, 'wl-pack-confirm')
  await waitFor(page, exists('wl-disc-notice'), { timeoutMs: 30_000 })
  const installed = await readFile(join(reader.skills, SKILL, 'SKILL.md'), 'utf8')
  check(installed.includes('第一版写法'), 'skill 应装进使用者自己的 ~/.agents/skills')
  const memories = await rpc('memory/list', {})
  check(
    JSON.stringify(memories).includes(MEMORY),
    `记忆应建好：${JSON.stringify(memories).slice(0, 300)}`,
  )
  const template = await readFile(join(assetsDir(reader.data, WEEKLY), 'template.md'), 'utf8')
  check(template === '# 周报模板 v1', '资料模板应落进使用者的资料目录')
  await waitFor(page, exists(`wl-src-imported-${weeklyEntry}`))
  pass(
    '从「发现」导入：要勾确认才装 skill；skill、记忆、资料模板都落到使用者这边，这一条标「已导入」',
  )

  // ── 再「添加」同一个清单：认出已加过的来源（不重复加），在来源里导入第二张 ──
  check(!(await page.evaluate(exists('wl-hub-wf-import'))), '「工作流」页不该再有导入')
  await click(page, 'wl-disc-add-open')
  await waitFor(page, exists('wl-disc-add-input'))
  await setReactInput(page, '[data-testid="wl-disc-add-input"]', INDEX)
  await waitFor(page, exists('wl-disc-add-kind'))
  await click(page, 'wl-disc-add-read')
  await waitFor(page, gone('wl-disc-add-pane'), { timeoutMs: 20_000 })
  check((await rpc('remote/sources', {})).sources.length === 1, '加过的来源不该重复加')
  check(await page.evaluate(exists(`wl-src-imported-${weeklyEntry}`)), '导入过的那条应标「已导入」')
  await click(page, `wl-src-import-${meetingEntry}`)
  await waitFor(page, exists('wl-pack-do-import'), { timeoutMs: 20_000 })
  await waitFor(page, enabled('wl-pack-do-import'))
  await click(page, 'wl-pack-do-import')
  await waitFor(page, exists('wl-pack-confirm-pop'))
  await sleep(300)
  await click(page, 'wl-pack-confirm')
  await waitFor(page, exists('wl-disc-notice'), { timeoutMs: 30_000 })
  let origins = (await rpc('remote/origins', {})).origins
  check(
    origins
      .map((origin) => origin.workflow)
      .sort()
      .join(',') === [MEETING, WEEKLY].sort().join(','),
    `两张都应记住来源：${JSON.stringify(origins)}`,
  )
  pass('再「添加」同一个清单：认出已加过的来源，在来源里导入第二张，两张都记住了来源')
  await click(page, 'wl-hub-workflows')
  await waitFor(page, `document.querySelector(${JSON.stringify(hubRow(WEEKLY))}) !== null`)

  // ── 改名：来源跟着走 ──
  await page.evaluate(`document.querySelector(${JSON.stringify(hubRow(WEEKLY))}).click()`)
  await waitFor(
    page,
    `${JSON.stringify(WEEKLY)} === document.querySelector('[data-testid="wl-hub-wf-title"]')?.textContent`,
  )
  await click(page, 'wl-hub-wf-title-rename')
  await waitFor(page, exists('wl-hub-wf-title-input'))
  await page.evaluate(
    `(() => { const el = document.querySelector('[data-testid="wl-hub-wf-title-input"]'); el.value = ${JSON.stringify(RENAMED)}; el.focus(); })()`,
  )
  await pressKey(page, 'Enter', { code: 'Enter', text: '\r' })
  await waitFor(
    page,
    `${JSON.stringify(RENAMED)} === document.querySelector('[data-testid="wl-hub-wf-title"]')?.textContent`,
  )
  await waitFor(page, exists('wl-origin'))
  origins = (await rpc('remote/origins', {})).origins
  check(
    origins.some((origin) => origin.workflow === RENAMED),
    `改名后来源应跟着：${JSON.stringify(origins)}`,
  )
  pass('使用者改了名字，来源一栏照样在，记录跟着新名字')

  // ── 在画布上打开它；作者发新版（改了写法、skill、模板），使用者本机也改过模板 ──
  use(author)
  await writeFile(
    join(author.skills, SKILL, 'SKILL.md'),
    `---\nname: ${SKILL}\ndescription: 周报的写法\n---\n第二版写法`,
  )
  await writeFile(join(assetsDir(author.data, WEEKLY), 'template.md'), '# 周报模板 v2')
  await authorSave(WEEKLY, weeklyDoc('写本周周报 v2：加上风险'), '第二版')
  const thirdNotice = await publishFromUi(WEEKLY, { first: false })
  check(thirdNotice.includes('共 2 个工作流'), `再发一版应只更新那一条，实得 ${thirdNotice}`)
  pass('作者改了写法、skill、模板，存成第二版后再发布一次')
  use(reader)
  await writeFile(join(assetsDir(reader.data, RENAMED), 'template.md'), '# 我自己的模板')

  // ── 使用者在画布上打开它（只打开、不改），再打开工作流中心：自动查到更新 ──
  use(reader)
  await bootToCanvas(page, RENAMED, { width: 1440, height: 900, sessionTitle: SHOTS_SESSION_TITLE })
  await sleep(1500)
  const opened = await rpc('graph/versions', { name: RENAMED })
  check(
    opened.versions.find((version) => version.current)?.n === 1,
    `只是在画布上打开，现在的内容应仍是 v1：${JSON.stringify(opened.versions)}`,
  )
  await click(page, 'wl-hub-open')
  await waitFor(page, exists('wl-hub-workflows'))
  await click(page, 'wl-hub-workflows')
  await waitFor(page, exists(`wl-hub-wf-origin-${RENAMED}`), { timeoutMs: 30_000 })
  pass('重新打开工作流中心自动检查，左栏这一行标「有更新」')
  await page.evaluate(`document.querySelector(${JSON.stringify(hubRow(RENAMED))}).click()`)
  await waitFor(page, exists('wl-origin-view'))
  await click(page, 'wl-origin-view')
  await waitFor(page, exists('wl-update-versions'), { timeoutMs: 30_000 })
  check(await page.evaluate(checked('wl-update-switch')), '用的是来源的版本：缺省应切过去')
  check(
    await page.evaluate(exists(`wl-update-skill-${SKILL}-overwrite`)),
    'skill 不一样：应能选覆盖',
  )
  check(await page.evaluate(exists('wl-update-assets-local')), '模板本机改过：应让选用哪边')
  await click(page, `wl-update-skill-${SKILL}-overwrite`)
  await waitFor(page, exists('wl-update-trust'))
  check(await page.evaluate(disabled('wl-update-do')), '要覆盖 skill 时不勾确认不让更新')
  await click(page, 'wl-update-assets-local')
  await click(page, 'wl-update-trust')
  await waitFor(page, enabled('wl-update-do'))
  await screenshot(page, SHOT('reader-update-dialog'))
  pass('更新对话框：缺省切到新版；skill 选覆盖要勾确认；本机改过的模板可选保留')
  await click(page, 'wl-update-do')
  await waitFor(page, gone('wl-update-dialog'), { timeoutMs: 30_000 })
  await waitFor(page, exists('wl-pack-notice'), { timeoutMs: 20_000 })
  const loaded = await rpc('graph/load', { name: RENAMED })
  check(
    loaded.document.nodes.some((node) => node.data.prompt === '写本周周报 v2：加上风险'),
    '切到新版后内容应是第二版',
  )
  check(
    (await readFile(join(reader.skills, SKILL, 'SKILL.md'), 'utf8')).includes('第二版写法'),
    'skill 应覆盖成第二版',
  )
  check(
    (await readFile(join(assetsDir(reader.data, RENAMED), 'template.md'), 'utf8')) ===
      '# 我自己的模板',
    '选了保留本机的模板，不该被换掉',
  )
  const after = (await rpc('remote/origins', {})).origins.find(
    (origin) => origin.workflow === RENAMED,
  )
  check(
    after?.received === 2 && after.state === 'latest',
    `应记下收过 v2：${JSON.stringify(after)}`,
  )
  pass('更新后：内容是第二版、skill 覆盖了、模板留着本机的，来源记下收过 v2')
  // 画布跟着重新加载：关掉工作流中心，画布上是新写法。
  await page.evaluate(closeHub)
  await waitFor(page, gone('wl-hub'))
  await waitFor(
    page,
    `[...document.querySelectorAll('.react-flow__node')].some((el) => el.textContent.includes('加上风险'))`,
    { timeoutMs: 20_000 },
  )
  pass('画布上开着的就是它：更新后画布按新内容重新加载')
  await screenshot(page, SHOT('reader-canvas-after'))

  // ── 换地址：读不到的 → 换回来 ──
  await click(page, 'wl-hub-open')
  await waitFor(page, exists('wl-hub-workflows'))
  await click(page, 'wl-hub-workflows')
  await page.evaluate(`document.querySelector(${JSON.stringify(hubRow(RENAMED))}).click()`)
  await waitFor(page, exists('wl-origin-relink'))
  await click(page, 'wl-origin-relink')
  await waitFor(page, exists('wl-origin-relink-input'))
  await setReactInput(page, '[data-testid="wl-origin-relink-input"]', `${BASE}broken/wflite.json`)
  await click(page, 'wl-origin-relink-save')
  await waitFor(page, originState('来源读不到'), { timeoutMs: 20_000 })
  await waitFor(page, exists('wl-origin-reason'))
  await screenshot(page, SHOT('reader-origin-broken'))
  await click(page, 'wl-origin-relink')
  await waitFor(page, exists('wl-origin-relink-input'))
  await setReactInput(page, '[data-testid="wl-origin-relink-input"]', INDEX)
  await click(page, 'wl-origin-relink-save')
  await waitFor(page, originState('已有最新版'), { timeoutMs: 20_000 })
  pass('换地址到读不到的：标「来源读不到」写原因；换回来又是「已有最新版」')

  // ── 作者从清单里撤掉一条：那张标「来源里没有这一条了」，然后解除关联 ──
  const current = JSON.parse(await readFile(join(PUB, 'wflite.json'), 'utf8'))
  await writeFile(
    join(PUB, 'wflite.json'),
    JSON.stringify(
      { ...current, workflows: current.workflows.filter((entry) => entry.id !== meetingEntry) },
      null,
      2,
    ),
  )
  // 换选中后只剩这一张的来源栏（上一张的不残留），收过 v1。
  await page.evaluate(`document.querySelector(${JSON.stringify(hubRow(MEETING))}).click()`)
  await waitFor(
    page,
    `document.querySelectorAll('[data-testid="wl-origin"]').length === 1 && ${originState('已有最新版')} && document.querySelector('[data-testid="wl-origin"]').innerText.includes('v1')`,
  )
  await click(page, 'wl-origin-check')
  await waitFor(page, originState('来源里没有这一条了'), { timeoutMs: 20_000 })
  await screenshot(page, SHOT('reader-origin-gone'))
  await click(page, 'wl-origin-unlink')
  await waitFor(page, exists('wl-origin-unlink-confirm'))
  await sleep(250)
  await click(page, 'wl-origin-unlink-confirm')
  await waitFor(page, gone('wl-origin'), { timeoutMs: 20_000 })
  origins = (await rpc('remote/origins', {})).origins
  check(!origins.some((origin) => origin.workflow === MEETING), '解除关联后不该再记着')
  pass('作者撤掉一条后标「来源里没有这一条了」；解除关联后来源一栏收起')

  // ── 发现：移除来源再加回来，导入过的照样认得 ──
  await click(page, 'wl-hub-discover')
  await waitFor(page, exists('wl-disc-remove'))
  await click(page, 'wl-disc-remove')
  await waitFor(page, exists('wl-disc-remove-confirm'))
  await sleep(250)
  await click(page, 'wl-disc-remove-confirm')
  // 一个来源都没有：右栏就是添加来源，没有「返回」。
  await waitFor(page, exists('wl-disc-add-pane'), { timeoutMs: 20_000 })
  check(!(await page.evaluate(exists('wl-disc-add-back'))), '没有来源时添加来源不该有「返回」')
  await setReactInput(page, '[data-testid="wl-disc-add-input"]', INDEX)
  await click(page, 'wl-disc-add-read')
  await waitFor(page, exists(`wl-src-imported-${weeklyEntry}`), { timeoutMs: 20_000 })
  pass('移除来源后「发现」空了；加回来，导入过的那条照样标「已导入」')

  // ── 设置里换下载镜像：GitHub 地址经镜像取 ──
  await click(page, 'wl-hub-settings')
  await waitFor(page, exists('wl-cfg-downloadMirror'), { timeoutMs: 20_000 })
  await page.evaluate(
    `document.querySelector('[data-testid="wl-cfg-downloadMirror"]').scrollIntoView({ block: 'center' })`,
  )
  await click(page, 'wl-cfg-downloadMirror')
  await waitFor(page, exists('wl-cfg-downloadMirror-custom'))
  await click(page, 'wl-cfg-downloadMirror-custom')
  await waitFor(
    page,
    `document.querySelector('input[data-testid="wl-cfg-downloadMirror-custom"]') !== null`,
  )
  await setReactInput(page, 'input[data-testid="wl-cfg-downloadMirror-custom"]', `${BASE}mirror/`)
  await waitFor(page, exists('wl-cfg-save'))
  await click(page, 'wl-cfg-save')
  await waitFor(page, gone('wl-cfg-save'), { timeoutMs: 20_000 })
  const config = await rpc('config/get', {})
  check(
    config.values.downloadMirror === `${BASE}mirror/`,
    `镜像应存下：${config.values.downloadMirror}`,
  )
  await click(page, 'wl-hub-discover')
  await waitFor(page, exists('wl-disc-add-open'))
  await click(page, 'wl-disc-add-open')
  await waitFor(page, exists('wl-disc-add-input'))
  await setReactInput(page, '[data-testid="wl-disc-add-input"]', `${GITHUB_DIR}wflite.json`)
  await waitFor(page, exists('wl-disc-add-kind'))
  await click(page, 'wl-disc-add-read')
  await waitFor(page, gone('wl-disc-add-pane'), { timeoutMs: 20_000 })
  check(mirrored.includes(`${GITHUB_DIR}wflite.json`), `应经镜像取：${JSON.stringify(mirrored)}`)
  pass('「设置」里填自定义下载镜像并保存；之后 GitHub 上的清单经镜像取到')
  await screenshot(page, SHOT('reader-mirror'))

  const errors = [...authorPage.errors]
  check(errors.length === 0, `页面不该有报错：${JSON.stringify(errors).slice(0, 500)}`)
  console.log(`通过 ${step} 项`)
} catch (error) {
  for (const [at, page] of pages.entries()) {
    await screenshot(page, SHOT(`failure-${at}`)).catch(() => {})
  }
  throw error
} finally {
  for (const page of pages) page.close()
  for (const side of sides) await side.env.stop().catch(() => {})
  process.env.USERPROFILE = realHome.USERPROFILE
  server.close()
}
