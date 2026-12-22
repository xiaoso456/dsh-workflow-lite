/**
 * 「制作自己的来源」：真浏览器里走一遍，结论以磁盘上的 `wflite.json` 为准。
 * 页面上的点击一律用真鼠标（移过去、按下、松开）：`el.click()` 会跳过按下那一刻的样子，点不中也测不出来。
 *
 * 自备一次性实例；主目录也换成一次性的（缺省存到主目录下的 my-workflows），不碰本机真正的那个。
 * 要一个带 DevTools 端口的 Chrome（`node tests/lib/cdp-chrome-launch.mjs 9222`）；改了代码先 `pnpm run build`。
 *
 * usage: node --experimental-strip-types tests/cdp-source-maker.mjs
 */

import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_SOURCES } from '../src/host/remote/store.ts'
import { SOURCE_KIND } from '../src/shared/source.ts'
import { saveGraph } from './lib/big-canvas.mjs'
import {
  bootToCanvas,
  mouseClick,
  pressKey,
  screenshot,
  setReactInput,
  settleAnimations,
} from './lib/canvas-harness.mjs'
import { openPage, waitFor } from './lib/cdp-session.mjs'
import { rpc } from './lib/web-session.mjs'
import { installShotsCookie, SHOTS_SESSION_TITLE, startShotsEnv } from './support/shots-env.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const SCRATCH = join(HERE, 'runs', 'cdp-source-maker')
const USER_HOME = join(SCRATCH, 'user')
const MINE = join(USER_HOME, 'my-workflows', 'wflite.json')
const OTHER = join(SCRATCH, 'other')

let step = 0
function check(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function pass(message) {
  step += 1
  console.log(`  ${String(step).padStart(2)} ${message}`)
}

const byId = (testId) => `document.querySelector('[data-testid="${testId}"]')`
const exists = (testId) => `${byId(testId)} !== null`
const gone = (testId) => `${byId(testId)} === null`
const textOf = (testId) => `(${byId(testId)}?.textContent ?? '')`
const enabled = (testId) => `${byId(testId)}?.disabled === false`
const clickId = (testId) =>
  `(() => { const el = ${byId(testId)}; if (el === null) return false; el.click(); return true; })()`
const ENTRIES = `[...document.querySelectorAll('[data-testid="wl-mk-entry"]')]`
const entryCount = `${ENTRIES}.length`
/** 「从本机选」里这一项灰着、点不了。 */
const unavailable = (name) =>
  `${byId(`wl-mk-local-item-${name}`)}?.getAttribute('aria-disabled') === 'true'`
const input = (testId) => `[data-testid="${testId}"]`

function graph(prompt) {
  return {
    nodes: [{ id: 'write', type: 'wfNode', position: { x: 0, y: 0 }, data: { prompt } }],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
}
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
const onDisk = (file) =>
  access(file).then(
    () => true,
    () => false,
  )

await rm(SCRATCH, { recursive: true, force: true })
await mkdir(USER_HOME, { recursive: true })
await mkdir(OTHER, { recursive: true })
const OTHER_ENTRY = {
  id: 'theirs',
  name: '原来就有的',
  description: '',
  tags: [],
  version: 4,
  updatedAt: '2026-01-01T00:00:00.000Z',
  url: 'https://example.com/theirs.wflite.zip',
}
await writeFile(
  join(OTHER, 'wflite.json'),
  JSON.stringify({ format: 1, kind: SOURCE_KIND, name: '另一份', workflows: [OTHER_ENTRY] }),
)
// 实例和这个进程的主目录都指到一次性的那个。
process.env.USERPROFILE = USER_HOME
process.env.HOME = USER_HOME

const env = await startShotsEnv({
  dataDir: join(SCRATCH, 'data'),
  workspaceDir: join(SCRATCH, 'ws'),
  home: join(SCRATCH, 'home'),
})

let session
const shot = async (name) => {
  await settleAnimations(session, { quiet: true })
  await screenshot(session, `cdp-source-maker/${name}.png`)
}
/** 一个元素上的某一处（缺省正中）在屏幕哪里；那一处最上面不是它就报错。 */
async function pointOn(expression, at = { x: 0.5, y: 0.5 }) {
  await waitFor(session, `(${expression}) != null`)
  await settleAnimations(session, { quiet: true })
  const hit = await session.evaluate(`(() => {
    const el = ${expression}
    el.scrollIntoView({ block: 'nearest' })
    const box = el.getBoundingClientRect()
    const point = { x: box.left + box.width * ${at.x}, y: box.top + box.height * ${at.y} }
    const top = document.elementFromPoint(point.x, point.y)
    return { ...point, inside: el.contains(top), top: top?.dataset?.testid ?? top?.className ?? '' }
  })()`)
  check(hit.inside, `点不到 ${expression}：那一处是 ${hit.top}`)
  return { x: hit.x, y: hit.y }
}
/** 用真鼠标点它、停到它上面。 */
const tap = async (expression, at) => mouseClick(session, await pointOn(expression, at))
const hover = async (expression) =>
  session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await pointOn(expression)) })
