/**
 * 触发卡片的浏览器验收：自备一次性实例（假模型、一次性的家、随机端口，不用 `DSH_WEB_TOKEN`），
 * 建一张带触发卡片的工作流，在真浏览器里走一遍：卡片与面板、没选工作区时开不了、开关与下一次时间、
 * 立即触发（新建会话、消息到达模型）、触发记录、改规则（时间轴、常用规则）、从步骤库拖入、实例概览与工作流中心里的来源；
 * 第二张图走常驻触发源：监视（打开开关就跑 → 程序打出一行 ::trigger:: → 过关键字发进会话 → 最近的输出
 * → 改了命令照新命令重启）、HTTP（改触发端口、地址与令牌、令牌不对 401、请求到达模型、发一条测试请求）、
 * 换成定时检查（判定、分两步、命令模板、试运行）；
 * 接续触发（在列表里选等哪个工作流、搜索、那边一个实例结束后消息到达模型），以及工作流中心「触发」页
 * （列出各工作流的卡片、触发记录、全部暂停与恢复、右栏头部的开关、在画布上打开并选中）。
 * 卡片的开关和设置都写在图里：测试里要绕过界面改它们时，和画布一样改图（{@link patchCard}）。
 * 结论以磁盘 / RPC 为准；截图落在 `tests/runs/trigger/`，给人看一眼样子。
 *
 * 假模型不调工具，所以「模型带着触发编号编译 → 实例认领来源」这一段不在这里（见 `tests/host/triggers.spec.ts`）；
 * 实例的来源是直接在同一个数据目录里建一个带来源的实例来看界面。
 *
 * 前置：一个带 DevTools 端口的 Chrome（`node tests/lib/cdp-chrome-launch.mjs 9222`），`pnpm run build` 过。
 * usage: node --experimental-strip-types tests/cdp-triggers.mjs
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RunService } from '../src/host/runs/service.ts'
import { DATABASE_FILE, PluginDatabase } from '../src/host/store/database.ts'
import { assetsDir } from '../src/host/store/paths.ts'
import { createRepository } from '../src/host/store/repository.ts'
import { newFireId, TriggerStore } from '../src/host/triggers/store.ts'
import {
  bootToCanvas,
  centerOf,
  dragItemTo,
  mouseClick,
  pressKey,
  pressShortcut,
  revealHubRow,
  setReactInput,
  settleAnimations,
} from './lib/canvas-harness.mjs'
import { openPage, waitFor } from './lib/cdp-session.mjs'
import { rpc } from './lib/web-session.mjs'
import { installShotsCookie, SHOTS_SESSION_TITLE, startShotsEnv } from './support/shots-env.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const RUNS = join(HERE, 'runs')
const DATA_DIR = join(RUNS, 'trigger-data')
const SHOTS_HOME = join(RUNS, 'trigger-home')
const OUT = join(RUNS, 'trigger')
const NAME = '夜间巡检'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const clickTestId = (id) => `document.querySelector('[data-testid="${id}"]')?.click()`
/** 往 Cron 第一格里粘贴一整条表达式（编辑器自己拆进五格）。 */
const pasteCron = (expression) =>
  `(() => { const data = new DataTransfer(); data.setData('text', ${JSON.stringify(expression)}); document.querySelector('[data-testid="wl-trigger-cron"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) })()`
const has = (id) => `document.querySelector('[data-testid="${id}"]') !== null`
const textOf = (selector) =>
  `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').trim()`

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  — ${detail}`}`)
}

const step = (id, label, prompt, x, y) => ({
  id,
  type: 'wfNode',
  position: { x, y },
  data: { label, prompt },
})

const DOC = {
  nodes: [
    step('scan', '扫描改动', '看最近一天的提交，列出改动的模块。', 120, 220),
    step('report', '写巡检报告', '把发现的问题写成一份报告。', 460, 220),
    {
      id: 'nightly',
      type: 'wfTrigger',
      position: { x: 120, y: 90 },
      data: {
        label: '夜巡',
        source: {
          kind: 'schedule',
          schedule: { kind: 'daily', time: '02:30', weekdays: [1, 2, 3, 4, 5] },
        },
        note: '只看 src 目录，报告写中文。',
      },
    },
  ],
  edges: [
    {
      id: 'scan->report',
      source: 'scan',
      target: 'report',
      sourceHandle: null,
      targetHandle: null,
    },
  ],
  viewport: { x: 0, y: 0, zoom: 1 },
  settings: { runState: true },
}

async function capture(session, file, clip, scale = 1) {
  await settleAnimations(session, { quiet: true })
  const shot = await session.send('Page.captureScreenshot', {
    format: 'png',
    ...(clip === undefined ? {} : { clip: { ...clip, scale } }),
  })
  await writeFile(join(OUT, file), Buffer.from(shot.data, 'base64'))
  console.log('shot', file)
}

const scheme = (value) =>
  `document.querySelector('[data-workflow-lite-view]').style.colorScheme = '${value}'`

