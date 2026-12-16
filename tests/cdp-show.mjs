/**
 * 画布展示模式的真浏览器验收：真指针、真按键，选择记在浏览器里（`workflow-lite.show`），以那里为准。
 *
 * 走一遍：模板缺省编辑 → 点「展示」按步骤骨架排开（资源停靠、看板同一比例、回头线、编辑工具藏起）→
 * 「显示」里换常用组合、单开类型、带说明（提问、触发、说明出现；只看流程时步骤上带产出个数）→
 * 悬停步骤亮出读写线（不弹短卡）→ 点一下弹短卡、指小签弹内容预览、← → 换步骤、Esc 关 →
 * E 来回切 → 看板单击进入交互、Esc 退出，双击放大 → 双击空白回编辑 →
 * 实例缺省展示、步骤上有状态标，点状态标出状态菜单。
 *
 * 不触发模型：实例走 `run/start`（前端发消息那一步不做），工作区是临时目录。
 *
 * usage: DSH_WEB_TOKEN=<token> node --experimental-strip-types tests/cdp-show.mjs [dark|light]
 */
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bootToCanvas,
  centerOf,
  mouseClick,
  mouseMove,
  pressKey,
  screenshot,
  settleAnimations,
} from './lib/canvas-harness.mjs'
import { openPage, waitFor } from './lib/cdp-session.mjs'
import { rpc } from './lib/web-session.mjs'

