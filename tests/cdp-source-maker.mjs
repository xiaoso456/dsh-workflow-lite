/**
 * 「制作自己的来源」：真浏览器里走一遍，结论以磁盘上的 `wflite.json` 为准。
 * 页面上的点击一律用真鼠标（移过去、按下、松开）：`el.click()` 会跳过按下那一刻的样子，点不中也测不出来。
 *
 * 自备一次性实例（来源存在它的数据目录里）。
 * 要一个带 DevTools 端口的 Chrome（`node tests/lib/cdp-chrome-launch.mjs 9222`）；改了代码先 `pnpm run build`。
 *
 * usage: node --experimental-strip-types tests/cdp-source-maker.mjs
 */

import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_SOURCES } from '../src/host/remote/store.ts'
import { saveGraph, sleep } from './lib/big-canvas.mjs'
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
const SOURCES = join(SCRATCH, 'data', 'sources')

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
const ENTRIES = `[...document.querySelectorAll('[data-testid^="wl-src-entry-"]')]`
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
/** 磁盘上有几个自己做的来源。 */
const folders = () => readdir(SOURCES).catch(() => [])

await rm(SCRATCH, { recursive: true, force: true })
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
    return { ...point, inside: el.contains(top), top: top?.closest('[data-testid]')?.dataset.testid ?? '' }
  })()`)
  check(hit.inside, `点不到 ${expression}：那一处是 ${hit.top}`)
  return { x: hit.x, y: hit.y }
}
/** 用真鼠标点它、停到它上面。 */
const tap = async (expression, at) => mouseClick(session, await pointOn(expression, at))
const hover = async (expression) =>
  session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await pointOn(expression)) })
const tapId = (testId) => tap(byId(testId))
/** 第几条；它的图标、名字和说明、版本是前三格。 */
const row = (at) => `${ENTRIES}[${at}]`
const cell = (at, n) => `${row(at)}?.children[${n}]`
/** 第几条里的一颗按钮。 */
const inEntry = (at, testId) => `${ENTRIES}[${at}]?.querySelector('[data-testid="${testId}"]')`
/** 编辑框里的一颗按钮（背后「工作流」页也挂着一排标签）。 */
const inDialog = (testId) => `${byId('wl-mk-dialog')}?.querySelector('[data-testid="${testId}"]')`
const dialogGone = () => waitFor(session, gone('wl-mk-dialog'))

/** 左栏里的来源（名字）。 */
const SIDE = `[...document.querySelectorAll('[data-testid="wl-disc-source"]')]`
const inSide = (name) => `${SIDE}.find((el) => el.textContent.includes(${JSON.stringify(name)}))`
const titleIs = (testId, want) => waitFor(session, `${textOf(testId)} === ${JSON.stringify(want)}`)
/** 在「添加」里新建一个：标题直接在改名。 */
const NAMING = `document.activeElement?.dataset.testid === 'wl-disc-title-input'`
async function start() {
  await tapId('wl-disc-add-open')
  await tapId('wl-mk-start')
  await waitFor(session, NAMING)
}
/** 磁盘上等到它变成这样（改动当场写，不用保存）。 */
async function onDisk(file, test, message) {
  for (let tries = 0; tries < 60; tries += 1) {
    const now = await readJson(file).catch(() => null)
    if (now !== null && test(now)) return now
    await sleep(50)
  }
  throw new Error(`FAIL: ${message}；实得 ${await readFile(file, 'utf8')}`)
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
  await waitFor(session, NAMING)
  check((await session.evaluate(`${SIDE}.length`)) === 1, '左栏应当场多出这个来源')
  check(await session.evaluate(exists('wl-mk-empty')), '一条都没有时应有空状态')
  const [made] = await folders()
  const MINE = join(SOURCES, made, 'wflite.json')
  check((await readJson(MINE)).name === '我的来源', '名字先代填')
  await shot('naming')
  await session.send('Input.insertText', { text: '团队工作流' })
  await pressKey(session, 'Enter')
  await titleIs('wl-disc-title', '团队工作流')
  await onDisk(MINE, (now) => now.name === '团队工作流', '改的名字应当场写下')
  await waitFor(session, `${inSide('团队工作流')} !== undefined`)
  await shot('empty')
  pass('「开始制作」当场多出一个空的来源，标题直接在改名，回车就写进文件')

  // ── 点一下标题、点铅笔都直接改；Esc 撤回 ──
  for (const target of ['wl-disc-title', 'wl-disc-title-rename']) {
    await tapId(target)
    await waitFor(session, NAMING)
    await session.send('Input.insertText', { text: '不要这个' })
    await pressKey(session, 'Escape')
    await titleIs('wl-disc-title', '团队工作流')
  }
  check(await session.evaluate(exists('wl-discover')), 'Esc 只退出改名')
  pass('点标题、点铅笔一次就能改名，Esc 撤回')

  // ── 说明：点了直接改 ──
  const describedAs = (want) => titleIs('wl-disc-desc', want)
  await tapId('wl-disc-desc')
  await waitFor(session, `document.activeElement === ${byId('wl-mk-desc')}`)
  await session.send('Input.insertText', { text: '打错了' })
  await pressKey(session, 'Escape')
  await describedAs('写一句说明，别人添加后会看到')
  check(await session.evaluate(exists('wl-discover')), 'Esc 只退出说明')
  await tapId('wl-disc-desc')
  await session.send('Input.insertText', { text: '团队常用' })
  await pressKey(session, 'Enter')
  await onDisk(MINE, (now) => now.description === '团队常用', '回车应存下说明')
  await tapId('wl-disc-desc')
  await session.send('Input.insertText', { text: '的两张' })
  await tap(`document.querySelector('[data-testid="wl-mk-empty"]')`)
  await onDisk(MINE, (now) => now.description === '团队常用的两张', '点别处应存下说明')
  await describedAs('团队常用的两张')
  pass('点说明直接改：回车、点别处存下，Esc 撤回')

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
  check(await session.evaluate(exists('wl-discover')), 'Esc 只收下拉，不关工作流中心')
  await onDisk(MINE, (now) => now.workflows.length === 1, '加一条就写一条')
  pass('「从本机选」填好名称、版本、地址和标签，加过的、没版本的点不了')

  // ── 一行里点哪儿都打开编辑框：图标、说明、空白处、版本、铅笔 ──
  for (const [what, target, at] of [
    ['图标', cell(0, 0)],
    ['名称', cell(0, 1), { x: 0.05, y: 0.25 }],
    ['说明', cell(0, 1), { x: 0.05, y: 0.8 }],
    ['中间空白', cell(0, 1), { x: 0.9, y: 0.5 }],
    ['版本', cell(0, 2)],
    ['铅笔', inEntry(0, 'wl-mk-entry-pencil')],
  ]) {
    await tap(target, at)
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
  check(await session.evaluate(exists('wl-discover')), 'Esc 只收编辑框')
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

  const saved = await onDisk(MINE, (now) => now.workflows.length === 2, '手动填的应当场写下')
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
  const pane = await session.evaluate(textOf('wl-discover'))
  check(pane.includes(MINE.replaceAll('\\', '/')), '来源页应写着文件在哪')
  check(pane.includes('本机已有') && !pane.includes('包地址不对'), '本机的那条应认出来')

  // ── 预览：文件全文 ──
  await tapId('wl-mk-preview')
  await waitFor(session, `${textOf('wl-viewer-body')}.includes('report.wflite.zip')`)
  await shot('preview')
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-doc'))
  pass('写下的清单对得上，「预览」给出全文')

  // ── 改一条：整页不闪，别的行每一帧都在原位 ──
  await session.evaluate(`(() => {
    const frames = (window.__stay = [])
    window.__staying = true
    const page = ${byId('wl-discover')}
    const parts = {
      title: ${byId('wl-disc-title')},
      description: ${byId('wl-disc-desc')},
      first: ${row(0)},
      second: ${row(1)},
    }
    const tick = () => {
      frames.push(Object.entries(parts).map(([key, el]) => {
        let alpha = 1
        for (let up = el; up !== null && up !== page.parentElement; up = up.parentElement)
          alpha *= Number(getComputedStyle(up).opacity)
        const box = el.getBoundingClientRect()
        return [key, el.isConnected, Math.round(box.left), Math.round(box.top), alpha].join(' ')
      }))
      if (window.__staying) requestAnimationFrame(tick)
    }
    tick()
  })()`)
  await tap(cell(1, 0))
  await waitFor(session, exists('wl-mk-entry-desc'))
  await setReactInput(session, input('wl-mk-entry-desc'), '改过的说明')
  await tapId('wl-mk-dialog-done')
  await dialogGone()
  await onDisk(MINE, (now) => now.workflows[1]?.description === '改过的说明', '「完成」应当场写下')
  await sleep(500)
  const stay = await session.evaluate('(window.__staying = false, window.__stay)')
  const moved = [...new Set(stay.flat())]
  check(moved.length === 4, `改一条时别的动了：${moved.join(' → ')}`)
  pass('改一条点「完成」就写下，标题、说明、每一行都不动、不闪')

  // ── ✕ 先问；搜着别的时新加的也看得见 ──
  await tap(inEntry(0, 'wl-mk-entry-remove'))
  await waitFor(session, exists('wl-mk-entry-remove-confirm-pop'))
  await shot('remove-entry')
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-entry-remove-confirm-pop'))
  check((await readJson(MINE)).workflows.length === 2, '取消不该去掉')
  await tap(inEntry(0, 'wl-mk-entry-remove'))
  await tapId('wl-mk-entry-remove-confirm')
  await onDisk(MINE, (now) => now.workflows.length === 1, '确认后应从文件里去掉')
  await waitFor(session, `${entryCount} === 1`)
  await setReactInput(session, input('wl-disc-search'), '没有这个')
  await waitFor(session, `${entryCount} === 0`)
  await tapId('wl-mk-local')
  await tapId('wl-mk-local-item-代码审查')
  await waitFor(session, `${entryCount} === 2`)
  await pressKey(session, 'Escape')
  await waitFor(session, gone('wl-mk-local-menu'))
  check((await folders()).length === 1, '改的是原来那个，不该多出一个')
  pass('✕ 问过才去掉；搜着别的时新加的也看得见')
  await shot('saved')

  // ── 每次开始制作都是新的一份 ──
  await start()
  check((await session.evaluate(entryCount)) === 0, '新做的不该带着以前的内容')
  check((await folders()).length === 2, '应是另一份')
  // 左栏换来换去：右栏是同一套元素，只换里面的字。
  await pressKey(session, 'Escape')
  await waitFor(session, exists('wl-disc-title'))
  await session.evaluate(`(() => {
    window.__kept = ['wl-disc-title', 'wl-disc-desc', 'wl-disc-search', 'wl-mk-local', 'wl-src-entries', 'wl-disc-remove']
      .map((id) => [id, document.querySelector('[data-testid="' + id + '"]')])
  })()`)
  const kept = async (when) => {
    const lost = await session.evaluate(
      '(() => window.__kept.filter(([, el]) => !el?.isConnected).map(([id]) => id).join())()',
    )
    check(lost === '', `${when}右栏不该重挂：${lost}`)
  }
  await tap(inSide('团队工作流'))
  await titleIs('wl-disc-title', '团队工作流')
  await waitFor(session, `${entryCount} === 2`)
  await kept('换到另一个来源，')
  await tap(inSide('我的来源'))
  await titleIs('wl-disc-title', '我的来源')
  await kept('换回来，')
  check(!(await session.evaluate(NAMING)), '再打开它不该又在改名')
  await tapId('wl-disc-remove')
  await tapId('wl-disc-remove-confirm')
  await waitFor(session, `${SIDE}.length === 1`)
  check(
    (await session.evaluate(`${byId('wl-discover')}.innerText`)).includes('本地'),
    '左栏应按位置分组',
  )
  pass('每次「开始制作」都是新的一份，原来的不动')

  // ── 本机的 wflite.json 选进来，也是一个能改的来源 ──
  const given = join(SCRATCH, 'wflite.json')
  await writeFile(given, JSON.stringify({ ...saved, name: '别处拿来的' }))
  await tapId('wl-disc-add-open')
  await waitFor(session, `document.querySelector('[data-testid="wl-pack-file"]') !== null`)
  const pickFile = async (file) => {
    const { root } = await session.send('DOM.getDocument', {})
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-testid="wl-pack-file"]',
    })
    await session.send('DOM.setFileInputFiles', { nodeId, files: [file] })
  }
  const other = join(SCRATCH, 'other.json')
  await writeFile(other, '{ "a": 1 }')
  await pickFile(other)
  await waitFor(session, `${textOf('wl-disc-add-error')}.includes('源清单')`)
  await pickFile(given)
  await titleIs('wl-disc-title', '别处拿来的')
  check(await session.evaluate(exists('wl-disc-title-rename')), '选进来的应能改')
  check((await folders()).length === 2, '应另存成一个')
  pass('选本机的 wflite.json 也加成来源；别的 JSON 说不是')

  // ── 手改坏了：说原因，存不进去、不覆盖 ──
  await writeFile(MINE, '{ 手改坏了')
  await tap(inSide('团队工作流'))
  await titleIs('wl-disc-title', '团队工作流')
  await tapId('wl-disc-title')
  await waitFor(session, NAMING)
  await session.send('Input.insertText', { text: '存不进去' })
  await pressKey(session, 'Enter')
  await waitFor(session, exists('wl-disc-broken'))
  await sleep(300)
  check((await readFile(MINE, 'utf8')) === '{ 手改坏了', '读不出来的文件不该覆盖')
  check(await session.evaluate(NAMING), '没存成应留在改名')
  await shot('problem')
  await pressKey(session, 'Escape')
  await titleIs('wl-disc-title', '团队工作流')
  pass('清单手改坏了：说出原因，不覆盖')

  // ── 移除：连文件一起删 ──
  await tapId('wl-disc-remove')
  await waitFor(session, `${textOf('wl-disc-remove-confirm-pop')}.includes('一起删掉')`)
  await shot('remove')
  await tapId('wl-disc-remove-confirm')
  await waitFor(session, `${SIDE}.length === 1`)
  check((await folders()).length === 1, '移除后文件应一起删掉')
  pass('移除自己做的来源，连它的文件一起删')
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