const boxOf = (selector, pad = 24) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} };
})()`

const CARD = '.react-flow__node[data-id="nightly"]'

/** 第二张图：一张监视、一张 HTTP。 */
const NAME2 = '日志报警'
const TAIL = '.react-flow__node[data-id="tail"]'
const HOOK = '.react-flow__node[data-id="hook"]'
/** 命令在卡片目录里跑，脚本就放在那里。 */
const COMMAND = 'node emit.mjs'
/** 监视程序：先打两行日志（一行带关键字也不触发），再打一行 ::trigger:: 事件，然后一直等着。 */
const EMIT = `console.log('INFO 启动好了')
console.log('ERROR 只是日志')
setTimeout(() => console.log('::trigger:: ERROR pay timeout'), 1500)
setInterval(() => {}, 1000)
process.on('SIGTERM', () => process.exit(0))
`
const DOC2 = {
  nodes: [
    step('triage', '分析报错', '找出是哪个模块出的问题。', 120, 260),
    {
      id: 'tail',
      type: 'wfTrigger',
      position: { x: 120, y: 90 },
      data: {
        label: '日志报错',
        source: { kind: 'listen', command: COMMAND },
        note: '找出是哪个模块的问题。',
        filter: { merge: 1, include: ['ERROR'] },
      },
    },
    {
      id: 'hook',
      type: 'wfTrigger',
      position: { x: 460, y: 90 },
      // 上一次的会话还在跑也照样触发（HTTP 发出的会话还开着时，接续那一段要能发出去）。
      data: { label: 'CI 通知', source: { kind: 'http' }, launch: { overlap: 'parallel' } },
    },
  ],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  settings: { runState: true },
}

/** 一个这会儿没人用的端口。 */
/**
 * 点面板顶上的「启用」开关。面板换卡片时新旧两块交叉淡入，那一会儿有两个开关：
 * 等旧的那块摘掉、只剩一个再点，免得点到上一张卡片的开关。
 */
async function clickEnable(session) {
  await waitFor(
    session,
    `document.querySelectorAll('[data-testid="wl-trigger-enable"]').length === 1`,
  )
  await session.evaluate(clickTestId('wl-trigger-enable'))
}

async function freePort() {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** 等到 `rpc('trigger/list')` 里这张卡片满足条件；超时返回最后一次看到的。 */
async function waitTrigger(workflow, node, ok, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  let view
  while (Date.now() < deadline) {
    view = (await rpc('trigger/list', { workflow })).triggers.find((item) => item.node === node)
    if (view !== undefined && ok(view)) return view
    await sleep(500)
  }
  return view
}

/** 图里这张卡片现在的样子（开关、工作区、shell、HTTP 地址和令牌都写在卡片上）。 */
async function cardData(workflow, node) {
  const loaded = await rpc('graph/load', { name: workflow })
  return loaded.document.nodes.find((item) => item.id === node)?.data
}

/**
 * 从外面改图里的一张卡片（像模型用工具改图）；值写 undefined 是去掉那一项。
 * 画布开着的话，窗口回到前台时才看磁盘，所以改完发一次 focus 让它同步过来，免得之后拿旧图存回去。
 */
async function patchCard(workflow, node, patch) {
  const loaded = await rpc('graph/load', { name: workflow })
  const document = structuredClone(loaded.document)
  const card = document.nodes.find((item) => item.id === node)
  card.data = JSON.parse(JSON.stringify({ ...card.data, ...patch }))
  await rpc('graph/save', { name: workflow, document, baseHash: loaded.hash })
  if (session !== undefined) {
    await session.evaluate(`window.dispatchEvent(new Event('focus'))`).catch(() => {})
    await sleep(800)
  }
  return cardData(workflow, node)
}

/** 等假模型收到一条含 `pattern` 的请求；返回那之后收到的全部请求体。 */
async function waitModel(mock, from, pattern, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const body = JSON.stringify(mock.requests.slice(from))
    if (pattern.test(body)) return body
    await sleep(500)
  }
  return JSON.stringify(mock.requests.slice(from))
}

await mkdir(OUT, { recursive: true })
await rm(SHOTS_HOME, { recursive: true, force: true })
await rm(DATA_DIR, { recursive: true, force: true })
const env = await startShotsEnv({
  dataDir: DATA_DIR,
  workspaceDir: join(RUNS, 'trigger-ws'),
  home: SHOTS_HOME,
})
const WORKSPACE = env.workspaceDir
let session
try {
  session = await openPage()
  await session.send('Network.enable').catch(() => {})
  await session.send('Network.clearBrowserCookies').catch(() => {})
  await installShotsCookie(session, env.base, env.cookie)
  await rpc('graph/delete', { name: NAME }).catch(() => {})
  await rpc('graph/create', { name: NAME })
  const disk = await rpc('graph/load', { name: NAME })
  const saved = await rpc('graph/save', { name: NAME, document: DOC, baseHash: disk.hash })
  const problems = (saved.problems ?? []).filter((p) => p.level !== 'hint')
  check('带触发卡片的图能存、没有问题', problems.length === 0, JSON.stringify(problems))

  const first = await rpc('trigger/list', { workflow: NAME })
  check(
    '宿主：列出这张卡片，关着',
    first.triggers.length === 1 && first.triggers[0].state === 'off',
    JSON.stringify(first),
  )

  await bootToCanvas(session, NAME, { width: 1600, height: 960, sessionTitle: SHOTS_SESSION_TITLE })
  await sleep(1500)
  await session.evaluate(clickTestId('wl-fit'))
  await sleep(1200)

  check('画布上有触发卡片', await session.evaluate(`document.querySelector('${CARD}') !== null`))
  const cardText = await session.evaluate(textOf(CARD))
  check(
    '卡片写着名字、几点、触发方式、状态',
    /夜巡/.test(cardText) &&
      /02:30/.test(cardText) &&
      /定时/.test(cardText) &&
      /已停用/.test(cardText),
    cardText,
  )
  const lit = await session.evaluate(
    `[...document.querySelectorAll('${CARD} [data-testid="wl-trigger-glance"] i[data-on="true"]')].map((day) => day.textContent).join('')`,
  )
  check('速览：一周七格里亮着周一到周五', lit === '一二三四五', lit)
  const handles = await session.evaluate(
    `document.querySelectorAll('${CARD} .react-flow__handle').length`,
  )
  check('卡片没有连接点', handles === 0, String(handles))

  await session.evaluate(scheme('light'))
  await sleep(400)
  await capture(session, 'template-light.png')
  await capture(session, 'card-off-light.png', await session.evaluate(boxOf(CARD)), 2)
  await session.evaluate(scheme('dark'))
  await sleep(400)
  await capture(session, 'card-off-dark.png', await session.evaluate(boxOf(CARD)), 2)
  await session.evaluate(scheme('light'))

  check(
    '卡片上没有开关',
    await session.evaluate(`document.querySelector('${CARD} [role="switch"]') === null`),
  )
  check(
    '状态小标在标题右边',
    await session.evaluate(`(() => {
      const title = document.querySelector('${CARD} [data-testid="wl-trigger-title"]').getBoundingClientRect();
      const pill = document.querySelector('${CARD} [data-testid="wl-trigger-state"]').getBoundingClientRect();
      return pill.left >= title.right && Math.abs((pill.top + pill.bottom) / 2 - (title.top + title.bottom) / 2) < 3;
    })()`),
  )
  // 没选工作区就开（面板里的开关）：开不了，提示原因，把「工作区」带到眼前。
  await mouseClick(session, await centerOf(session, `${CARD} [data-testid="wl-trigger"]`))
  await waitFor(
    session,
    `((el) => (el?.value ?? el?.textContent))(document.querySelector('[data-testid="wl-trigger-name"]')) === '夜巡' && document.querySelector('[data-testid="wl-trigger-enable"]') !== null`,
  )
  await sleep(500)
  await clickEnable(session)
  await sleep(1500)
  const toast = await session.evaluate(textOf('[role="status"]'))
  const afterRefuse = await rpc('trigger/list', { workflow: NAME })
  check(
    '没选工作区开不了，并说出原因',
    afterRefuse.triggers[0].enabled === false && toast !== '',
    toast,
  )
  check(
    '开不了时打开这张卡片的面板',
    await session.evaluate(`document.querySelector('[data-testid="wl-trigger-status"]') !== null`),
  )
  await sleep(600)
  const workspaceSeen = await session.evaluate(`(() => {
    const field = document.querySelector('[data-testid="wl-trigger-workspace"]');
    const panel = document.querySelector('[data-testid="wl-inspector"]');
    if (!field || !panel) return null;
    const f = field.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    return { inside: f.top >= p.top && f.bottom <= p.bottom - 40, focused: field.contains(document.activeElement) || field === document.activeElement };
  })()`)
  check(
    '开不了时把「工作区」带到眼前、焦点落上去',
    workspaceSeen?.inside === true && workspaceSeen.focused === true,
    JSON.stringify(workspaceSeen),
  )
  await capture(session, 'panel-off-light.png')

  // 面板：工作区下拉里有当前工作区。
  const workspaceSelect = await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-workspace"]') !== null`,
  )
  check('面板里有工作区选择', workspaceSelect)
  const set = await patchCard(NAME, 'nightly', { workspace: WORKSPACE })
  check('图里存下工作区', set?.workspace === WORKSPACE, JSON.stringify(set))
  await sleep(5500)

  // 再开：等待中，卡片上写下一次。
  await clickEnable(session)
  await sleep(1500)
  const on = await rpc('trigger/list', { workflow: NAME })
  check('这个进程在负责触发', on.owner?.mine === true, JSON.stringify(on.owner))
  check(
    '开关打开后是等待中，有下一次时间',
    on.triggers[0].state === 'waiting' && typeof on.triggers[0].next === 'number',
    JSON.stringify(on.triggers[0]),
  )
  const cardOn = await session.evaluate(textOf(CARD))
  check('卡片写着等待中和下一次', /等待中/.test(cardOn) && /下一次/.test(cardOn), cardOn)
  await capture(session, 'card-on-light.png', await session.evaluate(boxOf(CARD)), 2)
  await session.evaluate(scheme('dark'))
  await sleep(400)
  await capture(session, 'card-on-dark.png', await session.evaluate(boxOf(CARD)), 2)
  await capture(session, 'panel-on-dark.png')
  await session.evaluate(scheme('light'))
  await sleep(300)

  // 立即触发一次，带背景信息：点按钮浮出小卡，写背景信息再点「触发」；假模型收到消息，记录里多一条。
  check(
    '背景信息不常驻在面板里',
    await session.evaluate(`document.querySelector('[data-testid="wl-trigger-info"]') === null`),
  )
  await session.evaluate(clickTestId('wl-trigger-fire'))
  await waitFor(session, `document.querySelector('[data-testid="wl-trigger-fire-pop"]') !== null`)
  await sleep(300)
  check(
    '小卡打开时焦点在背景信息里',
    await session.evaluate(
      `document.activeElement === document.querySelector('[data-testid="wl-trigger-info"]')`,
    ),
  )
  await capture(session, 'fire-pop-light.png')
  const served = env.mock.requests.length
  await session.evaluate(`(() => {
    const el = document.querySelector('[data-testid="wl-trigger-info"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, '昨晚 CI 挂了两次，重点看 build 脚本。');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-fire-send'))
  const deadline = Date.now() + 40_000
  while (env.mock.requests.length === served && Date.now() < deadline) await sleep(500)
  check('立即触发：消息发到了模型', env.mock.requests.length > served)
  const body = JSON.stringify(env.mock.requests.slice(served))
  check(
    '消息里有触发说明、背景信息和 fire 编号',
    /只看 src 目录/.test(body) &&
      /昨晚 CI 挂了两次/.test(body) &&
      /fire=f-\d{8}-\d{6}-[0-9a-f]{4}/.test(body),
  )
  await sleep(1500)
  const fireResult = await session.evaluate(textOf('[data-testid="wl-trigger-state-text"]'))
  check('状态行上写着已发进会话', /已发进会话/.test(fireResult), fireResult)
  await sleep(4000)
  const fireLater = await session.evaluate(textOf('[data-testid="wl-trigger-state-text"]'))
  check('「已发进会话」几秒后自己消失，回到状态', /等待中/.test(fireLater), fireLater)
  const history = await rpc('trigger/history', { workflow: NAME, node: 'nightly' })
  check(
    '宿主：触发记录里有一条已发出的',
    history.fires.length === 1 &&
      history.fires[0].outcome === 'sent' &&
      history.fires[0].channel === 'now' &&
      typeof history.fires[0].session === 'string',
    JSON.stringify(history.fires),
  )
  await sleep(5500)
  const rows = await session.evaluate(
    `document.querySelectorAll('[data-testid="wl-trigger-history"] li[data-outcome]').length`,
  )
  check('面板的触发记录列出这一条', rows === 1, String(rows))
  await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-history"]')?.scrollIntoView({ block: 'end' })`,
  )
  await sleep(500)
  await capture(session, 'panel-history-light.png')

  // 点一条记录看详情；Esc 关掉。
  await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-history"] [data-testid="wl-trigger-fire"]').click()`,
  )
  await waitFor(session, has('wl-trigger-fire-dialog'))
  await sleep(600)
  const fireOutcome = await session.evaluate(textOf('[data-testid="wl-trigger-fire-outcome"]'))
  check('点一条记录打开这次触发的详情', fireOutcome === '已发出', fireOutcome)
  await capture(session, 'fire-dialog-light.png')
  await pressKey(session, 'Escape')
  await waitFor(session, `!(${has('wl-trigger-fire-dialog')})`)
  await sleep(400)

  // 「全部记录」：到工作流中心「触发」页、选中这张卡片；Esc 关掉回到画布。
  await session.evaluate(clickTestId('wl-trigger-history-all'))
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-trg-page"]') !== null`)
  await sleep(800)
  const pickedRow = await session.evaluate(
    `document.querySelector('[data-testid="wl-hub-trg"][aria-current="true"]')?.dataset.value ?? ''`,
  )
  check('「全部记录」打开「触发」页并选中这张卡片', pickedRow === `${NAME}/nightly`, pickedRow)
  await pressKey(session, 'Escape')
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-trg-page"]') === null`)
  await sleep(600)

  // 面板只放摘要：保护是一行，点开对话框改；改的是草稿，「保存」才写进图。
  check(
    '面板里没有保护的开关和数字框（在对话框里）',
    await session.evaluate(
      `document.querySelector('[data-testid="wl-inspector"] [data-testid="wl-trigger-overlap"]') === null`,
    ),
  )
  const guardBefore = await session.evaluate(textOf('[data-testid="wl-trigger-guard-summary"]'))
  check('保护的摘要写着缺省的几项', /运行中跳过/.test(guardBefore), guardBefore)
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-guard"]'))
  await waitFor(session, has('wl-trigger-guard-dialog'))
  await sleep(500)
  await capture(session, 'guard-dialog-light.png')
  check(
    '「上一次还没跑完时」缺省是跳过，「最多排几个」收着',
    await session.evaluate(
      `document.querySelector('[data-testid="wl-trigger-overlap-skip"]')?.getAttribute('aria-checked') === 'true' && document.querySelector('[data-testid="wl-trigger-queue-max"]') === null`,
    ),
  )
  await session.evaluate(clickTestId('wl-trigger-overlap-queue'))
  await sleep(500)
  check('选了排队，展开「最多排几个」', await session.evaluate(has('wl-trigger-queue-max')))
  check(
    '对话框里改了还没写进图',
    /运行中跳过/.test(await session.evaluate(textOf('[data-testid="wl-trigger-guard-summary"]'))),
  )
  await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-guard-dialog"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  )
  await sleep(500)
  check('有没保存的改动时 Esc 不关对话框', await session.evaluate(has('wl-trigger-guard-dialog')))
  await session.evaluate(clickTestId('wl-trigger-guard-dialog-save'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-guard-dialog"]') === null`,
  )
  await sleep(400)
  const guardAfter = await session.evaluate(textOf('[data-testid="wl-trigger-guard-summary"]'))
  check('保存后摘要变成运行中排队', /运行中排队/.test(guardAfter), guardAfter)

  // 触发条件：点摘要那一行，对话框打开、焦点落在触发条件上。
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-condition-edit"]'))
  await waitFor(session, has('wl-trigger-notes-dialog'))
  await sleep(500)
  check(
    '点「触发条件」打开后焦点在触发条件上',
    await session.evaluate(
      `document.activeElement === document.querySelector('[data-testid="wl-trigger-condition"]')`,
    ),
  )
  await setReactInput(session, '[data-testid="wl-trigger-condition"]', '只有工作日才跑')
  await sleep(200)
  await pressShortcut(session, 'Enter')
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-notes-dialog"]') === null`,
  )
  await sleep(400)
  const conditionShown = await session.evaluate(
    textOf('[data-testid="wl-trigger-condition-edit-summary"]'),
  )
  check(
    'Ctrl+Enter 保存，面板摘要写着触发条件',
    conditionShown === '只有工作日才跑',
    conditionShown,
  )

  // 改规则：点画布卡片的速览打开「触发方式」，换成每隔；保存后卡片上的字才变。
  await mouseClick(
    session,
    await centerOf(session, `${CARD} [data-testid="wl-trigger-glance-edit"]`),
  )
  await waitFor(session, has('wl-trigger-source-dialog'))
  await sleep(600)
  const headSay = await session.evaluate(
    textOf('[data-testid="wl-trigger-source-dialog"] header [data-testid="wl-trigger-rule-title"]'),
  )
  check('「触发方式」对话框头部写着什么时候执行', /执行/.test(headSay), headSay)
  // 每天几点：时间轴排出接下来 7 天、标出下一次；加一个时刻后头部那句话写两个时刻；「周末」一键选好星期。
  const weekShown = await session.evaluate(
    `(() => { const root = document.querySelector('[data-testid="wl-trigger-upcoming"]'); return [root.querySelectorAll('[data-ahead]').length, root.querySelectorAll('[data-next="true"]').length].join() })()`,
  )
  check('时间轴排出 7 天、标出一个下一次', weekShown === '7,1', weekShown)
  await session.evaluate(clickTestId('wl-trigger-time-add'))
  await sleep(400)
  check(
    '加了一个时刻：有两个时间框，头部那句话写两个时刻',
    (await session.evaluate(
      `document.querySelectorAll('[data-testid^="wl-trigger-time"] , input[type=time]').length`,
    )) >= 2 &&
      /\d\d:\d\d.+\d\d:\d\d/.test(
        await session.evaluate(textOf('[data-testid="wl-trigger-rule-title"]')),
      ),
  )
  await session.evaluate(clickTestId('wl-trigger-time-remove-1'))
  await session.evaluate(clickTestId('wl-trigger-days-weekend'))
  await sleep(400)
  const weekendOn = await session.evaluate(
    `['wl-trigger-day-6','wl-trigger-day-7'].every((id) => document.querySelector('[data-testid="' + id + '"]').getAttribute('aria-checked') === 'true') && document.querySelector('[data-testid="wl-trigger-day-1"]').getAttribute('aria-checked') === 'false'`,
  )
  check('点「周末」只亮六、日', weekendOn === true)
  check(
    '对不上任何常用规则时一颗都不亮（没有「自定义」）',
    await session.evaluate(
      `document.querySelector('[data-testid="wl-trigger-presets"] [aria-pressed="true"]') === null`,
    ),
  )
  // 常用规则：点「工作日 09:00」整条换掉，那一项按下去、星期只亮一到五。
  await session.evaluate(clickTestId('wl-trigger-preset-workdays'))
  await sleep(400)
  const presetOn = await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-preset-workdays"]').getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="wl-trigger-day-1"]').getAttribute('aria-checked') === 'true' && document.querySelector('[data-testid="wl-trigger-day-6"]').getAttribute('aria-checked') === 'false'`,
  )
  check('点常用规则「工作日 09:00」：按下去、只亮一到五', presetOn === true)
  await capture(session, 'source-dialog-daily-light.png')
  // Cron：整条粘贴进一格就拆进五格、头部说人话；写错一格只那一格标红。
  await session.evaluate(clickTestId('wl-trigger-kind-cron'))
  await waitFor(session, has('wl-trigger-cron-editor'))
  await session.evaluate(pasteCron('0 9 * * 1'))
  await sleep(400)
  const cronCells = await session.evaluate(
    `['wl-trigger-cron','wl-trigger-cron-hour','wl-trigger-cron-day','wl-trigger-cron-month','wl-trigger-cron-weekday'].map((id) => document.querySelector('[data-testid="' + id + '"]').value).join(' ')`,
  )
  const cronTitle = await session.evaluate(textOf('[data-testid="wl-trigger-rule-title"]'))
  check(
    '粘贴「0 9 * * 1」：五格填好、头部说人话',
    cronCells === '0 9 * * 1' && /周一/.test(cronTitle),
    `${cronCells} | ${cronTitle}`,
  )
  await session.evaluate(
    `(() => { const el = document.querySelector('[data-testid="wl-trigger-cron-hour"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '99'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await sleep(400)
  const badHour = await session.evaluate(
    `['wl-trigger-cron','wl-trigger-cron-hour'].map((id) => document.querySelector('[data-testid="' + id + '"]').getAttribute('aria-invalid')).join()`,
  )
  check('小时写成 99：只「时」那一格标红', badHour === 'false,true', badHour)
  await capture(session, 'source-dialog-cron-light.png')
  await session.evaluate(pasteCron('0 9 * * 1-5'))
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-kind-daily'))
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-kind-every'))
  await sleep(600)
  check('草稿没保存时卡片上的字不变', !/每 1 小时/.test(await session.evaluate(textOf(CARD))))
  const previewEvery = await session.evaluate(textOf('[data-testid="wl-trigger-rule-title"]'))
  check('头部那句话跟着草稿变', /1 小时/.test(previewEvery), previewEvery)
  check(
    '草稿改过：头部写「有改动，保存后生效」',
    /保存后生效/.test(await session.evaluate(textOf('[data-testid="wl-trigger-summary-state"]'))),
  )
  await capture(session, 'source-dialog-light.png')
  await session.evaluate(scheme('dark'))
  await sleep(400)
  await capture(session, 'source-dialog-dark.png')
  await session.evaluate(scheme('light'))
  await session.evaluate(clickTestId('wl-trigger-source-dialog-save'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-source-dialog"]') === null`,
  )
  await sleep(1200)
  const everyText = await session.evaluate(textOf(CARD))
  check('保存后卡片写每 1 小时', /每 1 小时/.test(everyText), everyText)
  await capture(session, 'panel-every-light.png')

  // 从步骤库再拖一张：落在画布上，是第二张触发卡片。
  await session.evaluate(clickTestId('wl-inspector-close'))
  await sleep(400)
  const libItem = await session.evaluate(
    `document.querySelector('[data-testid="wl-lib-trigger"]') !== null`,
  )
  check('步骤库「基础」里有「触发」', libItem)
  if (libItem) {
    const pane = await session.evaluate(
      `(() => { const r = document.querySelector('.react-flow__pane').getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.7), y: Math.round(r.top + r.height * 0.25) }; })()`,
    )
    await dragItemTo(session, { itemTestId: 'wl-lib-trigger', to: pane })
    await sleep(1500)
    const count = await session.evaluate(
      `document.querySelectorAll('.react-flow__node-wfTrigger').length`,
    )
    check('拖进来之后有两张触发卡片', count === 2, String(count))
    const id = await session.evaluate(
      `[...document.querySelectorAll('.react-flow__node-wfTrigger')].find((node) => node.dataset.id !== 'nightly')?.dataset.id`,
    )
    check('新触发卡片分配独立的随机 ID', /^trigger-[0-9a-f]{32}$/u.test(id ?? ''), id)
    await capture(session, 'template-two-light.png')
  }

  // 实例来源：直接在同一个数据目录里建一个带来源的实例，看概览和工作流中心。
  const runs = new RunService({ dataDir: () => DATA_DIR, validate: () => [] })
  const runDocument = (await rpc('graph/load', { name: NAME })).document
  const otherRun = await runs.prepare({
    workflow: NAME,
    document: runDocument,
    session: { id: 'trigger-session', cwd: WORKSPACE },
  })
  if (!otherRun.ok) throw new Error(JSON.stringify(otherRun))
  const prepared = await runs.prepare({
    workflow: NAME,
    document: runDocument,
    session: { id: 'trigger-session', cwd: WORKSPACE },
    origin: {
      channel: 'schedule',
      trigger: { id: 'nightly', name: '夜巡' },
      firedAt: Date.now(),
      note: '只看 src 目录，报告写中文。',
      info: '昨晚 CI 挂了两次，重点看 build 脚本。',
    },
  })
  if (!prepared.ok) throw new Error(JSON.stringify(prepared))
  const instance = prepared.result.id
  const view = '[data-testid="wl-hub-detail-view"]'
  await session.evaluate(clickTestId('wl-hub-open'))
  await waitFor(session, has('wl-hub-runs'))
  await session.evaluate(clickTestId('wl-hub-runs'))
  await revealHubRow(session, instance)
  await waitFor(session, `document.querySelector('${view}') !== null`)
  const marker = await session.evaluate(
    textOf(`[data-testid="wl-hub-run-detail"] [data-testid="wl-hub-origin"]`),
  )
  check('工作流中心的实例详情写出来源的触发器', marker.includes('夜巡'), marker)
  await capture(session, 'hub-light.png')

  const runDetail = '[data-testid="wl-hub-run-detail"]'
  const otherRow = `[data-testid="wl-hub-run"][data-value="${otherRun.result.id}"]`
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/workflow-lite/run/load' }] })
  let waitingRead
  const trackRead = session.on('Fetch.requestPaused', ({ requestId }) => {
    waitingRead = requestId
  })
  // 冷读最多等 160ms：这段时间右栏留在原实例、标着在忙；超时才切过去显示加载态。窗口太短，轮询抓不到，
  // 所以点之前挂一个观察者，记下右栏第一次标忙那一刻的样子。
  try {
    await session.evaluate(`(() => {
      const pane = document.querySelector('${runDetail}');
      window.__busyAt = null;
      const seen = new MutationObserver(() => {
        if (window.__busyAt !== null || pane.getAttribute('aria-busy') !== 'true') return;
        window.__busyAt = { id: pane.dataset.id, skeleton: pane.querySelector('[data-shape="form"]') !== null };
        seen.disconnect();
      });
      seen.observe(pane, { attributes: true, attributeFilter: ['aria-busy'] });
    })()`)
    await session.evaluate(`document.querySelector('${otherRow}').click()`)
    await waitFor(session, 'window.__busyAt !== null')
    const busyAt = await session.evaluate('window.__busyAt')
    check(
      '实例冷读时右栏先留在原实例、标着在忙，不提前挂骨架屏',
      busyAt.id === instance && !busyAt.skeleton,
      JSON.stringify(busyAt),
    )
    // 读一直没回来：过了上限就切到目标实例，不让右栏卡住。
    await waitFor(
      session,
      `document.querySelector('${runDetail}')?.dataset.id === '${otherRun.result.id}'`,
    )
  } finally {
    trackRead()
    if (waitingRead) await session.send('Fetch.continueRequest', { requestId: waitingRead })
    await session.send('Fetch.disable')
  }
  await waitFor(
    session,
    `document.querySelector('${runDetail}')?.dataset.id === '${otherRun.result.id}' && !document.querySelector('${runDetail} [data-shape="form"]')`,
  )
  check('读回来后右栏是目标实例的完整详情', true)
  await revealHubRow(session, instance)
  await session.evaluate(`document.querySelector('${view}').click()`)
  await waitFor(session, `document.querySelector('[data-testid="wl-root"]').dataset.mode === 'run'`)
  await sleep(2500)
  const origin = await session.evaluate(textOf('[data-testid="wl-run-origin"]'))
  const originNote = await session.evaluate(textOf('[data-testid="wl-run-origin-note"]'))
  const originInfo = await session.evaluate(textOf('[data-testid="wl-run-origin-info"]'))
  check('实例概览写着来源', origin === '定时触发 · 夜巡', origin)
  check(
    '实例概览带触发说明和背景信息',
    /只看 src/.test(originNote) && /昨晚 CI/.test(originInfo),
    `${originNote} | ${originInfo}`,
  )
  await capture(session, 'run-light.png')
  // 回到模板，下一张图从工作流切换器里换过去（实例视图的顶栏是实例切换）。
  await session.evaluate(clickTestId('wl-run-open-template'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-root"]').dataset.mode === 'template'`,
  )

  // ── 第二张图：常驻触发源 ─────────────────────────────────────
  const port = await freePort()
  const config = await rpc('config/get', {})
  await rpc('config/set', { revision: config.revision, set: { triggerPort: port } })
  await rpc('graph/delete', { name: NAME2 }).catch(() => {})
  await rpc('graph/create', { name: NAME2 })
  const disk2 = await rpc('graph/load', { name: NAME2 })
  await rpc('graph/save', { name: NAME2, document: DOC2, baseHash: disk2.hash })
  // 脚本放在这张卡片的目录里（命令缺省在那里跑）。
  const scripts = join(assetsDir(DATA_DIR, NAME2), 'triggers', 'tail')
  await mkdir(scripts, { recursive: true })
  await writeFile(join(scripts, 'emit.mjs'), EMIT)
  for (const node of ['tail', 'hook']) await patchCard(NAME2, node, { workspace: WORKSPACE })

  await bootToCanvas(session, NAME2, {
    width: 1600,
    height: 960,
    sessionTitle: SHOTS_SESSION_TITLE,
  })
  await sleep(1500)
  await session.evaluate(clickTestId('wl-fit'))
  await sleep(1200)
  const tailText = await session.evaluate(textOf(TAIL))
  check(
    '监听卡片写着要跑的命令和触发方式',
    /日志报错/.test(tailText) && tailText.includes('emit.mjs') && /监视/.test(tailText),
    tailText,
  )

  // 面板里点开关：直接打开，监视程序跑起来（不另外确认命令）。
  await mouseClick(session, await centerOf(session, `${TAIL} [data-testid="wl-trigger"]`))
  await waitFor(
    session,
    `((el) => (el?.value ?? el?.textContent))(document.querySelector('[data-testid="wl-trigger-name"]')) === '日志报错' && document.querySelector('[data-testid="wl-trigger-enable"]') !== null`,
  )
  await sleep(500)
  const served2 = env.mock.requests.length
  await clickEnable(session)
  const listening = await waitTrigger(NAME2, 'tail', (view) => view.state === 'listening')
  check(
    '打开开关就跑，监视程序在跑',
    listening?.enabled === true &&
      listening.state === 'listening' &&
      (await cardData(NAME2, 'tail'))?.enabled === true,
    JSON.stringify(listening),
  )
  check(
    '没有确认命令的浮层',
    await session.evaluate(`document.querySelector('[data-testid$="approve-pop"]') === null`),
  )
  const body2 = await waitModel(env.mock, served2, /ERROR pay timeout/u)
  check('程序打出的报错发到了模型', /ERROR pay timeout/u.test(body2))
  check('不带 ::trigger:: 的日志不发，带关键字的也不发', !/INFO 启动好了|只是日志/u.test(body2))
  // 发进去的背景信息去掉了标记（触发源那句「打出了一行 ::trigger::」里本来就有它，只看紧挨着内容的）。
  check('背景信息去掉了标记', !/::trigger::\s*ERROR pay timeout/u.test(body2))
  const tailHistory = await rpc('trigger/history', { workflow: NAME2, node: 'tail' })
  check(
    '触发记录：监视程序、已发出',
    tailHistory.fires.length === 1 &&
      tailHistory.fires[0].channel === 'listen' &&
      tailHistory.fires[0].outcome === 'sent',
    JSON.stringify(tailHistory.fires),
  )
  await sleep(5500)
  const tailOn = await session.evaluate(textOf(TAIL))
  check('卡片写着接收中', /接收中/.test(tailOn), tailOn)
  check('卡片速览换成最近的事件（去掉标记）', /ERROR pay timeout/.test(tailOn), tailOn)
  await capture(session, 'listen-on-light.png')
  // 最近的输出在「触发方式」对话框的右栏（点面板里的速览那一行打开）。
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-when-edit"]'))
  await waitFor(session, has('wl-trigger-source-dialog'))
  await sleep(1500)
  const output = await session.evaluate(textOf('[data-testid="wl-trigger-output-list"]'))
  check(
    '最近的输出里日志、事件都在',
    /INFO 启动好了/.test(output) && /只是日志/.test(output) && /ERROR pay timeout/.test(output),
    output.slice(0, 300),
  )
  // 事件行前面挂着 ::trigger:: 的签，日志行的签藏着。
  const marks = await session.evaluate(`(() => {
    const list = document.querySelector('[data-testid="wl-trigger-output-list"]')
    const shown = [...list.querySelectorAll('span[data-s] > span:not([hidden])')]
    return shown.map((mark) => mark.parentElement.textContent)
  })()`)
  check(
    '只有事件行带 ::trigger:: 的签',
    marks.length > 0 && marks.every((text) => /^::trigger::\s*ERROR pay timeout/u.test(text)),
    JSON.stringify(marks),
  )
  await capture(session, 'listen-dialog-light.png')
  await session.evaluate(clickTestId('wl-trigger-source-dialog-cancel'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-source-dialog"]') === null`,
  )
  await capture(session, 'card-listen-light.png', await session.evaluate(boxOf(TAIL)), 2)

  // 命令改了：照新命令重启，开关还开着，不用再确认。
  const sinceBefore = (await waitTrigger(NAME2, 'tail', () => true))?.since
  const tailSource = (await cardData(NAME2, 'tail')).source
  await patchCard(NAME2, 'tail', { source: { ...tailSource, command: `${COMMAND} --again` } })
  const restarted = await waitTrigger(
    NAME2,
    'tail',
    (view) => view.state === 'listening' && view.since !== sinceBefore,
  )
  check(
    '改了命令照新命令重启，开关还开着',
    restarted?.state === 'listening' && restarted.enabled === true,
    JSON.stringify(restarted),
  )
  await sleep(5500)
  const tailRestarted = await session.evaluate(textOf(TAIL))
  check('卡片上没有「待确认」', !/待确认/.test(tailRestarted), tailRestarted)

  // Shell：对话框里列出本机找到的 shell 和「选择其他 shell…」（打开选文件的对话框）；换一个保存，确认的 shell 跟着变。
  const { shells, fallback } = await rpc('trigger/shells', {})
  check(
    '没选 shell 时用默认的那个',
    restarted?.runShell?.path === fallback.path,
    JSON.stringify({ runShell: restarted?.runShell, fallback }),
  )
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-when-edit"]'))
  await waitFor(session, has('wl-trigger-shell'))
  await sleep(800)
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-shell"]'))
  await waitFor(session, has('wl-trigger-shell-:pick'))
  await sleep(300)
  const shellMenu = await session.evaluate(
    `[...document.querySelectorAll('[data-testid^="wl-trigger-shell-"]:not([data-testid$="-row"]):not([data-testid$="-note"])')].map((el) => el.textContent).join('\\n')`,
  )
  check(
    'Shell 下拉列出跟随默认、本机的 shell、选择其他',
    shellMenu.includes(`跟随默认（${fallback.name}）`) &&
      shells.every((shell) => shellMenu.includes(shell.path)) &&
      shellMenu.includes('选择其他 shell'),
    shellMenu,
  )
  await capture(session, 'listen-shell-menu-light.png')
  await session.evaluate(clickTestId('wl-trigger-shell-:pick'))
  await waitFor(session, has('wl-picker'))
  check('「选择其他 shell…」打开选文件的对话框', true)
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  })
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  })
  await waitFor(session, `${has('wl-trigger-source-dialog')} && !${has('wl-picker')}`)
  const otherShell = shells.find((shell) => shell.path !== fallback.path)
  if (otherShell !== undefined) {
    await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-shell"]'))
    await waitFor(session, has('wl-trigger-shell-:pick'))
    await session.evaluate(
      `[...document.querySelectorAll('[data-testid^="wl-trigger-shell-"]:not([data-testid$="-row"]):not([data-testid$="-note"])')].find((el) => el.textContent.includes(${JSON.stringify(otherShell.path)}))?.click()`,
    )
    await waitFor(
      session,
      `(document.querySelector('[data-testid="wl-trigger-shell"]')?.textContent || '').includes(${JSON.stringify(otherShell.name)})`,
    )
    await session.evaluate(clickTestId('wl-trigger-source-dialog-save'))
    const switched = await waitTrigger(
      NAME2,
      'tail',
      (view) => view.runShell?.path === otherShell.path && view.state === 'listening',
    )
    check(
      '换了 shell 保存后写进卡片，照新的 shell 重启',
      switched?.runShell?.name === otherShell.name &&
        (await cardData(NAME2, 'tail'))?.shell === otherShell.path,
      JSON.stringify(switched),
    )
    await patchCard(NAME2, 'tail', { shell: undefined })
  } else {
    await session.evaluate(clickTestId('wl-trigger-source-dialog-cancel'))
  }
  await waitFor(session, `!${has('wl-trigger-source-dialog')}`)
  await patchCard(NAME2, 'tail', { enabled: undefined })

  // HTTP：开关直接打开（没有命令），给地址和令牌；地址用设置里的端口。
  await mouseClick(session, await centerOf(session, `${HOOK} [data-testid="wl-trigger"]`))
  await waitFor(
    session,
    `((el) => (el?.value ?? el?.textContent))(document.querySelector('[data-testid="wl-trigger-name"]')) === 'CI 通知' && document.querySelector('[data-testid="wl-trigger-enable"]') !== null`,
  )
  await sleep(500)
  await clickEnable(session)
  const hook = await waitTrigger(NAME2, 'hook', (view) => view.state === 'listening')
  const hookSource = (await cardData(NAME2, 'hook'))?.source
  const url = hook?.url ?? ''
  const token = hookSource?.token ?? ''
  check(
    'HTTP 打开后有地址和令牌（写在卡片上），用设置里的端口；地址缺省用工作流名',
    url === `http://127.0.0.1:${port}/trigger/${encodeURIComponent(NAME2)}` &&
      hookSource?.hook === NAME2 &&
      token.length > 20,
    JSON.stringify({ hook, hookSource }),
  )
  await mouseClick(
    session,
    await centerOf(session, `${HOOK} [data-testid="wl-trigger-glance-edit"]`),
  )
  await waitFor(session, has('wl-trigger-source-dialog'))
  await sleep(1500)
  const shownUrl = await session.evaluate(textOf('[data-testid="wl-trigger-url"]'))
  check('对话框里写着地址（中文不转义）', shownUrl === decodeURI(url), shownUrl)
  const masked = await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-token"]')?.dataset.masked`,
  )
  check('令牌默认遮住', masked === 'true', String(masked))
  const snippetMasked = await session.evaluate(textOf('[data-testid="wl-trigger-snippet"]'))
  check(
    '令牌遮着时调用示例里也遮着',
    !snippetMasked.includes(token) && /•{8}/u.test(snippetMasked),
    snippetMasked,
  )
  await capture(session, 'http-panel-light.png')

  const denied = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer wrong' },
    body: 'x',
  })
  check('令牌不对回 401', denied.status === 401, String(denied.status))
  const served3 = env.mock.requests.length
  const accepted = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: '{"pipeline":"nightly","status":"failed"}',
  })
  check('令牌对了回 202', accepted.status === 202, String(accepted.status))
  const body3 = await waitModel(env.mock, served3, /pipeline/u)
  check('请求体作为背景信息发到了模型', /nightly/u.test(body3) && /status/u.test(body3))

  // 改地址：铅笔 → 输入框，Enter 收起这一项、对话框不关；地址、令牌和别的设置一样是草稿，「保存」才写进图，旧地址马上 404。
  const endpointNow = async () => {
    const source = (await cardData(NAME2, 'hook'))?.source
    const view = (await rpc('trigger/list', { workflow: NAME2 })).triggers.find(
      (item) => item.node === 'hook',
    )
    return { hook: source?.hook, token: source?.token, url: view?.url }
  }
  const reopenHook = async () => {
    await mouseClick(
      session,
      await centerOf(session, `${HOOK} [data-testid="wl-trigger-glance-edit"]`),
    )
    await waitFor(session, has('wl-trigger-source-dialog'))
    await sleep(1200)
  }
  const saveDialog = async () => {
    await session.evaluate(clickTestId('wl-trigger-source-dialog-save'))
    await waitFor(session, `!(${has('wl-trigger-source-dialog')})`)
  }
  await session.evaluate(clickTestId('wl-trigger-hook'))
  await waitFor(session, has('wl-trigger-hook-input'))
  await setReactInput(session, '[data-testid="wl-trigger-hook-input"]', 'a/b')
  await pressKey(session, 'Enter')
  await sleep(300)
  const hookError = await session.evaluate(textOf('[data-testid="wl-trigger-hook-note"]'))
  check(
    '地址写得不对当场说，不收起',
    /只能用/u.test(hookError) && (await session.evaluate(has('wl-trigger-hook-input'))),
    hookError,
  )
  await setReactInput(session, '[data-testid="wl-trigger-hook-input"]', 'ci-通知')
  await pressKey(session, 'Enter')
  await waitFor(session, `!(${has('wl-trigger-hook-input')})`)
  check(
    '改地址：Enter 收起、对话框不关，地址跟着换；保存之前图里还是旧的',
    (await session.evaluate(has('wl-trigger-source-dialog'))) &&
      (await session.evaluate(textOf('[data-testid="wl-trigger-url"]'))).endsWith(
        '/trigger/ci-通知',
      ) &&
      (await endpointNow()).hook === NAME2,
  )
  await saveDialog()
  const renamedDeadline = Date.now() + 15_000
  let renamed = await endpointNow()
  while (renamed.hook !== 'ci-通知' && Date.now() < renamedDeadline) {
    await sleep(500)
    renamed = await endpointNow()
  }
  check('保存后新地址写进卡片', renamed.hook === 'ci-通知', JSON.stringify(renamed))
  await sleep(6000)
  renamed = await endpointNow()
  const oldGone = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer x' } })
  const newThere = await fetch(renamed.url ?? '', {
    method: 'POST',
    headers: { authorization: 'Bearer x' },
  })
  check(
    '旧地址 404，新地址在（令牌不对 401）',
    oldGone.status === 404 && newThere.status === 401,
    `${oldGone.status} / ${newThere.status}`,
  )
  // Esc 只收起这一项，不关对话框。
  await reopenHook()
  await session.evaluate(clickTestId('wl-trigger-hook'))
  await waitFor(session, has('wl-trigger-hook-input'))
  await pressKey(session, 'Escape')
  await sleep(300)
  check(
    'Esc 收起改地址，对话框还在',
    !(await session.evaluate(has('wl-trigger-hook-input'))) &&
      (await session.evaluate(has('wl-trigger-source-dialog'))),
  )
  // 自己写令牌：太短当场说；写对了、保存后写进卡片。
  await session.evaluate(clickTestId('wl-trigger-token-edit'))
  await waitFor(session, has('wl-trigger-token-edit-input'))
  await setReactInput(session, '[data-testid="wl-trigger-token-edit-input"]', 'short')
  await pressKey(session, 'Enter')
  await sleep(300)
  const tokenError = await session.evaluate(textOf('[data-testid="wl-trigger-token-edit-note"]'))
  check('令牌太短当场说', /至少 16/u.test(tokenError), tokenError)
  await setReactInput(
    session,
    '[data-testid="wl-trigger-token-edit-input"]',
    'my-own-token-for-ci-2026',
  )
  await capture(session, 'http-edit-token-light.png')
  await pressKey(session, 'Enter')
  await waitFor(session, `!(${has('wl-trigger-token-edit-input')})`)
  await saveDialog()
  await sleep(1500)
  check('自己写的令牌存下来了', (await endpointNow()).token === 'my-own-token-for-ci-2026')
  await sleep(4500)
  await reopenHook()

  // 发一条测试请求：先问一句，确认了才发；回 202，示例请求体发到了模型。
  const served4 = env.mock.requests.length
  await session.evaluate(clickTestId('wl-trigger-ping'))
  await waitFor(session, has('wl-trigger-ping-confirm'))
  check('点「发一条测试请求」先问一句', true)
  await session.evaluate(clickTestId('wl-trigger-ping-confirm'))
  await waitFor(
    session,
    `/202/.test(document.querySelector('[data-testid="wl-trigger-ping-result"]')?.textContent ?? '')`,
    { timeoutMs: 15_000 },
  )
  check('测试请求回 202', true)
  const body4 = await waitModel(env.mock, served4, /workflow-lite/u)
  check('测试请求的请求体发到了模型', /test\W{0,6}true/u.test(body4), body4.slice(0, 200))
  await capture(session, 'http-ping-light.png')

  // 换触发源：对话框里 HTTP 换成定时，规则换成每 15 分钟；判定选「每次成功」才带检查命令，对话框分成两步。
  await session.evaluate(clickTestId('wl-trigger-source-schedule'))
  await waitFor(session, has('wl-trigger-kind-every'))
  await sleep(600)
  await session.evaluate(clickTestId('wl-trigger-kind-every'))
  await waitFor(session, has('wl-trigger-preset-every-900'))
  await session.evaluate(clickTestId('wl-trigger-preset-every-900'))
  await sleep(300)
  check(
    '换成定时、到点就执行：没有「检查命令」一步',
    !(await session.evaluate(has('wl-trigger-step-command'))),
  )
  // 「每次成功」：示意里成功的四次都执行，下面那句说明跟着换；多出「检查命令」一步。
  await session.evaluate(clickTestId('wl-trigger-check-when-every'))
  await sleep(600)
  const everyFires = await session.evaluate(
    `document.querySelectorAll('[data-testid="wl-trigger-judge"] [data-mark="fire"]').length`,
  )
  const everyHint = await session.evaluate(textOf('[data-testid="wl-trigger-check-hint"]'))
  check(
    '判定换成「每次成功」：示意里四次成功都执行，说明跟着换',
    everyFires === 4 && everyHint.includes('退出码 0 就执行'),
    `${everyFires} ${everyHint}`,
  )
  check(
    '带检查命令时分成两步，第一步底下是「下一步：检查命令」，不是「保存」',
    (await session.evaluate(has('wl-trigger-step-command'))) &&
      (await session.evaluate(has('wl-trigger-step-next'))) &&
      !(await session.evaluate(has('wl-trigger-source-dialog-save'))),
  )
  // 下一步：检查命令，出现命令框。
  await session.evaluate(clickTestId('wl-trigger-step-next'))
  await waitFor(session, has('wl-trigger-command'))
  await sleep(800)
  check(
    '点「下一步：检查命令」出现命令框，命令还空着「保存」按不了',
    await session.evaluate(
      `document.querySelector('[data-testid="wl-trigger-source-dialog-save"]')?.disabled === true`,
    ),
  )
  // 从模板开始：点一项填好命令，判定跟着换成输出变化（回到第一步看）。
  await session.evaluate(clickTestId('wl-trigger-template'))
  await waitFor(session, has('wl-trigger-template-git'))
  await session.evaluate(clickTestId('wl-trigger-template-git'))
  await sleep(300)
  const templated = await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-command"]').value`,
  )
  await session.evaluate(clickTestId('wl-trigger-step-back'))
  await waitFor(session, has('wl-trigger-check-when-change'))
  await sleep(600)
  check(
    '点模板「Git 远端有新提交」填好命令、判定换成输出变化',
    /^git /u.test(templated) &&
      (await session.evaluate(
        `document.querySelector('[data-testid="wl-trigger-check-when-change"]').getAttribute('aria-checked') === 'true'`,
      )),
    templated,
  )
  await session.evaluate(clickTestId('wl-trigger-check-when-success'))
  await sleep(300)
  // 命令已经填好（「保存」按得了）时用真鼠标点「下一步」：脚本里 .click() 时 React 还没重画，看不出按钮换成 submit 后被当场提交。
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-step-next"]'))
  await waitFor(session, has('wl-trigger-command'))
  await sleep(800)
  check(
    '命令填好时点「下一步」只翻到第二步，不保存、不关对话框',
    (await session.evaluate(has('wl-trigger-source-dialog'))) &&
      (await session.evaluate(has('wl-trigger-step-back'))),
  )
  // 试运行：先问一句，确认了才在工作区里跑；写出退出码、算成功还是失败、输出。不打开开关。
  await setReactInput(session, '[data-testid="wl-trigger-command"]', 'node -e "console.log(4242)"')
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-try'))
  await waitFor(session, has('wl-trigger-try-confirm'))
  await session.evaluate(clickTestId('wl-trigger-try-confirm'))
  await waitFor(
    session,
    `/退出码 0/.test(document.querySelector('[data-testid="wl-trigger-try-result"]')?.textContent ?? '')`,
    { timeoutMs: 20_000 },
  )
  const tried = await session.evaluate(textOf('[data-testid="wl-trigger-try-result"]'))
  const triedOut = await session.evaluate(textOf('[data-testid="wl-trigger-try-output"]'))
  check(
    '试运行：退出码 0、算成功、输出原样',
    /算成功/.test(tried) && /4242/.test(triedOut),
    `${tried} | ${triedOut}`,
  )
  await capture(session, 'check-try-light.png')
  check('一件事没断开时不提醒', !(await session.evaluate(has('wl-trigger-try-broken'))))
  // 事件里拼进了带换行的报错：后面那截没带标记、只算日志，输出上面提醒，那一截标出来。
  await setReactInput(
    session,
    '[data-testid="wl-trigger-command"]',
    `node -e "console.log('::trigger:: 支付失败 Error: timeout\\n    at pay (a.js:1:1)')"`,
  )
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-try'))
  await sleep(600)
  if (await session.evaluate(has('wl-trigger-try-confirm'))) {
    await session.evaluate(clickTestId('wl-trigger-try-confirm'))
  }
  await waitFor(session, has('wl-trigger-try-broken'), { timeoutMs: 20_000 })
  const cut = await session.evaluate(`(() => {
    const out = document.querySelector('[data-testid="wl-trigger-try-output"]')
    const lines = [...out.children]
    const marked = lines.filter((line) => getComputedStyle(line).borderLeftStyle === 'solid')
    return marked.map((line) => line.textContent)
  })()`)
  check(
    '事件被换行断开：提醒、只标出没带标记的那一截',
    cut.length === 1 && /at pay/.test(cut[0] ?? ''),
    JSON.stringify(cut),
  )
  await capture(session, 'check-try-broken-light.png')
  await setReactInput(session, '[data-testid="wl-trigger-command"]', 'git ls-remote origin main')
  await sleep(300)
  check(
    '改了命令，上一次的试运行结果收起来',
    !(await session.evaluate(has('wl-trigger-try-result'))),
  )
  await sleep(300)
  await session.evaluate(clickTestId('wl-trigger-source-dialog-save'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-source-dialog"]') === null`,
  )
  await sleep(1500)
  const hookText = await session.evaluate(textOf(HOOK))
  // 这张原来开着（HTTP），换成要跑命令的定时检查后照样开着，不用确认命令。
  check(
    '卡片写着每 15 分钟、变为成功；原来开着，换成跑命令的照样开着',
    /每 15 分钟/.test(hookText) && /变为成功/.test(hookText) && !/待确认|已停用/.test(hookText),
    hookText,
  )
  await capture(session, 'check-panel-light.png')

  // ── 接续触发：hook 换成「等夜间巡检跑完」────────────────────
  const upstream = await rpc('graph/load', { name: NAME })
  const upstreamId = upstream.document.workflowId
  await rpc('graph/save', {
    name: NAME,
    document: {
      ...upstream.document,
      settings: { ...(upstream.document.settings ?? {}), runState: true },
    },
    baseHash: upstream.hash,
  })
  // 卡头「定时 ▾」换成「接续」：直接换、不弹对话框；还没选工作流，「编辑」变成「选工作流」。
  await mouseClick(session, await centerOf(session, '[data-testid="wl-trigger-pick"]'))
  await waitFor(session, has('wl-trigger-pick-after'))
  await sleep(500)
  await capture(session, 'kind-menu-light.png')
  await session.evaluate(clickTestId('wl-trigger-pick-after'))
  await sleep(800)
  check('换触发方式不弹对话框', !(await session.evaluate(has('wl-trigger-source-dialog'))))
  const fixLabel = await session.evaluate(textOf('[data-testid="wl-trigger-when-edit"]'))
  check('没选工作流时按钮写「选工作流」', fixLabel === '选工作流', fixLabel)
  const missingDetail = await session.evaluate(textOf('[data-testid="wl-trigger-when-detail"]'))
  check('卡里提示选好工作流才能打开', /选好要等的工作流/.test(missingDetail), missingDetail)
  await capture(session, 'when-missing-light.png')
  await session.evaluate(clickTestId('wl-trigger-when-edit'))
  await waitFor(session, has('wl-trigger-source-dialog'))
  await sleep(800)
  check(
    '接续：没选工作流时工作台请先选一个',
    /选好工作流/.test(await session.evaluate(textOf('[data-testid="wl-trigger-after-runs"]'))),
  )
  // 等哪个工作流是一个下拉：点开才是带搜索的列表。
  await session.evaluate(clickTestId('wl-trigger-after-pick'))
  await waitFor(session, has('wl-trigger-after'))
  await sleep(300)
  const afterOptions = await session.evaluate(
    `[...document.querySelectorAll('[data-testid="wl-trigger-after"] [role="radio"]')].map((el) => el.dataset.testid.slice('wl-trigger-after-'.length))`,
  )
  check(
    '接续：列表里有别的工作流、没有自己',
    afterOptions.includes(NAME) && !afterOptions.includes(NAME2),
    JSON.stringify(afterOptions),
  )
  // 搜索只留名字对得上的那几行。
  await setReactInput(session, '[data-testid="wl-trigger-after-search"]', 'zz-no-such')
  await sleep(300)
  check(
    '接续：搜不到时列表是空的',
    (await session.evaluate(
      `[...document.querySelectorAll('[data-testid="wl-trigger-after"] [role="radio"]')].length`,
    )) === 0,
  )
  await setReactInput(session, '[data-testid="wl-trigger-after-search"]', '')
  await sleep(300)
  await session.evaluate(clickTestId(`wl-trigger-after-${NAME}`))
  await sleep(500)
  check('接续：选好之后下拉收起', !(await session.evaluate(has('wl-trigger-after'))))
  const pickText = await session.evaluate(textOf('[data-testid="wl-trigger-after-pick"]'))
  check('接续：下拉上写着选中的工作流', pickText.includes(NAME), pickText)
  await session.evaluate(clickTestId('wl-trigger-after-when-any'))
  await sleep(400)
  await capture(session, 'after-dialog-light.png')
  await session.evaluate(clickTestId('wl-trigger-source-dialog-save'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-source-dialog"]') === null`,
  )
  await sleep(800)
  const afterCard = await session.evaluate(textOf(HOOK))
  check(
    '卡片写着等「夜间巡检」、结束就接着跑和触发方式',
    afterCard.includes(NAME) && afterCard.includes('结束') && afterCard.includes('接续'),
    afterCard,
  )
  const filterGone = await session.evaluate(
    `document.querySelector('[data-testid="wl-trigger-filter-edit"]') === null`,
  )
  check('接续触发没有过滤', filterGone)
  await capture(session, 'after-panel-light.png')
  // 等自动保存落盘，再打开。
  const savedDeadline = Date.now() + 15_000
  let savedSource
  while (Date.now() < savedDeadline) {
    const loaded = await rpc('graph/load', { name: NAME2 })
    savedSource = loaded.document.nodes.find((node) => node.id === 'hook')?.data.source
    if (savedSource?.kind === 'after' && savedSource.workflow === upstreamId) break
    await sleep(500)
  }
  check(
    '接续：图里存下上游工作流的固定 ID 和触发结果',
    typeof upstreamId === 'string' &&
      savedSource?.kind === 'after' &&
      savedSource.workflow === upstreamId &&
      savedSource.when === 'any',
    JSON.stringify(savedSource),
  )
  await patchCard(NAME2, 'hook', { enabled: true })
  const afterOn = await waitTrigger(NAME2, 'hook', (item) => item.state === 'waiting')
  check('接续：打开后是等待中', afterOn?.state === 'waiting', JSON.stringify(afterOn))

  // 夜间巡检跑完一次（取消也算「不论结果」）：hook 触发，消息里说明是哪个实例。
  const finishedRun = await runs.prepare({
    workflow: NAME,
    document: (await rpc('graph/load', { name: NAME })).document,
    session: { id: 'trigger-session', cwd: WORKSPACE },
  })
  if (!finishedRun.ok) throw new Error(JSON.stringify(finishedRun))
  const finishedId = finishedRun.result.id
  const servedAfter = env.mock.requests.length
  const ended = await runs.state(
    finishedId,
    { id: 'trigger-session', cwd: WORKSPACE },
    { status: 'cancelled' },
  )
  check('实例改成已取消', ended.ok, JSON.stringify(ended))
  const bodyAfter = await waitModel(
    env.mock,
    servedAfter,
    new RegExp(`实例 ${finishedId} 结束了`, 'u'),
    60_000,
  )
  check(
    '接续：那个实例结束后消息发到了模型，带上实例和结果',
    new RegExp(`实例 ${finishedId} 结束了：取消`, 'u').test(bodyAfter),
    bodyAfter.slice(0, 400),
  )
  const afterFired = await waitTrigger(NAME2, 'hook', (item) => item.last?.channel === 'after')
  check(
    '接续：触发记录是接续触发、已发出',
    afterFired?.last?.channel === 'after' && afterFired.last.outcome === 'sent',
    JSON.stringify(afterFired?.last),
  )

  // ── 工作流中心「触发」页 ─────────────────────────────────────
  const statsDatabase = new PluginDatabase(() => join(DATA_DIR, DATABASE_FILE))
  try {
    const repository = createRepository({ dataDir: DATA_DIR })
    const store = new TriggerStore(repository, statsDatabase)
    const older = Date.now() - 2 * 60 * 60_000
    const failedAt = Date.now()
    await store.record(repository.workflowByName(NAME).id, {
      record: {
        id: newFireId(new Date(failedAt)),
        workflow: NAME,
        node: 'nightly',
        name: '夜巡',
        channel: 'schedule',
        at: failedAt,
        outcome: 'failed',
        reason: '演示用失败',
      },
    })
    for (let index = 0; index < 10; index++) {
      const at = older + index
      await store.record(repository.workflowByName(NAME2).id, {
        record: {
          id: newFireId(new Date(at)),
          workflow: NAME2,
          node: 'hook',
          name: afterFired?.last?.name ?? '接续',
          channel: 'after',
          at,
          outcome: 'skipped',
        },
      })
    }
  } finally {
    statsDatabase.close()
  }
  const httpFixture = await rpc('graph/load', { name: NAME2 })
  await rpc('graph/save', {
    name: NAME2,
    baseHash: httpFixture.hash,
    document: {
      ...httpFixture.document,
      nodes: [
        ...httpFixture.document.nodes,
        {
          id: 'morph-http',
          type: 'wfTrigger',
          position: { x: 0, y: 600 },
          data: { label: 'HTTP 图标验收', source: { kind: 'http' } },
        },
      ],
    },
  })
  await session.evaluate(`window.dispatchEvent(new Event('focus'))`)
  await sleep(800)
  await session.evaluate(clickTestId('wl-hub-open'))
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-triggers"]') !== null`)
  await session.evaluate(clickTestId('wl-hub-triggers'))
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-trg-page"]') !== null`)
  await waitFor(session, `document.querySelectorAll('[data-testid="wl-hub-trg"]').length === 5`)
  const rowsHub = await session.evaluate(
    `[...document.querySelectorAll('[data-testid="wl-hub-trg"]')].map((el) => el.dataset.value)`,
  )
  check(
    // 夜间巡检里还有前面从步骤库拖进来的那一张。
    '「触发」页列出两个工作流里的卡片',
    rowsHub.length === 5 &&
      rowsHub.includes(`${NAME}/nightly`) &&
      rowsHub.includes(`${NAME2}/hook`) &&
      rowsHub.includes(`${NAME2}/tail`),
    JSON.stringify(rowsHub),
  )
  const hookRow = `[data-testid="wl-hub-trg"][data-value="${NAME2}/hook"]`
  const hubDetail = '[data-testid="wl-hub-trg-detail"]'
  const overview = `${hubDetail} [role="tabpanel"]`
  const rhythm = '[data-testid="wl-hub-trg-rhythm"]'
  await session.evaluate(
    `document.querySelector('[data-testid="wl-hub-trg"][data-value="${NAME}/nightly"]').click()`,
  )
  await waitFor(
    session,
    `document.querySelector('${hookRow}').getAttribute('aria-current') !== 'true'`,
  )
  await waitFor(session, has('wl-hub-trg-rhythm'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-hub-trg-overview"] > section [data-place="0"]') !== null`,
  )
  await session.evaluate(
    `void (window.hubOverviewBeforePick = document.querySelector('${overview}')); void (window.hubRhythmBeforePick = document.querySelector('${rhythm}'))`,
  )
  const activityPattern = { urlPattern: '*/api/workflow-lite/trigger/activity' }
  await session.send('Fetch.enable', { patterns: [activityPattern] })
  const finishActivity = session.on('Fetch.requestPaused', ({ requestId }) => {
    setTimeout(() => void session.send('Fetch.continueRequest', { requestId }).catch(() => {}), 75)
  })
  const wordSwap = await session.evaluate(`new Promise((resolve) => {
    const detail = document.querySelector('${hubDetail}');
    const name = detail.querySelector('[data-testid="wl-hub-trg-name"]');
    const tag = detail.querySelector('[data-testid="wl-hub-trg-morph-tag"]');
    const ink = tag.querySelector('[data-tag-label]');
    const face = tag.querySelector('[data-tag-face]');
    const oldText = tag.innerText;
    const oldColor = ink && getComputedStyle(ink).color;
    const stats = detail.querySelector('[data-testid="wl-hub-trg-overview"]').firstElementChild;
    const totalCell = stats.firstElementChild;
    const total = totalCell.querySelector('[data-value]');
    const units = total.querySelector('[data-place="0"]');
    const rightGap = () => totalCell.getBoundingClientRect().right - units.getBoundingClientRect().right;
    const oldRightGap = rightGap();
    const oldValue = Number(total.dataset.value);
    const start = performance.now();
    const row = document.querySelector('${hookRow}');
    row.click();
    // 左栏高亮第一帧就跟上，右栏要等统计读好才换：等右栏换成这张卡再量。
    const sample = () => {
      if (detail.dataset.value === row.dataset.value) {
        const nextValue = Number(total.dataset.value);
        const reading = {
          sameHeader: detail.querySelector('[data-testid="wl-hub-trg-name"]') === name &&
            detail.querySelector('[data-testid="wl-hub-trg-morph-tag"]') === tag,
          steadyLabel: ink !== null && face !== null && !face.contains(ink) &&
            tag.querySelector('[data-tag-label]') === ink && tag.innerText !== oldText &&
            tag.innerText === ink.textContent && getComputedStyle(ink).color !== oldColor &&
            ink.getAnimations().length === 0 && getComputedStyle(ink).opacity === '1',
          total: total.textContent,
          rolling: total === totalCell.querySelector('[data-value]') &&
            nextValue !== oldValue && total.dataset.was === String(oldValue) &&
            total.dataset.swap !== undefined && total.dataset.roll === undefined,
        };
        const pinned = () => String(nextValue).length > String(oldValue).length &&
            total.contains(units) && Math.abs(rightGap() - oldRightGap) < 1 &&
            totalCell.firstElementChild.getBoundingClientRect().right <= total.getBoundingClientRect().left;
        const pinnedAtStart = pinned();
        setTimeout(() => resolve({
          ...reading, pinned: pinnedAtStart && pinned(),
          positions: { oldValue, nextValue, oldRightGap, rightGap: rightGap() },
        }), 350);
      } else if (performance.now() - start > 750) {
        resolve(null);
      } else {
        requestAnimationFrame(sample);
      }
    };
    requestAnimationFrame(sample);
  })`)
  finishActivity()
  await session.send('Fetch.disable')
  check('换触发器时保留标题控件和标签，不截取整块标题', wordSwap?.sameHeader === true)
  check('方式标签换字和字色不翻动，底板不裁字', wordSwap?.steadyLabel === true)
  check('换到有触发记录的卡片时先读到统计，再交接详情', Number(wordSwap?.total) > 0)
  check('触发统计复用同一控件，换卡片时整个数滚动交接（不逐位滚）', wordSwap?.rolling === true)
  check(
    '触发统计标签在左，进位时个位贴在原位',
    wordSwap?.pinned === true,
    JSON.stringify(wordSwap?.positions),
  )
  await waitFor(
    session,
    `document.querySelector('${hookRow}').getAttribute('aria-current') === 'true'`,
  )
  check(
    '换触发器时复用右栏的滚动区域，不插入旧面板副本',
    await session.evaluate(
      `window.hubOverviewBeforePick === document.querySelector('${overview}') && !document.querySelector('${hubDetail} > [inert][aria-hidden="true"]')`,
    ),
  )
  await sleep(800)
  check(
    '换触发器期间不卸载节律网格',
    await session.evaluate(`window.hubRhythmBeforePick === document.querySelector('${rhythm}')`),
  )
  check(
    '换好后的节律点都落在对应格子正中',
    await session.evaluate(`(() => {
      const grid = document.querySelector('${rhythm}');
      const cellClass = grid.querySelector('[data-night]').className;
      const cells = [...grid.children].filter((element) => element.className === cellClass);
      // 点在格子上面的几层里，每天一条轨道；退场的那层不算。
      const marks = [...grid.querySelectorAll('[data-motion]:not([data-motion="out"]) [data-hour]')];
      const center = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x + width / 2, y + height / 2];
      };
      return marks.length > 0 && marks.every((mark) => {
        const track = mark.parentElement;
        const row = [...track.parentElement.children].indexOf(track);
        const cell = cells[row * 24 + Number(mark.dataset.hour)];
        const point = center(mark);
        return cell && center(cell).every((value, index) => Math.abs(value - point[index]) < 1);
      });
    })()`),
  )
  await session.evaluate('delete window.hubRhythmBeforePick')
  const nightlyRow = `'[data-testid="wl-hub-trg"][data-value="${NAME}/nightly"]'`
  const countdown = await session.evaluate(`(async () => {
    const track = document.querySelector('${hubDetail} [data-smooth]');
    if (!track) return false;
    const fill = track.firstElementChild;
    const scale = () => new DOMMatrixReadOnly(getComputedStyle(fill).transform).m11;
    const read = (row) => new Promise((resolve) => {
      const from = scale();
      const start = performance.now();
      const samples = [];
      row.click();
      const frame = () => {
        if (row.getAttribute('aria-current') === 'true') samples.push(scale());
        if (performance.now() - start < 480) requestAnimationFrame(frame);
        else {
          const to = samples.at(-1);
          const middle = samples.some((value) => value > Math.min(from, to) + 0.01 && value < Math.max(from, to) - 0.01);
          resolve({ from, to, middle });
        }
      };
      requestAnimationFrame(frame);
    });
    const clock = Date.now;
    Date.now = () => clock() + 20 * 60_000;
    try {
      const grow = await read(document.querySelector(${nightlyRow}));
      const shrink = await read(document.querySelector('${hookRow}'));
      return track.isConnected && grow.middle && grow.to > grow.from && shrink.middle && shrink.to === 0;
    } finally {
      Date.now = clock;
    }
  })()`)
  check('倒计时进度条沿底边伸长、退回，复用同一条线', countdown)
  const timelineTab = '[data-testid="wl-hub-trg-tab-timeline"]'
  await session.evaluate(`document.querySelector(${nightlyRow}).click()`)
  await waitFor(
    session,
    `(() => {
      const dot = document.querySelector('${timelineTab} [role="img"]');
      return dot?.dataset.on === 'true' && getComputedStyle(dot).opacity === '1';
    })()`,
  )
  await settleAnimations(session, { quiet: true })
  const dotExit = await session.evaluate(`(async () => {
    const tab = document.querySelector('${timelineTab}');
    const dot = tab.querySelector('[role="img"]');
    const neighbor = tab.nextElementSibling;
    const edge = () => neighbor.getBoundingClientRect().left;
    const anchor = () => {
      const rect = dot.getBoundingClientRect();
      return rect.left + rect.width / 2;
    };
    const before = anchor();
    const oldEdge = edge();
    const empty = document.querySelector('[data-testid="wl-hub-trg"][data-value="${NAME2}/morph-http"]');
    // 模拟同一页签上的另一段动效中途被取消，红点的退场还要走完。
    const interrupted = tab.animate([{ color: 'currentColor' }], 1200);
    interrupted.finished.catch(() => {});
    empty.click();
    let fading = false;
    let cancelled = false;
    let drift = 0;
    let earlyMove = 0;
    const afterFade = [];
    const deadline = performance.now() + 1200;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      if (dot.dataset.on !== 'false') continue;
      const opacity = Number(getComputedStyle(dot).opacity);
      if (opacity > 0) {
        fading ||= opacity < 1;
        if (!cancelled && opacity < 0.65) {
          interrupted.cancel();
          cancelled = true;
        }
        drift = Math.max(drift, Math.abs(anchor() - before));
        earlyMove = Math.max(earlyMove, Math.abs(edge() - oldEdge));
        continue;
      }
      afterFade.push(edge());
    }
    const emptySpace = tab.getBoundingClientRect().width - tab.firstElementChild.getBoundingClientRect().width;
    const newEdge = edge();
    const smooth = afterFade.some(left => left > newEdge + 0.5 && left < oldEdge - 0.5);
    // 数没了时留着最后那个数淡出（标着 data-gone），所以看标记、不看字。
    const cleared = tab.querySelector('[data-gone]') !== null;
    return { fading, cancelled, drift, hidden: dot.getAttribute('aria-hidden') === 'true', cleared, emptySpace, earlyMove, smooth };
  })()`)
  check(
    '切到没有记录的触发器时，时间线计数清空、红点原地退场',
    dotExit.fading && dotExit.cancelled && dotExit.drift < 0.1 && dotExit.hidden && dotExit.cleared,
    JSON.stringify(dotExit),
  )
  check('没有数字时，时间线页签不留空位', dotExit.emptySpace < 0.1, String(dotExit.emptySpace))
  check(
    '红点退完才收拢右侧页签，收拢时经过中间位置',
    dotExit.earlyMove < 0.1 && dotExit.smooth,
    JSON.stringify(dotExit),
  )
  const tabExpansion = await session.evaluate(`(async () => {
    const tab = document.querySelector('${timelineTab}');
    const neighbor = tab.nextElementSibling;
    const edge = () => neighbor.getBoundingClientRect().left;
    const oldEdge = edge();
    document.querySelector(${nightlyRow}).click();
    const samples = [];
    const deadline = performance.now() + 1200;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      samples.push(edge());
    }
    const newEdge = edge();
    return samples.some(left => left > oldEdge + 0.5 && left < newEdge - 0.5);
  })()`)
  check('数字出现时，右侧页签平滑展开', tabExpansion)
  await session.evaluate(`document.querySelector('${hookRow}').click()`)
  await waitFor(
    session,
    `document.querySelector('${hookRow}').getAttribute('aria-current') === 'true'`,
  )
  const kindMorph = await session.evaluate(`(async () => {
    const row = (value) => [...document.querySelectorAll('[data-testid="wl-hub-trg"]')]
      .find((element) => element.dataset.value === value);
    const tail = row(${JSON.stringify(`${NAME2}/tail`)});
    const nightly = row(${JSON.stringify(`${NAME}/nightly`)});
    const hook = row(${JSON.stringify(`${NAME2}/hook`)});
    const http = row(${JSON.stringify(`${NAME2}/morph-http`)});
    const find = (part) => document.querySelector('[data-testid="wl-hub-trg-' + part + '"]');
    // 左栏高亮第一帧就跟上，右栏（变形的轮廓）要等预读完才换：等右栏落到这张卡。
    const shown = (target) => document.querySelector('[data-testid="wl-hub-trg-detail"]')?.dataset.value === target.dataset.value;
    const select = async (target) => {
      if (!target) return false;
      target.click();
      const end = performance.now() + 1500;
      while (!shown(target) && performance.now() < end) {
        await new Promise(requestAnimationFrame);
      }
      return shown(target);
    };
    try {
      if (!await select(nightly)) return false;
      const outline = find('morph-outline');
      const tag = find('morph-tag');
      if (!outline || !tag) return false;
      const workflow = find('workflow-tag');
      const all = [nightly, tail, http, hook];
      const motion = () => outline.getAnimations().find((entry) => entry.transitionProperty === 'clip-path');
      for (const from of all) {
        for (const to of all) {
          if (from === to) continue;
          if (!await select(from)) return { stage: 'source', from: from?.dataset.value };
          motion()?.finish();
          const before = getComputedStyle(outline).clipPath;
          if (!await select(to)) return { stage: 'target', to: to?.dataset.value };
          const animation = motion();
          if (!animation || find('morph-outline') !== outline || find('morph-tag') !== tag ||
              find('workflow-tag') !== workflow) {
            return { stage: 'reuse', from: from.dataset.value, to: to.dataset.value };
          }
          animation.pause();
          animation.currentTime = animation.effect.getTiming().duration / 2;
          const middle = getComputedStyle(outline).clipPath;
          animation.finish();
          const after = getComputedStyle(outline).clipPath;
          if (middle === before || middle === after || before === after) {
            return { stage: 'interpolation', from: from.dataset.value, to: to.dataset.value };
          }
        }
      }
      if (!await select(nightly)) return { stage: 'interrupt-source' };
      motion()?.finish();
      if (!await select(tail)) return { stage: 'interrupt-target' };
      const interrupted = motion();
      if (!interrupted) return { stage: 'interrupt-motion' };
      interrupted.pause();
      interrupted.currentTime = 80;
      const inFlight = getComputedStyle(outline).clipPath;
      if (!await select(hook)) return { stage: 'retarget' };
      const retargeted = motion();
      if (!retargeted) return { stage: 'retarget-motion' };
      retargeted.pause();
      retargeted.currentTime = 0;
      return { ok: getComputedStyle(outline).clipPath === inFlight, stage: 'retarget-start' };
    } finally {
      await select(hook);
    }
  })()`)
  check('四种触发源两两切换都变形，快速改选继承当前轮廓', kindMorph.ok, JSON.stringify(kindMorph))
  check(
    '右栏先是「概览」，能立即触发一次',
    (await session.evaluate(has('wl-hub-trg-overview'))) &&
      (await session.evaluate(has('wl-hub-trg-fire'))),
  )
  await capture(session, 'hub-triggers-light.png')
  // 「设置」页：和面板同样的几块；执行设置就地下拉，其他铅笔打开同一个对话框。
  await session.evaluate(clickTestId('wl-hub-trg-tab-settings'))
  await waitFor(session, has('wl-hub-trg-settings'))
  check(
    '换详情页签时保留同一个滚动区域',
    await session.evaluate(
      `window.hubOverviewBeforePick === document.querySelector('${overview}')`,
    ),
  )
  await session.evaluate('delete window.hubOverviewBeforePick')
  const facts = await session.evaluate(textOf('[data-testid="wl-hub-trg-settings"]'))
  check(
    '「设置」页有触发方式、会话、工作区',
    facts.includes(NAME) && /新建会话/.test(facts) && /工作区/.test(facts),
    facts,
  )
  check(
    '「执行设置」就地下拉、没有铅笔；「保护」单独一张',
    (await session.evaluate(has('wl-hub-trg-session'))) &&
      !(await session.evaluate(has('wl-hub-trg-set-launch-edit'))) &&
      (await session.evaluate(has('wl-hub-trg-set-guard'))),
  )
  await session.evaluate(clickTestId('wl-hub-trg-set-guard-edit'))
  await waitFor(session, has('wl-trigger-guard-dialog'))
  await pressKey(session, 'Escape')
  await waitFor(session, `!(${has('wl-trigger-guard-dialog')})`)
  check('铅笔打开「保护」对话框，Esc 关掉', await session.evaluate(has('wl-hub-trg-settings')))
  // 右栏标题就地改名：写进图里那张卡片的名字，左栏跟着换；清空就显示卡片编号。
  const hookName = async () =>
    (await rpc('trigger/all', {})).triggers.find(
      (item) => item.workflow === NAME2 && item.view.node === 'hook',
    )?.name
  const renameHub = async (value) => {
    await session.evaluate(clickTestId('wl-hub-trg-name-rename'))
    await waitFor(session, has('wl-hub-trg-name-input'))
    await session.evaluate(
      `(() => { const el = document.querySelector('[data-testid="wl-hub-trg-name-input"]'); el.value = ${JSON.stringify(value)}; el.focus() })()`,
    )
    await pressKey(session, 'Enter')
    await waitFor(session, has('wl-hub-trg-name'))
  }
  const hookBefore = await hookName()
  await renameHub('改名验收')
  check(
    '右栏标题改名：宿主、标题、左栏都换成新名字',
    (await hookName()) === '改名验收' &&
      (await session.evaluate(textOf('[data-testid="wl-hub-trg-name"]'))) === '改名验收' &&
      (await session.evaluate(textOf(hookRow))).includes('改名验收'),
    String(await hookName()),
  )
  await renameHub('')
  check('清空名字就显示卡片编号', (await hookName()) === 'hook', String(await hookName()))
  await renameHub(hookBefore)
  check('改回原来的名字', (await hookName()) === hookBefore, String(await hookName()))
  // 「时间线」页：触发记录在这里。
  await session.evaluate(clickTestId('wl-hub-trg-tab-timeline'))
  await waitFor(session, has('wl-hub-trg-history'))
  await sleep(500)
  const historyRows = await session.evaluate(
    `document.querySelectorAll('[data-testid="wl-hub-trg-history"] li[data-pick]').length`,
  )
  check('「时间线」列出选中卡片的触发记录', historyRows >= 1, String(historyRows))

  // 触发记录按结果筛选：这张卡片没有失败的，筛出来是空的；回到「全部」又都在。点一条看详情，Esc 只关详情。
  const hubHistory = '[data-testid="wl-hub-trg-history"]'
  await session.evaluate(clickTestId('wl-trigger-fire-filter-failed'))
  await sleep(500)
  const failedRows = await session.evaluate(
    `document.querySelectorAll('${hubHistory} li[data-pick]').length`,
  )
  const failedText = await session.evaluate(textOf(hubHistory))
  check(
    '筛「失败」：没有这一类时说没有',
    failedRows === 0 && /没有这一类的记录/.test(failedText),
    `${failedRows} ${failedText}`,
  )
  await session.evaluate(clickTestId('wl-trigger-fire-filter-all'))
  await sleep(500)
  const allRows = await session.evaluate(
    `document.querySelectorAll('${hubHistory} li[data-pick]').length`,
  )
  check(
    '回到「全部」记录都在，按天分了组',
    allRows === historyRows && /今天/.test(await session.evaluate(textOf(hubHistory))),
    String(allRows),
  )
  await session.evaluate(
    `document.querySelector('${hubHistory} [data-testid="wl-trigger-fire"]').click()`,
  )
  await waitFor(session, has('wl-trigger-fire-dialog'))
  await sleep(600)
  await capture(session, 'hub-fire-dialog-light.png')
  await pressKey(session, 'Escape')
  await waitFor(session, `!(${has('wl-trigger-fire-dialog')})`)
  check(
    'Esc 只关掉详情，「触发」页还在',
    await session.evaluate(`document.querySelector('[data-testid="wl-hub-trg-page"]') !== null`),
  )
  await sleep(400)

  // 全部暂停：开关不变，开着的卡片写已暂停；恢复后回到等待中。
  await session.evaluate(clickTestId('wl-hub-trg-pause'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-hub-trg-pausebar"]').dataset.paused === 'true'`,
  )
  const pausedAll = await rpc('trigger/all', {})
  const hookPaused = pausedAll.triggers.find((item) => item.view.node === 'hook')
  check(
    '全部暂停：宿主记下暂停，开着的卡片是暂停着、开关不变',
    typeof pausedAll.paused === 'number' &&
      hookPaused?.view.state === 'paused' &&
      hookPaused.view.enabled === true,
    JSON.stringify({ paused: pausedAll.paused, hook: hookPaused?.view }),
  )
  await waitFor(
    session,
    `[...document.querySelectorAll('[data-testid="wl-hub-trg-state"]')].some((el) => el.textContent.includes('已暂停'))`,
  )
  const pauseText = await session.evaluate(textOf('[data-testid="wl-hub-trg-pause-text"]'))
  check('总闸写着从什么时候起全部暂停', /起全部暂停/u.test(pauseText), pauseText)
  check(
    '暂停着：状态条写已暂停，后面一枚说明图标（悬停看说明、带「恢复」），不另起一条把下面推下去',
    await session.evaluate(
      `(() => { const mark = document.querySelector('[data-testid="wl-hub-trg-problem"]'); return mark?.parentElement.hidden === false && mark.dataset.tone === 'calm' && document.querySelector('[data-testid="wl-hub-trg-detail-state"]').textContent.includes('已暂停') })()`,
    ),
  )
  await capture(session, 'hub-triggers-paused-light.png')
  await session.evaluate(scheme('dark'))
  await sleep(400)
  await capture(session, 'hub-triggers-paused-dark.png')
  await session.evaluate(scheme('light'))
  await session.evaluate(clickTestId('wl-hub-trg-pause'))
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-hub-trg-pausebar"]').dataset.paused === 'false'`,
  )
  const resumed = await rpc('trigger/all', {})
  check('恢复：不再暂停', resumed.paused === undefined, JSON.stringify(resumed.paused))

  // 设置：监听地址换成所有网卡要先确认；取消不改，允许后保存，卡片上的网址跟着换。
  await session.evaluate(clickTestId('wl-hub-settings'))
  await waitFor(session, has('wl-cfg-triggerHost'))
  await session.evaluate(clickTestId('wl-cfg-triggerHost'))
  await waitFor(session, has('wl-cfg-triggerHost-0.0.0.0'))
  // 等下拉框打开稳当：打开时设置页会滚一下露出选项，那次滚动的事件到下一帧才发；
  // 同一帧里就点选项的话，它落在确认卡打开之后，确认卡当是被滚走了、自己收起（真人点不了这么快）。
  await sleep(300)
  await session.evaluate(clickTestId('wl-cfg-triggerHost-0.0.0.0'))
  await waitFor(session, has('wl-cfg-triggerHost-confirm-pop'))
  await sleep(400)
  await capture(session, 'settings-host-confirm-light.png')
  await session.evaluate(
    `document.querySelector('[data-testid="wl-cfg-triggerHost-confirm-pop"] [data-confirm="cancel"]').click()`,
  )
  await sleep(400)
  check(
    '取消：监听地址不变，没有待保存的改动',
    !(await session.evaluate(has('wl-cfg-bar'))) &&
      /127\.0\.0\.1/u.test(await session.evaluate(textOf('[data-testid="wl-cfg-triggerHost"]'))),
  )
  await session.evaluate(clickTestId('wl-cfg-triggerHost'))
  await waitFor(session, has('wl-cfg-triggerHost-0.0.0.0'))
  // 等下拉框打开稳当：打开时设置页会滚一下露出选项，那次滚动的事件到下一帧才发；
  // 同一帧里就点选项的话，它落在确认卡打开之后，确认卡当是被滚走了、自己收起（真人点不了这么快）。
  await sleep(300)
  await session.evaluate(clickTestId('wl-cfg-triggerHost-0.0.0.0'))
  await waitFor(session, has('wl-cfg-triggerHost-confirm'))
  await sleep(300)
  await session.evaluate(clickTestId('wl-cfg-triggerHost-confirm'))
  await waitFor(session, has('wl-cfg-save'))
  await session.evaluate(clickTestId('wl-cfg-save'))
  await waitFor(session, `!(${has('wl-cfg-bar')})`)
  const hostConfig = await rpc('config/get', {})
  check('允许并保存后监听地址是 0.0.0.0', hostConfig.values.triggerHost === '0.0.0.0')
  // 卡片上的网址换成网卡地址、所有网卡时本机照样连得上：这时已没有开着的 HTTP 卡片，见单测。
  await session.evaluate(clickTestId('wl-hub-triggers'))
  await waitFor(session, has('wl-hub-trg-page'))
  await sleep(600)

  // 行上不放开关：选中那一行，右栏头部的开关就是卡片的开关；关掉后那一行的图标块变灰。
  await session.evaluate(`document.querySelector('${hookRow}').click()`)
  await sleep(500)
  await session.evaluate(clickTestId('wl-hub-trg-head-switch'))
  const hookOff = await waitTrigger(NAME2, 'hook', (item) => item.enabled === false, 10_000)
  check('「触发」页的开关关掉了这张卡片', hookOff?.enabled === false, JSON.stringify(hookOff))
  const rowOff = await waitFor(
    session,
    `document.querySelector('${hookRow}')?.dataset.off === 'true'`,
    { timeoutMs: 5_000 },
  )
    .then(() => true)
    .catch(() => false)
  check('关掉的卡片在左栏标成关着（图标块变灰）', rowOff)

  // 在画布上打开：换到夜间巡检，选中夜巡那张。
  await session.evaluate(
    `document.querySelector('[data-testid="wl-hub-trg"][data-value="${NAME}/nightly"]').click()`,
  )
  await sleep(600)
  await session.evaluate(clickTestId('wl-hub-trg-open'))
  await waitFor(session, `document.querySelector('[data-testid="wl-hub"]') === null`)
  await waitFor(
    session,
    `document.querySelector('[data-testid="wl-trigger-name"]')?.value === '夜巡' || document.querySelector('[data-testid="wl-trigger-name"]')?.textContent === '夜巡'`,
    { timeoutMs: 20_000 },
  )
  // 面板换过来之后画布还要一拍才把那张卡片标成选中。
  const selectedCard = await waitFor(
    session,
    `document.querySelector('${CARD}')?.classList.contains('selected') === true`,
    { timeoutMs: 5_000 },
  )
    .then(() => true)
    .catch(() => false)
  check('在画布上打开：换到那个工作流并选中这张卡片', selectedCard)

  const renamedUpstream = `${NAME}（改名后）`
  await rpc('graph/rename', { name: NAME, to: renamedUpstream })
  await session.evaluate(clickTestId('wl-hub-open'))
  await waitFor(session, has('wl-hub-triggers'))
  await session.evaluate(clickTestId('wl-hub-triggers'))
  await waitFor(session, `document.querySelector('${hookRow}') !== null`)
  await session.evaluate(`document.querySelector('${hookRow}').click()`)
  await waitFor(session, has('wl-hub-trg-tab-live'))
  await session.evaluate(clickTestId('wl-hub-trg-tab-live'))
  const upstreamPane = '[data-testid="wl-hub-trg-upstream"]'
  const keptHistory = await waitFor(
    session,
    `document.querySelector('${upstreamPane}')?.textContent.includes(${JSON.stringify(renamedUpstream)}) &&
     document.querySelector('${upstreamPane}')?.textContent.includes(${JSON.stringify(finishedId)})`,
    { timeoutMs: 8_000 },
  )
    .then(() => true)
    .catch(() => false)
  check('上游改名后仍显示之前的实例，并显示新名称', keptHistory)
  await patchCard(NAME2, 'hook', { enabled: undefined }).catch(() => {})
  await rpc('trigger/pause', { paused: false }).catch(() => {})
  await rpc('config/set', {
    revision: (await rpc('config/get', {})).revision,
    reset: ['triggerPort', 'triggerHost'],
  }).catch(() => {})

  // 宿主侧栏自己的一条不算：触发新建的会话出现在侧栏时，它偶尔会报一次打开失败（不是本插件的代码）。
  const errors = session.errors.filter((text) => !text.startsWith('Sidebar Session opening failed'))
  check('页面没有报错', errors.length === 0, errors.slice(0, 5).join(' || ').slice(0, 600))
} catch (error) {
  const cause =
    error instanceof Error && error.cause !== undefined
      ? `
cause: ${String(error.cause)}`
      : ''
  check(
    '探针跑完',
    false,
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}${cause}`,
  )
  if (session !== undefined) await capture(session, 'failure.png').catch(() => {})
} finally {
  session?.close()
  await env.stop().catch((error) => console.log('stop failed:', error))
  await rm(SHOTS_HOME, { recursive: true, force: true }).catch(() => {})
}

const failed = results.filter((item) => !item.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length === 0 ? 0 : 1)