const NAME = `show-${Date.now().toString(36)}`
const WORKSPACE = join(tmpdir(), `wl-show-${Date.now().toString(36)}`)
const theme = process.argv[2] ?? 'light'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let step = 0
function check(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function pass(message) {
  step += 1
  console.log(`  ${String(step).padStart(2)} ${message}`)
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`
const exists = (testId) => `${q(`[data-testid="${testId}"]`)} !== null`
const click = (selector) => `${q(selector)}.click()`
const ids = (testId) =>
  `[...document.querySelectorAll('[data-testid="${testId}"]')].map((el) => el.dataset.id).sort().join(',')`
const SHOW_READY = `${q('[data-testid="wl-show"][data-ready]')} !== null`
const prefs = () =>
  `JSON.parse(localStorage.getItem('workflow-lite.show') ?? '{}')[${JSON.stringify(NAME)}] ?? {}`
/** 「显示」弹层开着就点一下关上，关着就打开。 */
const togglePick = click('[data-testid="wl-show-pick"]')

const edge = (source, target, when) => ({
  id: `${source}->${target}${when ? `#${when}` : ''}`,
  source,
  target,
  sourceHandle: null,
  targetHandle: null,
  ...(when ? { data: { when } } : {}),
})
const stepNode = (id, label, x, y, icon, color, description) => ({
  id,
  type: 'wfNode',
  position: { x, y },
  data: { label, prompt: `${label}：按要求完成。`, icon, color, description },
})
const resource = (id, x, y, data) => ({ id, type: 'wfResource', position: { x, y }, data })
/** 两块看板：「汇总」是读的文字，「覆盖率」是写的文件（文字只能读，写了建不出实例）。 */
const DOC = {
  nodes: [
    stepNode('impl', '实现改动', 300, 200, 'implement', 'blue', '按需求改代码并补测试'),
    stepNode('review', '代码审查', 620, 200, 'review', 'green', '逐条检查正确性与风格'),
    stepNode('fix', '修复问题', 940, 60, 'fix', 'amber', '按审查意见修改'),
    stepNode('sum', '汇总结论', 940, 340, 'scan', 'teal', '写一份给人看的总结'),
    {
      id: 'ask',
      type: 'wfInput',
      position: { x: 0, y: 100 },
      data: { question: '这次改动的范围？' },
    },
    resource('spec', 0, 300, {
      label: '需求说明',
      items: [{ kind: 'file', value: 'docs/spec.md' }],
    }),
    resource('reviewmd', 620, 420, { items: [{ kind: 'file', value: 'review.md' }] }),
    /** 资源组：两项，展示时缺省拆成两条。 */
    resource('kit', 620, 0, {
      items: [
        { kind: 'skill', value: 'code-review' },
        { kind: 'url', value: 'https://example.com/style-guide' },
      ],
    }),
    resource('notes', 300, 600, {
      label: '汇总',
      items: [{ kind: 'text', value: '# 本次结论\n\n- 验签补上时间窗\n- 新增 12 个测试' }],
      view: { width: 448, height: 256 },
    }),
    resource('cov', 300, 900, {
      label: '覆盖率',
      items: [{ kind: 'file', value: 'out/coverage.md' }],
      view: { width: 208, height: 160 },
    }),
    {
      id: 'nightly',
      type: 'wfTrigger',
      position: { x: -300, y: 200 },
      data: {
        label: '每晚',
        source: { kind: 'schedule', schedule: { kind: 'daily', time: '02:00' } },
      },
    },
  ],
  edges: [
    edge('impl', 'review'),
    edge('review', 'fix', 'fail'),
    edge('review', 'sum', 'pass'),
    edge('fix', 'review'),
    edge('ask', 'impl'),
    edge('spec', 'impl'),
    edge('spec', 'review'),
    edge('review', 'reviewmd'),
    edge('reviewmd', 'fix'),
    edge('kit', 'review'),
    edge('notes', 'sum'),
    edge('impl', 'cov'),
  ],
  settings: { runState: true },
  viewport: { x: 0, y: 0, zoom: 1 },
}

console.log(`# 展示模式验收：${NAME}`)
await rpc('graph/create', { name: NAME })
const disk = await rpc('graph/load', { name: NAME })
await rpc('graph/save', { name: NAME, document: DOC, baseHash: disk.hash })
await mkdir(WORKSPACE, { recursive: true })

const session = await openPage()
let instance = null
try {
  if (theme === 'dark')
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    })
  await bootToCanvas(session, NAME)
  check(await session.evaluate(exists('wl-canvas')), '模板缺省应是编辑模式')
  check(
    await session.evaluate(`${q('[data-testid="wl-show-pick"]')}.closest('[inert]') !== null`),
    '编辑模式下不该看到「显示」',
  )
  pass('模板打开是编辑模式，「显示」藏着')

  // 1) 切到展示：按步骤骨架排开。
  await session.evaluate(click('[data-testid="wl-canvas-mode-show"]'))
  await waitFor(session, SHOW_READY)
  await sleep(700)
  check(
    (await session.evaluate(
      `[...document.querySelectorAll('[data-testid="wl-show-step"]')].map((el) => el.dataset.step).sort().join(',')`,
    )) === 'fix,impl,review,sum',
    '四个步骤都在',
  )
  const docked = (await session.evaluate(ids('wl-show-dock'))).split(',')
  check(
    ['ask', 'kit#0', 'kit#1', 'reviewmd', 'spec'].every((id) => docked.includes(id)) &&
      !docked.includes('kit'),
    `缺省「全部」：停靠读写的文件和提问，资源组拆成一项一条：${docked}`,
  )
  check(await session.evaluate(exists('wl-show-trigger')), '缺省「全部」带触发')
  check(
    (await session.evaluate(`${q('[data-id="kit#1"]')}.textContent`)).includes('example.com'),
    '拆开的一条写的是那一项',
  )
  check((await session.evaluate(ids('wl-show-board'))) === 'cov,notes', '两块看板在展台上')
  const scales = await session.evaluate(
    `[...document.querySelectorAll('[data-testid="wl-show-board"] [style*="scale"]')].map((el) => el.style.transform)`,
  )
  check(scales.length === 2 && scales[0] === scales[1], `看板同一比例：${scales}`)
  check(
    await session.evaluate(`${q('[data-testid="wl-show"] [data-back]')} !== null`),
    '「修复问题 → 代码审查」是回头线',
  )
  check(
    await session.evaluate(`${q('[data-testid="wl-tidy"]')}?.closest('[inert]') != null`),
    '展示模式下编辑工具藏起',
  )
  check((await session.evaluate(prefs())).template === 'show', '模式记在浏览器里')
  await screenshot(session, `show-01-enter-${theme}.png`)
  pass('点「展示」：步骤骨架、文件停靠、看板同一比例、回头线；编辑工具藏起，选择记住')

  // 2) 「显示」：常用组合、单开类型、步骤说明。
  await session.evaluate(togglePick)
  await waitFor(session, exists('wl-show-preset-all'))
  await session.evaluate(click('[data-testid="wl-show-preset-all"]'))
  await waitFor(session, `${q('[data-testid="wl-show-dock"][data-id="ask"]')} !== null`)
  check(await session.evaluate(exists('wl-show-trigger')), '「全部」带触发')
  await session.evaluate(click('[data-testid="wl-show-desc"]'))
  await waitFor(session, `${q('[data-step="impl"]')}.textContent.includes('按需求改代码并补测试')`)
  const saved = await session.evaluate(prefs())
  check(
    saved.types?.length === 5 && saved.desc === true,
    `类型与说明记住：${JSON.stringify(saved)}`,
  )
  await screenshot(session, `show-02-all-${theme}.png`)
  await session.evaluate(click('[data-testid="wl-show-preset-flow"]'))
  await waitFor(session, `document.querySelectorAll('[data-testid="wl-show-dock"]').length === 0`)
  check(
    (await session.evaluate(
      `document.querySelectorAll('[data-testid="wl-show-board"]').length`,
    )) === 0,
    '只看流程：没有看板',
  )
  check(
    (await session.evaluate(
      `${q('[data-step="impl"] [data-testid="wl-show-files-cat"]')}?.getAttribute('aria-label')`,
    )) === '写了 1 个文件，展示里没画出来',
    '只看流程：「实现改动」上标着写了 1 个文件',
  )
  await session.evaluate(click('[data-testid="wl-show-type-input"]'))
  await waitFor(session, `${q('[data-testid="wl-show-dock"][data-id="ask"]')} !== null`)
  check(
    await session.evaluate(`${q('[data-testid="wl-show-pick"]')}.textContent.includes('自定义')`),
    '单开一种类型后是「自定义」',
  )
  await session.evaluate(click('[data-testid="wl-show-preset-out"]'))
  await session.evaluate(click('[data-testid="wl-show-desc"]'))
  // 「资源与产出」开着时才有「拆开资源组」；关掉就整个资源一条。
  await waitFor(session, exists('wl-show-split'))
  await session.evaluate(click('[data-testid="wl-show-split"]'))
  await waitFor(session, `${q('[data-testid="wl-show-dock"][data-id="kit"]')} !== null`)
  check((await session.evaluate(prefs())).split === false, '拆不拆开记住')
  await session.evaluate(click('[data-testid="wl-show-split"]'))
  await waitFor(session, `${q('[data-testid="wl-show-dock"][data-id="kit#0"]')} !== null`)
  await session.evaluate(click('[data-testid="wl-show-type-resource"]'))
  await waitFor(session, `${q('[data-testid="wl-show-split"]')} === null`)
  await session.evaluate(click('[data-testid="wl-show-type-resource"]'))
  await session.evaluate(togglePick)
  await waitFor(session, `${q('[data-testid="wl-show-preset-out"]')} === null`)
  await sleep(700)
  pass(
    '「显示」：全部带提问、触发与说明；只看流程时步骤上标文件数；单开类型是「自定义」；资源组拆不拆开',
  )

  // 3) 短卡：悬停只亮线不弹；点一下弹，指卡里的小签旁边弹内容预览，← → 换步骤，Esc 关。
  const card = '[data-testid="wl-show-card"]'
  /** 卡里文字是 `text` 的那个小签 / 那一行的中心。 */
  const inCard = (text) =>
    session.evaluate(`(() => {
      const el = [...document.querySelectorAll('${card} button')].find((b) => b.textContent.includes(${JSON.stringify(text)}) && b.textContent.length < 40)
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
  const fix = await centerOf(session, '[data-step="fix"]')
  await mouseMove(session, fix)
  await waitFor(session, `${q('[data-testid="wl-show"] svg [data-on="true"]')} !== null`)
  await sleep(900)
  check(!(await session.evaluate(exists('wl-show-card'))), '悬停停多久都不弹短卡')
  await mouseClick(session, fix)
  await waitFor(session, exists('wl-show-card'))
  check(await session.evaluate(`${q(card)}.textContent.includes('review.md')`), '短卡列出读的文件')
  // 短卡从一个点长出来：停稳了再量小签的位置。
  await settleAnimations(session, { quiet: true })
  await mouseMove(session, await inCard('review.md'))
  await waitFor(session, exists('wl-show-preview'))
  await screenshot(session, `show-03-card-${theme}.png`)
  await mouseMove(session, { x: 4, y: 4 })
  await sleep(500)
  check(await session.evaluate(exists('wl-show-card')), '指针离开短卡不收')
  const before = await session.evaluate(
    `${q('[data-testid="wl-show-step"][data-peek="true"]')}.dataset.step`,
  )
  await pressKey(session, 'ArrowRight')
  await waitFor(
    session,
    `${q('[data-testid="wl-show-step"][data-peek="true"]')}?.dataset.step !== ${JSON.stringify(before)}`,
  )
  await pressKey(session, 'Escape')
  await waitFor(session, `${q(card)} === null`)
  pass('悬停亮出读写线不弹短卡；点一下弹，指小签弹内容预览，← → 换步骤，Esc 关')

  // 线：点线上的牌子弹这条线的短卡（条件、交接），再点同一块收起，Esc 也收。
  await pressKey(session, 'f')
  await sleep(700)
  const chip = '[data-testid="wl-show-chip"][data-line="review->fix#fail"]'
  await mouseClick(session, await centerOf(session, chip))
  const lineCard = '[data-testid="wl-show-line-card"]'
  await waitFor(session, `${q(lineCard)} !== null`)
  const lineText = await session.evaluate(`${q(lineCard)}.textContent`)
  check(
    lineText.includes('流转条件') && lineText.includes('交接'),
    `线的短卡写条件和交接：${lineText}`,
  )
  await mouseClick(session, await centerOf(session, chip))
  await waitFor(session, `${q(lineCard)} === null`)
  await mouseClick(session, await centerOf(session, chip))
  await waitFor(session, `${q(lineCard)} !== null`)
  await pressKey(session, 'Escape')
  await waitFor(session, `${q(lineCard)} === null`)
  pass('点线上的牌子弹短卡写条件和交接，再点收起，Esc 收起')

  // 停靠条：悬停亮出用它的步骤和虚线（虚线画在所有块上面），短卡讲这一项和谁读。
  // 上一步的左右键把视口挪走了：F 看全图，等它停下再量位置。
  await pressKey(session, 'f')
  await sleep(700)
  const spec = '[data-testid="wl-show-dock"][data-id="spec"]'
  await mouseMove(session, await centerOf(session, spec))
  await waitFor(session, `${q('[data-step="review"]')}.dataset.lit === 'true'`)
  check(
    await session.evaluate(
      `${q('[data-testid="wl-show"] svg [data-on="true"]')}?.closest('svg').nextElementSibling === null`,
    ),
    '悬停虚线那一层在所有块后面挂（画在上面）',
  )
  await mouseClick(session, await centerOf(session, spec))
  await waitFor(session, exists('wl-show-card'))
  const cardText = await session.evaluate(`${q(card)}.textContent`)
  check(
    cardText.includes('需求说明') && cardText.includes('spec.md'),
    `资料的短卡列出名字和那一项：${cardText}`,
  )
  // 拆开的一条只讲这一项（属于哪个资源组），不列谁读。
  check(cardText.includes('属于'), `拆开的一条写明属于哪个资源组：${cardText}`)
  check((await session.evaluate(`${q(spec)}.dataset.peek`)) === 'true', '短卡开着的停靠条标成选中')
  // 拆开的一条：预览直接接在卡片底部，不用再指。
  await waitFor(session, `${q(`${card} [data-testid="wl-show-preview"]`)} !== null`)
  await screenshot(session, `show-03b-dock-card-${theme}.png`)
  await pressKey(session, 'Escape')
  await waitFor(session, `${q(card)} === null`)
  pass('停靠条：悬停亮出用它的步骤，点一下弹短卡讲这一项和谁读，预览接在底部；Esc 收起')

  await session.evaluate(click('[data-testid="wl-canvas-mode-edit"]'))
  await waitFor(session, exists('wl-canvas'))

  // 4) E 来回切（切过之后焦点留在画布上）。
  await session.evaluate(`${q('[data-testid="wl-canvas"]')}.focus()`)
  await pressKey(session, 'e', { text: 'e' })
  await waitFor(session, SHOW_READY)
  await pressKey(session, 'e', { text: 'e' })
  await waitFor(session, exists('wl-canvas'))
  await pressKey(session, 'e', { text: 'e' })
  await waitFor(session, SHOW_READY)
  await sleep(700)
  pass('E 连按三次：编辑、展示来回切')

  // 5) 看板：单击交互、Esc 退出；双击放大。
  const board = '[data-testid="wl-show-board"][data-id="notes"]'
  await mouseClick(
    session,
    await centerOf(session, `${board} [data-testid="wl-show-board-window"]`),
  )
  await waitFor(session, `${q(board)}.dataset.live === 'true'`)
  await pressKey(session, 'Escape')
  await waitFor(session, `${q(board)}.dataset.live === undefined`)
  await session.evaluate(
    `${q(`${board} [data-testid="wl-show-board-window"]`)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
  )
  await waitFor(session, exists('wl-viewer-body'))
  await pressKey(session, 'Escape')
  await waitFor(session, `${q('[data-testid="wl-viewer-body"]')} === null`)
  pass('看板单击进入交互、Esc 退出；双击放大查看')

  // 6) 双击空白回编辑。
  const blank = await session.evaluate(`(() => {
    const pane = document.querySelector('.react-flow__pane').getBoundingClientRect();
    for (let y = pane.top + 40; y < pane.bottom - 40; y += 17) for (let x = pane.left + 40; x < pane.right - 40; x += 23) {
      const el = document.elementFromPoint(x, y);
      if (el && el.classList.contains('react-flow__pane')) return { x: Math.round(x), y: Math.round(y) };
    }
    return null;
  })()`)
  check(blank !== null, '展示画布上找得到空白')
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...blank })
  for (const clickCount of [1, 2]) {
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      ...blank,
      button: 'left',
      buttons: 1,
      clickCount,
    })
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      ...blank,
      button: 'left',
      buttons: 0,
      clickCount,
    })
  }
  await waitFor(session, exists('wl-canvas'))
  check((await session.evaluate(prefs())).template === 'edit', '回编辑也记住')
  pass('双击空白回编辑')

  // 7) 实例：缺省展示，状态标点开状态菜单。
  const origin = await session.evaluate(`${q('[data-testid="wl-root"]')}.dataset.session`)
  const started = await rpc('run/start', { workflow: NAME, session: origin, cwd: WORKSPACE })
  instance = started.instance.id
  await waitFor(session, exists('wl-fresh-run'), { timeoutMs: 20_000 })
  await session.evaluate(click('[data-testid="wl-fresh-run"] button'))
  await waitFor(session, `${q('[data-testid="wl-root"]')}.dataset.mode === 'run'`)
  await waitFor(session, SHOW_READY, { timeoutMs: 20_000 })
  check(
    (await session.evaluate(
      `document.querySelectorAll('[data-testid="wl-show-status"]').length`,
    )) === 4,
    '实例里每个步骤带状态标',
  )
  await sleep(700)
  await mouseClick(
    session,
    await centerOf(session, '[data-step="impl"] [data-testid="wl-show-status"]'),
  )
  await waitFor(session, exists('wl-run-menu'))
  await screenshot(session, `show-04-run-${theme}.png`)
  await pressKey(session, 'Escape')
  await waitFor(session, `${q('[data-testid="wl-run-menu"]')} === null`)
  pass('实例缺省展示，步骤带状态标，点状态标出状态菜单')

  console.log('\n✅ 展示模式验收全部通过')
} catch (error) {
  await screenshot(session, `show-fail-${theme}.png`).catch(() => {})
  console.error(
    `\n❌ 第 ${step + 1} 步失败：${error instanceof Error ? error.message : String(error)}`,
  )
  process.exitCode = 1
} finally {
  if (instance !== null) await rpc('run/delete', { id: instance, withState: true }).catch(() => {})
  await rpc('graph/delete', { name: NAME }).catch(() => {})
  await rm(WORKSPACE, { recursive: true, force: true }).catch(() => {})
  session.close()
}