const tapId = (testId) => tap(byId(testId))
/** 第几条里的一颗按钮。 */
const inEntry = (at, testId) => `${ENTRIES}[${at}]?.querySelector('[data-testid="${testId}"]')`
/** 编辑框里的一颗按钮（背后「工作流」页也挂着一排标签）。 */
const inDialog = (testId) => `${byId('wl-mk-dialog')}?.querySelector('[data-testid="${testId}"]')`
const dialogGone = () => waitFor(session, gone('wl-mk-dialog'))

/** 底栏点路径，在选文件夹的窗口里输入地址、用它。 */
async function chooseFolder(folder, name) {
  await tapId('wl-mk-folder')
  // 等起始目录列出来：它一到就会把地址框换回面包屑。
  await waitFor(session, enabled('wl-picker-here'))
  await tapId('wl-picker-type')
  await waitFor(session, exists('wl-picker-address'))
  await setReactInput(session, input('wl-picker-address'), folder.replaceAll('\\', '/'))
  await session.evaluate(`(${byId('wl-picker-address')}.form.requestSubmit(), true)`)
  await waitFor(session, gone('wl-picker-address'))
  if (name !== undefined) await shot(name)
  await tapId('wl-picker-here')
  await waitFor(session, gone('wl-picker'))
}

try {
  session = await openPage()
  await session.send('Network.clearBrowserCookies').catch(() => {})
  await installShotsCookie(session, env.base, env.cookie)
  for (const url of BUILTIN_SOURCES) await rpc('remote/sourceRemove', { url })
  await saveGraph('代码审查', graph('读改动，写意见'))
  await rpc('graph/versionSave', { name: '代码审查', note: '' })
  await rpc('graph/tags', { name: '代码审查', tags: ['常用'] })
  await saveGraph('没存过版本', graph('占位'))
  await saveGraph('canvas-anchor', graph('占位'))
  const mine = (await rpc('graph/list', {})).workflows.find((item) => item.name === '代码审查')
  await bootToCanvas(session, 'canvas-anchor', {
    width: 1280,
    height: 860,
    sessionTitle: SHOTS_SESSION_TITLE,
  })
  await session.evaluate(clickId('wl-hub-open'))
  await waitFor(session, exists('wl-hub-discover'))
  await session.evaluate(clickId('wl-hub-discover'))
  await waitFor(session, exists('wl-disc-add-open'))
  await session.evaluate(clickId('wl-disc-add-open'))

  // ── 入口在「添加」那一栏 ──
  await waitFor(session, exists('wl-mk-start'))
  await shot('offer')
  await tapId('wl-mk-start')
  await waitFor(session, `${textOf('wl-mk-folder')}.includes('my-workflows')`)
  check(await session.evaluate(exists('wl-mk-empty')), '一条都没有时应有空状态')
  check(!(await session.evaluate(enabled('wl-mk-save'))), '空清单不该能保存')
  check(!(await session.evaluate(enabled('wl-mk-preview'))), '空清单没有可预览的')
  check(!(await onDisk(MINE)), '打开这一页不该新建文件')
  pass('「添加」里点「开始制作」打开制作页，缺省存到主目录下的 my-workflows')
  await shot('empty')

  // ── 从本机选：点一个加一条，菜单留着，加过的灰着 ──
  await tapId('wl-mk-local')
  await waitFor(session, exists('wl-mk-local-item-代码审查'))
  check(await session.evaluate(unavailable('没存过版本')), '没存过版本的应点不了')
  await tapId('wl-mk-local-item-代码审查')
  await waitFor(session, `${entryCount} === 1`)
  await waitFor(session, unavailable('代码审查'))
  await tapId('wl-mk-local-item-代码审查')
  check((await session.evaluate(entryCount)) === 1, '加过的再点不该又加一条')
  await shot('local')
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-local-menu'))
  check(await session.evaluate(exists('wl-mk-pane')), 'Esc 只收下拉，不关工作流中心')
  check(await session.evaluate(enabled('wl-mk-save')), '从本机选的这条应已填好，能保存')
  pass('「从本机选」填好名称、版本、地址和标签，加过的、没版本的点不了')

  // ── 一行里点哪儿都打开编辑框：图标、说明、空白处、版本、铅笔 ──
  for (const [what, x, y] of [
    ['图标', 0.03, 0.5],
    ['名称', 0.1, 0.3],
    ['说明', 0.12, 0.75],
    ['中间空白', 0.6, 0.5],
    ['版本', 0.94, 0.5],
    ['铅笔', 0.98, 0.5],
  ]) {
    await tap(inEntry(0, 'wl-mk-entry-open'), { x, y })
    await waitFor(session, exists('wl-mk-dialog'), { timeoutMs: 3_000 }).catch(() => {
      throw new Error(`FAIL: 点一行的「${what}」没有打开编辑框`)
    })
    check(
      (await session.evaluate(`${byId('wl-mk-entry-name')}.value`)) === '代码审查',
      '编辑框里应是这一条',
    )
    if (what === '图标') await shot('edit')
    await pressKey(session, 'Escape')
    await dialogGone()
  }
  check(await session.evaluate(exists('wl-mk-pane')), 'Esc 只收编辑框')
  pass('一行里点图标、名称、说明、空白、版本、铅笔都打开编辑框，Esc 收起')

  // 行悬停时自己有底色：停在铅笔、✕ 上只换图标的颜色，不再叠一层底。
  const looks = (testId) =>
    session.evaluate(`(() => {
      const el = ${inEntry(0, testId)}
      return { color: getComputedStyle(el).color, fill: getComputedStyle(el, '::before').backgroundColor }
    })()`)
  for (const testId of ['wl-mk-entry-pencil', 'wl-mk-entry-remove']) {
    await hover(byId('wl-mk-by-hand'))
    await settleAnimations(session, { quiet: true })
    const before = await looks(testId)
    await hover(inEntry(0, testId))
    await settleAnimations(session, { quiet: true })
    const after = await looks(testId)
    check(after.color !== before.color, `停在 ${testId} 上图标应换颜色`)
    check(after.fill === 'rgba(0, 0, 0, 0)', `停在 ${testId} 上不该有底色，实得 ${after.fill}`)
    await shot(`hover-${testId.split('-').at(-1)}`)
  }
  pass('停在铅笔、✕ 上只有图标变色，不叠底色')

  // ── 手动填：没填好不能加；取消不留下东西 ──
  await tapId('wl-mk-by-hand')
  await waitFor(session, `document.activeElement?.dataset.testid === 'wl-mk-entry-name'`)
  check(!(await session.evaluate(enabled('wl-mk-dialog-done'))), '什么都没填不该能添加')
  await shot('add')
  await tapId('wl-mk-dialog-cancel')
  await dialogGone()
  check((await session.evaluate(entryCount)) === 1, '取消不该留下一条')
  await tapId('wl-mk-by-hand')
  await waitFor(session, exists('wl-mk-entry-name'))
  // 两个「?」：鼠标停上去就浮出「标题 + 要点」，挪开收起；点开后 Esc 只收它。
  for (const [name, words] of [
    ['version', ['版本', '有更新']],
    ['url', ['地址', '可以填网址', '也可以填文件路径', 'raw.githubusercontent.com']],
  ]) {
    const panel = `wl-mk-${name}-help-panel`
    await hover(byId(`wl-mk-${name}-help`))
    await waitFor(session, exists(panel))
    const text = await session.evaluate(textOf(panel))
    for (const word of words) check(text.includes(word), `「${name}」的说明里应有「${word}」`)
    await shot(`help-${name}`)
    await hover(byId('wl-mk-dialog-cancel'))
    await waitFor(session, gone(panel))
  }
  await tapId('wl-mk-url-help')
  await waitFor(session, exists('wl-mk-url-help-panel'))
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-url-help-panel'))
  check(await session.evaluate(exists('wl-mk-dialog')), 'Esc 应先收说明，不关编辑框')
  await setReactInput(session, input('wl-mk-entry-name'), '调研报告')
  // 版本是「− 数 +」：从 1 起，按得动、点进去直接打字换掉、Esc 只撤这次输入。
  const versionIs = async (want, why) => {
    const now = await session.evaluate(`${byId('wl-mk-entry-version')}.value`)
    check(now === want, `${why}：应是 ${want}，实得 ${now}`)
  }
  await versionIs('1', '新加的版本')
  check(!(await session.evaluate(enabled('wl-mk-entry-version-less'))), '到 1 就不能再减')
  await tapId('wl-mk-entry-version-more')
  await versionIs('2', '点 +')
  await tapId('wl-mk-entry-version')
  await session.send('Input.insertText', { text: '3' })
  await versionIs('3', '点进去打 3')
  await tapId('wl-mk-entry-url')
  await tapId('wl-mk-entry-version')
  await session.send('Input.insertText', { text: '15' })
  await versionIs('15', '点进去打 15')
  await pressKey(session, 'Escape')
  await versionIs('3', 'Esc 撤回这次输入')
  check(await session.evaluate(exists('wl-mk-dialog')), 'Esc 撤回输入时不该关编辑框')
  await setReactInput(session, input('wl-mk-entry-url'), 'github.com/me/flows/report.wflite.zip')
  check(
    (await session.evaluate(textOf('wl-mk-entry-problem'))).includes('https://'),
    '漏了 https:// 应当场说',
  )
  check(!(await session.evaluate(enabled('wl-mk-dialog-done'))), '没填对不该能添加')
  await shot('invalid')
  const REPORT = 'https://github.com/me/flows/report.wflite.zip'
  await setReactInput(session, input('wl-mk-entry-url'), REPORT)
  await setReactInput(session, input('wl-mk-entry-desc'), '搜集资料，写成一页报告')
  // 标签用现成的那套；Esc 先收标签菜单，不关编辑框。
  await tap(inDialog('wl-hub-wf-tag-add'))
  await tapId('wl-hub-wf-tag-add-item-常用')
  await waitFor(session, `${inDialog('wl-hub-wf-tag-chip')} != null`)
  check(
    (await session.evaluate(textOf('wl-hub-wf-tag-add-item-常用'))) === '常用',
    '标签后面不该写本机几个工作流在用',
  )
  await shot('tag-menu')
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-hub-wf-tag-add-menu'))
  check(await session.evaluate(exists('wl-mk-dialog')), 'Esc 应先收标签菜单')
  await mouseClick(session, { x: 8, y: 300 })
  check(await session.evaluate(exists('wl-mk-dialog')), '填到一半点外面不该关')
  await tapId('wl-mk-dialog-done')
  await dialogGone()
  await waitFor(session, `${entryCount} === 2`)
  await shot('list')
  pass('「手动填」在弹窗里填：没填好不能加，取消不留东西，标签从现有的里挑')

  // ── 预览：要写下的全文 ──
  await tapId('wl-mk-preview')
  await waitFor(session, `${textOf('wl-viewer-body')}.includes('report.wflite.zip')`)
  await shot('preview')
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-doc'))
  check(!(await onDisk(MINE)), '预览不该写文件')
  pass('「预览」给出成品 JSON，还没写文件')

  // ── 保存 ──
  await tapId('wl-mk-save')
  await waitFor(session, exists('wl-mk-written'))
  const saved = await readJson(MINE)
  check(saved.workflows.length === 2, `应写下 2 条，实得 ${saved.workflows.length}`)
  check(
    saved.workflows[0].id === mine.workflowId && saved.workflows[0].url === '代码审查.wflite.zip',
    '从本机选的应带上它的 id 和包的文件名',
  )
  check(saved.workflows[0].tags.join() === '常用', '从本机选的应带上标签')
  check(
    saved.workflows[1].url === REPORT &&
      saved.workflows[1].version === 3 &&
      saved.workflows[1].tags.join() === '常用',
    '手动填的应照填的写',
  )
  await waitFor(session, `!(${enabled('wl-mk-save')})`)
  pass('「保存」新建文件夹、写下 wflite.json，之后没有改动可存')
  await shot('saved')

  // ── 改一条、去掉一条，草稿切走再回来还在 ──
  await tap(inEntry(1, 'wl-mk-entry-open'))
  await waitFor(session, exists('wl-mk-entry-desc'))
  await setReactInput(session, input('wl-mk-entry-desc'), '改过的说明')
  await tapId('wl-mk-dialog-done')
  await dialogGone()
  await tap(inEntry(0, 'wl-mk-entry-remove'))
  await waitFor(session, `${entryCount} === 1`)
  check(!(await session.evaluate(exists('wl-mk-dialog'))), '点 ✕ 只去掉，不打开编辑框')
  const status = await session.evaluate(textOf('wl-mk-status'))
  check(status.includes('改了 1') && status.includes('去掉 1'), `应说改了什么，实得 ${status}`)
  await tapId('wl-mk-back')
  await tapId('wl-mk-start')
  await waitFor(session, `${entryCount} === 1`)
  check((await session.evaluate(textOf('wl-mk-status'))) === status, '回来时草稿应还在')
  await tapId('wl-mk-save')
  await waitFor(session, exists('wl-mk-written'))
  const again = await readJson(MINE)
  check(
    again.workflows.length === 1 && again.workflows[0].description === '改过的说明',
    '应写下改过的',
  )
  pass('改了什么写在底栏，切走再回来草稿还在，保存后磁盘跟着变')

  // ── 换到已有清单的文件夹：读进来接着改 ──
  await chooseFolder(OTHER, 'folder')
  await waitFor(session, exists('wl-mk-read-in'))
  check(
    (await session.evaluate(`${ENTRIES}.map((el) => el.textContent).join()`)).includes(
      '原来就有的',
    ),
    '应列出那份清单里的',
  )
  await waitFor(session, gone('wl-picker'))
  await shot('read-in')
  const kept = await readJson(join(OTHER, 'wflite.json'))
  check(kept.name === '另一份', '只是打开不该改它')
  pass('换到已有清单的文件夹，读进来接着改')

  // ── 读不出来的清单：说原因，不给保存、不覆盖 ──
  const broken = join(SCRATCH, 'broken')
  await mkdir(broken, { recursive: true })
  await writeFile(join(broken, 'wflite.json'), '{ 手改坏了')
  await chooseFolder(broken)
  await waitFor(session, `${textOf('wl-mk-problem')}.includes('wflite.json')`)
  await waitFor(session, gone('wl-mk-read-in'))
  check(!(await session.evaluate(enabled('wl-mk-save'))), '读不出来的清单不该能覆盖')
  await shot('problem')
  pass('读不出来的清单说出原因，不给保存')
  console.log(`通过 ${step} 项`)
} catch (error) {
  if (session !== undefined) {
    await screenshot(session, 'cdp-source-maker/failed.png').catch(() => {})
  }
  throw error
} finally {
  session?.close()
  await env.stop()
  await rm(join(SCRATCH, 'home'), { recursive: true, force: true }).catch(() => {})
}
