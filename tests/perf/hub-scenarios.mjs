/**
 * 性能场景（真浏览器）：工作流中心（运行实例、工作流、触发、记忆）在数据较多时的切页与切项跟手性。
 *
 * 自备一次性 DSH 实例与私有 headless Chrome（不碰日常环境），单条命令即可复现与对比。
 *
 * usage: node --experimental-strip-types tests/perf/hub-scenarios.mjs
 *          [--workflows 60] [--triggers-per-wf 3] [--runs 100] [--memories 60]
 *          [--only 触发] [--profile] [--mut] [--out result.json]
 */
import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RunService } from '../../src/host/runs/service.ts'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import { memoryFolder } from '../../src/host/store/paths.ts'
import { createRepository } from '../../src/host/store/repository.ts'
import { newFireId, TriggerStore } from '../../src/host/triggers/store.ts'
import { sleep } from '../lib/big-canvas.mjs'
import { bootToCanvas } from '../lib/canvas-harness.mjs'
import { openPage, waitFor } from '../lib/cdp-session.mjs'
import { rpc } from '../lib/web-session.mjs'
import { installShotsCookie, SHOTS_SESSION_TITLE, startShotsEnv } from '../support/shots-env.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const SCRATCH = join(HERE, '..', 'runs', 'perf-hub')
const CHROME = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? fallback : process.argv[i + 1]
}
const WORKFLOWS = Number(arg('workflows', '60'))
const TRIGGERS_PER_WF = Number(arg('triggers-per-wf', '3'))
const RUNS = Number(arg('runs', '100'))
const MEMORIES = Number(arg('memories', '60'))
const ONLY = arg('only', '')
const OUT = arg('out', '')
const PROFILE = process.argv.includes('--profile')
const MUT = process.argv.includes('--mut')

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      server.close(() => resolve(addr.port))
    })
    server.on('error', reject)
  })
}

async function launchChrome() {
  const port = await freePort()
  const profileDir = join(tmpdir(), `dsh-perf-hub-chrome-${port}`)
  await mkdir(profileDir, { recursive: true })
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const cdpHttp = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const list = await fetch(`${cdpHttp}/json`).then((r) => r.json())
      if (Array.isArray(list) && list.some((t) => t.type === 'page')) {
        return {
          cdpHttp,
          stop: async () => {
            child.kill()
            await sleep(200)
            await rm(profileDir, { recursive: true, force: true }).catch(() => {})
          },
        }
      }
    } catch {
      // 等待端口就绪
    }
    await sleep(150)
  }
  child.kill()
  throw new Error('headless Chrome 启动超时')
}

function makeWorkflowDoc(wfIndex, triggerCount, workspace) {
  const triggerSources = [
    (i) => ({
      kind: 'schedule',
      schedule: { kind: 'daily', time: `${String(i % 24).padStart(2, '0')}:30` },
    }),
    (i) => ({
      kind: 'schedule',
      schedule: { kind: 'every', seconds: 300 + (i % 10) * 60 },
      check: { command: 'echo ok', when: 'change' },
    }),
    (i) => ({
      kind: 'http',
      hook: `perf-hook-${wfIndex}-${i}`,
      token: `perf-token-${wfIndex}-${i}`,
    }),
    () => ({ kind: 'listen', command: 'node watch.mjs' }),
  ]
  const nodes = []
  for (let i = 0; i < triggerCount; i += 1) {
    const source = triggerSources[(wfIndex + i) % triggerSources.length](i)
    const enabled = source.kind !== 'listen' && i % 3 !== 2
    nodes.push({
      id: `trg-${i + 1}`,
      type: 'wfTrigger',
      position: { x: i * 260, y: 0 },
      data: {
        label: `触发任务 ${wfIndex + 1}-${i + 1}`,
        source,
        workspace,
        enabled,
      },
    })
  }
  for (let s = 1; s <= 3; s += 1) {
    nodes.push({
      id: `step-${s}`,
      type: 'wfNode',
      position: { x: (s - 1) * 280, y: 200 },
      data: { label: `步骤 ${s}`, prompt: `执行步骤 ${s} 并汇总结果。` },
    })
  }
  return {
    nodes,
    edges: [
      { id: 'e1', source: 'step-1', target: 'step-2', sourceHandle: null, targetHandle: null },
      { id: 'e2', source: 'step-2', target: 'step-3', sourceHandle: null, targetHandle: null },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { runState: true },
  }
}

async function seedHeavyData(dataDir, env) {
  const session = { id: env.sessionId, cwd: env.workspaceDir }
  const tagsPool = ['运维', '研发', '巡检', '发布', '数据', '告警']
  const docs = new Map()
  const t0 = performance.now()

  // 1. 记忆
  for (let i = 0; i < MEMORIES; i += 1) {
    const id = `mem-${String(i + 1).padStart(3, '0')}`
    const type = i % 2 === 0 ? 'workflow' : 'step'
    const { memory } = await rpc('memory/create', {
      id,
      type,
      name: `记忆条目 ${i + 1}`,
      description: `用于性能复现的第 ${i + 1} 条记忆说明。`,
    })
    await writeFile(
      join(memoryFolder(dataDir, memory.id), 'SKILL.md'),
      `---\nname: ${id}\ndescription: perf memory ${i + 1}\n---\n\n# 记忆 ${i + 1}\n`,
    )
  }

  // 2. 工作流 + 触发卡片
  for (let i = 0; i < WORKFLOWS; i += 1) {
    const name = `工作流-${String(i + 1).padStart(3, '0')}`
    await rpc('graph/create', { name })
    const disk = await rpc('graph/load', { name })
    const doc = makeWorkflowDoc(i, TRIGGERS_PER_WF, session.cwd)
    await rpc('graph/save', { name, document: doc, baseHash: disk.hash })
    await rpc('graph/tags', {
      name,
      tags: [tagsPool[i % tagsPool.length], tagsPool[(i + 2) % tagsPool.length]],
    })
    if (i < 15) {
      await rpc('graph/versionSave', { name, note: `版本 1` })
    }
    docs.set(name, (await rpc('graph/load', { name })).document)
  }

  // 3. 运行实例
  const runService = new RunService({ dataDir: () => dataDir, validate: () => [] })
  const wfNames = [...docs.keys()]
  const statuses = ['done', 'running', 'failed', 'waiting', 'cancelled', 'pending']
  for (let i = 0; i < RUNS; i += 1) {
    const wfName = wfNames[i % wfNames.length]
    const doc = docs.get(wfName)
    const status = statuses[i % statuses.length]
    const prepared = await runService.prepare({
      workflow: wfName,
      document: doc,
      session,
      goal: `批量任务 #${i + 1}（${wfName}）`,
      reuse: false,
    })
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.error))
    if (status === 'pending') continue
    await runService.state(prepared.result.id, session, {
      status,
      nodes: {
        'step-1': { status: 'done', summary: '完成' },
        'step-2': { status: status === 'done' ? 'done' : status },
      },
    })
  }

  // 4. 触发历史记录（写进 SQLite）
  const database = new PluginDatabase(() => join(dataDir, DATABASE_FILE))
  try {
    const repository = createRepository({ dataDir })
    const store = new TriggerStore(repository, database)
    const now = Date.now()
    const historyWfs = Math.min(WORKFLOWS, 30)
    let serial = 0
    for (let i = 0; i < historyWfs; i += 1) {
      const wfName = wfNames[i]
      const workflowId = repository.workflowByName(wfName).id
      for (let t = 0; t < TRIGGERS_PER_WF; t += 1) {
        const node = `trg-${t + 1}`
        for (let h = 0; h < 12; h += 1) {
          serial += 1
          const at = now - (1 + h * 6 + t) * 3_600_000
          const outcome = h === 0 && i % 3 === 0 ? 'failed' : h % 4 === 0 ? 'skipped' : 'sent'
          const id = `${newFireId(new Date(at)).slice(0, -4)}${serial.toString(16).padStart(4, '0')}`
          await store.record(workflowId, {
            record: {
              id,
              workflow: wfName,
              workflowId,
              node,
              name: `触发任务 ${i + 1}-${t + 1}`,
              channel: 'schedule',
              at,
              outcome,
              ...(outcome === 'failed' ? { reason: '演示失败' } : {}),
            },
          })
        }
      }
    }
  } finally {
    database.close()
  }

  const elapsed = Math.round(performance.now() - t0)
  console.log(
    `造数完成（${elapsed}ms）：${WORKFLOWS} 工作流、${WORKFLOWS * TRIGGERS_PER_WF} 触发器、${RUNS} 实例、${MEMORIES} 记忆`,
  )
  return wfNames[0]
}

const INSTALL = `(() => {
  const p = window.__perf = { on: false };
  p.start = () => {
    p.frames = []; p.at = []; p.long = []; p.clicks = [];
    let last = performance.now();
    p.on = true;
    const loop = (t) => { p.frames.push(t - last); p.at.push(t); last = t; if (p.on) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    p.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) p.long.push(e.duration); });
    p.po.observe({ type: 'longtask' });
    p.ev = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.name === 'pointerdown' || e.name === 'click' || e.name === 'mousedown') {
          p.clicks.push({ name: e.name, dur: +e.duration.toFixed(1), proc: +(e.processingEnd - e.processingStart).toFixed(1) });
        }
      }
    });
    p.ev.observe({ type: 'event', durationThreshold: 16 });
    p.mut = { added: 0, removed: 0, attrs: 0, text: 0, byAttr: {}, what: {} };
    const root = document.querySelector('[data-testid="wl-hub"]') ?? document.body;
    p.mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') {
          p.mut.added += m.addedNodes.length; p.mut.removed += m.removedNodes.length;
          for (const n of [...m.addedNodes, ...m.removedNodes]) {
            const el = n.nodeType === 1 ? n : m.target;
            const cls = String(el.className?.baseVal ?? el.className ?? '').split(' ')[0].replace(/^[A-Za-z0-9_-]{6}_/, '');
            const key = (n.nodeType === 1 ? '' : '#text in ') + el.tagName.toLowerCase() + (cls ? '.' + cls : '');
            p.mut.what[key] = (p.mut.what[key] ?? 0) + 1;
          }
        } else if (m.type === 'attributes') {
          p.mut.attrs += 1;
          const cls = String(m.target.className?.baseVal ?? m.target.className ?? '').split(' ')[0].replace(/^[A-Za-z0-9_-]{6}_/, '');
          const key = m.attributeName + ' @ ' + m.target.tagName.toLowerCase() + (cls ? '.' + cls : '');
          p.mut.byAttr[key] = (p.mut.byAttr[key] ?? 0) + 1;
        } else p.mut.text += 1;
      }
    });
    p.mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  p.stop = () => {
    p.on = false; p.po.disconnect(); p.ev.disconnect(); p.mo.disconnect();
    const q = (list, x) => list.length ? +list[Math.min(list.length - 1, Math.floor(list.length * x))].toFixed(1) : 0;
    const f = p.frames.slice(1).sort((a, b) => a - b);
    return {
      frames: f.length, p50: q(f, 0.5), p90: q(f, 0.9), max: q(f, 1),
      over33: f.filter((x) => x > 33.4).length,
      longTasks: p.long.length, longSum: Math.round(p.long.reduce((a, b) => a + b, 0)),
      clicks: p.clicks,
      mut: {
        ...p.mut,
        byAttr: Object.fromEntries(Object.entries(p.mut.byAttr).sort((a, b) => b[1] - a[1]).slice(0, 6)),
        what: Object.fromEntries(Object.entries(p.mut.what).sort((a, b) => b[1] - a[1]).slice(0, 8)),
      },
    };
  };
  p.settled = () => new Promise((resolve) => {
    let calm = 0; let last = performance.now(); let since = last;
    const loop = (t) => {
      if (t - last < 25) calm += 1; else { calm = 0; since = t; }
      last = t;
      if (calm >= 8) resolve(since); else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  return true;
})()`

const METRIC_KEYS = ['ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'TaskDuration']
async function metrics(session) {
  const { metrics: list } = await session.send('Performance.getMetrics')
  return Object.fromEntries(
    list.filter((m) => METRIC_KEYS.includes(m.name)).map((m) => [m.name, m.value]),
  )
}

async function clickReal(session, selector) {
  const box = await session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!(el instanceof HTMLElement)) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`)
  if (box === null) throw new Error(`找不到元素：${selector}`)
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: box.x,
    y: box.y,
    button: 'none',
  })
  const t0 = await session.evaluate('performance.now()')
  // 记录点下去后第一帧画出来的时间（跟手性核心指标）
  const firstPaintPromise = session.evaluate(
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame((t) => r(t))))',
  )
  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: box.x,
    y: box.y,
    button: 'left',
    clickCount: 1,
  })
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: box.x,
    y: box.y,
    button: 'left',
    clickCount: 1,
  })
  const tPaint = await firstPaintPromise
  return { t0, firstPaintMs: Math.round(tPaint - t0) }
}

const regionCache = new Map()
async function regionOf(url, line) {
  if (!regionCache.has(url)) {
    const text = await fetch(url, { headers: { cookie: process.env.DSH_AUTH_COOKIE ?? '' } })
      .then((r) => r.text())
      .catch(() => '')
    const list = []
    text.split('\n').forEach((l, i) => {
      const m = /\/\/#region (.*)$/.exec(l)
      if (m) list.push([i, m[1].replace(/.*node_modules\//, '').replace(/^src\/client\//, '')])
    })
    regionCache.set(url, list)
  }
  let hit = '?'
  for (const [start, name] of regionCache.get(url)) {
    if (start > line) break
    hit = name
  }
  return hit
}

async function topSelf(profile, n = 12) {
  const self = new Map()
  const byId = new Map(profile.nodes.map((node) => [node.id, node]))
  const keys = new Map()
  for (const node of profile.nodes) {
    const cf = node.callFrame
    const where = cf.url.includes('/plugins/')
      ? await regionOf(cf.url, cf.lineNumber)
      : (cf.url.split('/').pop() || '(native)').slice(0, 30)
    keys.set(node.id, `${cf.functionName || '(anon)'} [${where}]`)
  }
  profile.samples.forEach((id, i) => {
    const node = byId.get(id)
    if (['(idle)', '(program)'].includes(node.callFrame.functionName)) return
    const k = keys.get(id)
    self.set(k, (self.get(k) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000)
  })
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${v.toFixed(0).padStart(6)}ms  ${k}`)
}

const results = {}
async function measure(session, label, act) {
  if (ONLY !== '' && !label.includes(ONLY)) return
  await sleep(400)
  await session.evaluate('window.__perf.start()')
  const before = await metrics(session)
  if (PROFILE) await session.send('Profiler.start')
  const own = await act()
  await sleep(300)
  const profile = PROFILE ? (await session.send('Profiler.stop')).profile : null
  const after = await metrics(session)
  const f = await session.evaluate('window.__perf.stop()')
  const main = Object.fromEntries(
    METRIC_KEYS.map((k) => [
      k.replace('Duration', '').replace('RecalcStyle', 'Style'),
      Math.round((after[k] - before[k]) * 1000),
    ]),
  )
  results[label] = { ...f, main, ...(own ?? {}) }
  console.log(`\n■ ${label}`)
  if (own && Object.keys(own).length > 0) console.log(`  ${JSON.stringify(own)}`)
  console.log(
    `  帧 ${f.frames}  p50 ${f.p50}  p90 ${f.p90}  最大 ${f.max}  >33ms ${f.over33}  长任务 ${f.longTasks}（${f.longSum}ms）`,
  )
  if (f.clicks.length > 0) console.log(`  EventTiming(>16ms): ${JSON.stringify(f.clicks)}`)
  console.log(
    `  主线程 ms：脚本 ${main.Script}  样式 ${main.Style}  布局 ${main.Layout}  合计 ${main.Task}`,
  )
  if (MUT) {
    console.log(
      `  DOM：插入 ${f.mut.added}  移除 ${f.mut.removed}  属性 ${f.mut.attrs} ${JSON.stringify(f.mut.byAttr)}`,
    )
    if (f.mut.added + f.mut.removed > 0) console.log(`  插拔：${JSON.stringify(f.mut.what)}`)
  }
  if (profile !== null) {
    console.log('  CPU 自耗时最多：')
    for (const line of await topSelf(profile)) console.log(`    ${line}`)
  }
}

async function benchRpc(name, endpoint, payload) {
  const t0 = performance.now()
  const res = await rpc(endpoint, payload)
  const t1 = performance.now()
  await rpc(endpoint, payload)
  const t2 = performance.now()
  const size = JSON.stringify(res).length
  console.log(
    `  RPC ${name.padEnd(16)} 首次 ${Math.round(t1 - t0)}ms  二次 ${Math.round(t2 - t1)}ms  体积 ${(size / 1024).toFixed(1)}KB`,
  )
  return { coldMs: Math.round(t1 - t0), warmMs: Math.round(t2 - t1), kb: +(size / 1024).toFixed(1) }
}

await rm(SCRATCH, { recursive: true, force: true })
const chrome = await launchChrome()
const env = await startShotsEnv({
  dataDir: join(SCRATCH, 'data'),
  workspaceDir: join(SCRATCH, 'ws'),
  home: join(SCRATCH, 'home'),
})
let session
try {
  const firstWf = await seedHeavyData(join(SCRATCH, 'data'), env)

  console.log('\n── 主机 RPC 耗时 ──')
  results._rpc = {
    runs: await benchRpc('run/list(all)', 'run/list', { session: env.sessionId, all: true }),
    workflows: await benchRpc('graph/list', 'graph/list', {}),
    triggers: await benchRpc('trigger/all', 'trigger/all', {}),
    memories: await benchRpc('memory/list', 'memory/list', {}),
  }

  session = await openPage(chrome.cdpHttp)
  await session.send('Network.clearBrowserCookies').catch(() => {})
  await installShotsCookie(session, env.base, env.cookie)
  await bootToCanvas(session, firstWf, {
    width: 1600,
    height: 960,
    sessionTitle: SHOTS_SESSION_TITLE,
  })
  await session.send('Performance.enable')
  if (PROFILE) {
    await session.send('Profiler.enable')
    await session.send('Profiler.setSamplingInterval', { interval: 200 })
  }

  // 打开工作流中心（从模板画布点开默认落到「工作流」页）
  await clickReal(session, '[data-testid="wl-hub-open"]')
  await waitFor(
    session,
    `document.querySelectorAll('[data-testid="wl-hub-wf"], [data-testid="wl-hub-run"]').length > 0`,
    { timeoutMs: 15_000 },
  )
  await sleep(600)
  await session.evaluate(INSTALL)

  // 统计切页（必须确保元素位于激活可见槽位，不被隐藏常驻槽误判）
  const visibleRowExpr = (testId) =>
    `[...document.querySelectorAll('[data-testid=${JSON.stringify(testId)}]')].some((el) => el.closest('[data-active="false"]') === null)`
  const switchTab = async (tab, testId) => {
    const { t0, firstPaintMs } = await clickReal(session, `[data-testid="wl-hub-${tab}"]`)
    await waitFor(session, visibleRowExpr(testId), { timeoutMs: 15_000 })
    const tReady = await session.evaluate('performance.now()')
    const tSettled = await session.evaluate('window.__perf.settled()')
    return {
      首帧ms: firstPaintMs,
      内容出现ms: Math.round(tReady - t0),
      停稳ms: Math.round(tSettled - t0),
    }
  }

  await measure(session, '切页：工作流 → 实例（首次）', () => switchTab('runs', 'wl-hub-run'))
  await measure(session, '切页：实例 → 触发（首次）', () => switchTab('triggers', 'wl-hub-trg'))
  await measure(session, '切页：触发 → 记忆（首次）', () => switchTab('memories', 'wl-hub-mem'))
  await measure(session, '切页：记忆 → 触发（二次）', () => switchTab('triggers', 'wl-hub-trg'))
  await measure(session, '切页：触发 → 实例（二次）', () => switchTab('runs', 'wl-hub-run'))
  await measure(session, '切页：实例 → 工作流（二次）', () => switchTab('workflows', 'wl-hub-wf'))

  // 快速连切四页
  await measure(session, '快速连切四页（工作流→触发→记忆→实例→触发）', async () => {
    const t0 = await session.evaluate('performance.now()')
    const paints = []
    for (const tab of ['triggers', 'memories', 'runs', 'triggers']) {
      const { firstPaintMs } = await clickReal(session, `[data-testid="wl-hub-${tab}"]`)
      paints.push(`${tab}:${firstPaintMs}ms`)
      await sleep(50)
    }
    await waitFor(session, visibleRowExpr('wl-hub-trg'), { timeoutMs: 15_000 })
    const tSettled = await session.evaluate('window.__perf.settled()')
    return { 各次首帧: paints, 停稳ms: Math.round(tSettled - t0) }
  })

  // 触发页内单切卡片（已在触发页）
  const clickItemNth = async (testId, n) => {
    const box = await session.evaluate(`(() => {
      const visible = [...document.querySelectorAll('[data-testid=${JSON.stringify(testId)}]')].filter((el) => el.closest('[data-active="false"]') === null);
      const el = visible[${n}];
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, val: el.dataset.value };
    })()`)
    if (box === null) throw new Error(`找不到第 ${n} 个 ${testId}`)
    const t0 = await session.evaluate('performance.now()')
    const firstPaintPromise = session.evaluate(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame((t) => r(t))))',
    )
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: box.x,
      y: box.y,
      button: 'none',
    })
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: box.x,
      y: box.y,
      button: 'left',
      clickCount: 1,
    })
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: box.x,
      y: box.y,
      button: 'left',
      clickCount: 1,
    })
    const tPaint = await firstPaintPromise
    return { t0, firstPaintMs: Math.round(tPaint - t0), val: box.val }
  }

  await measure(session, '触发页内：单切 3 张卡片', async () => {
    const paints = []
    for (const idx of [1, 2, 3]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-trg', idx)
      paints.push(firstPaintMs)
      await sleep(250)
    }
    const tSettled = await session.evaluate('window.__perf.settled()')
    return { 首帧ms: paints, 停稳: Math.round(tSettled) > 0 }
  })

  await measure(session, '触发页内：快速连点 6 张卡片', async () => {
    const t0 = await session.evaluate('performance.now()')
    const paints = []
    for (const idx of [4, 5, 6, 7, 8, 9]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-trg', idx)
      paints.push(firstPaintMs)
      await sleep(40)
    }
    const tSettled = await session.evaluate('window.__perf.settled()')
    return { 首帧ms: paints, 停稳ms: Math.round(tSettled - t0) }
  })

  // 验证左栏「按下即跟手」：mousePressed 当帧底块已目标到位、次帧文字高亮到位，且连切冷卡不回弹。
  const pressCheck = await (async () => {
    const target = await session.evaluate(`(() => {
      const visible = [...document.querySelectorAll('[data-testid="wl-hub-trg"]')].filter((el) => el.closest('[data-active="false"]') === null);
      const btn = visible[12];
      if (!(btn instanceof HTMLElement)) return null;
      const row = btn.closest('[data-selected]');
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, val: btn.dataset.value, rowTop: row instanceof HTMLElement ? row.offsetTop : -1 };
    })()`)
    if (target === null) throw new Error('找不到第 12 张触发卡片')
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: target.x,
      y: target.y,
      button: 'none',
    })
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: target.x,
      y: target.y,
      button: 'left',
      clickCount: 1,
    })
    const onPress = await session.evaluate(`(() => {
      const thumb = document.querySelector('[data-testid="wl-list-thumb"]');
      const m = thumb instanceof HTMLElement ? new DOMMatrixReadOnly(thumb.style.transform || 'none') : null;
      return { thumbY: m ? Math.round(m.f) : null };
    })()`)
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: target.x,
      y: target.y,
      button: 'left',
      clickCount: 1,
    })
    await sleep(50)
    const afterFrame = await session.evaluate(`(() => {
      const active = [...document.querySelectorAll('[data-testid="wl-hub-trg"][aria-current="true"]')]
        .find((el) => el.closest('[data-active="false"]') === null);
      return { currentVal: active?.dataset.value ?? null };
    })()`)
    await sleep(260)
    const settled = await session.evaluate(`(() => {
      const rhythm = document.querySelector('[data-testid="wl-hub-trg-rhythm"]');
      const morph = document.querySelector('[data-testid="wl-hub-trg-morph-outline"]');
      return { hasRhythm: rhythm !== null, hasMorph: morph !== null };
    })()`)
    return {
      expectedY: target.rowTop,
      expectedVal: target.val,
      ...onPress,
      ...afterFrame,
      ...settled,
    }
  })()
  if (
    pressCheck.thumbY === null ||
    Math.abs(pressCheck.thumbY - pressCheck.expectedY) > 1 ||
    pressCheck.currentVal !== pressCheck.expectedVal ||
    !pressCheck.hasRhythm ||
    !pressCheck.hasMorph
  ) {
    throw new Error(`触发页左栏按下跟手自检失败：${JSON.stringify(pressCheck)}`)
  }

  // 切到触发页「时间线」页签测页内切项（验证复用右栏不重建 DOM）
  await clickReal(session, '[data-testid="wl-hub-trg-tab-timeline"]')
  await sleep(250)
  await measure(session, '触发页（时间线）：单切 3 张卡片', async () => {
    const paints = []
    for (const idx of [1, 2, 3]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-trg', idx)
      paints.push(firstPaintMs)
      await sleep(250)
    }
    return { 首帧ms: paints }
  })
  await clickReal(session, '[data-testid="wl-hub-trg-tab-overview"]')
  await sleep(200)

  // 切到实例页测页内切项
  await switchTab('runs', 'wl-hub-run')
  await measure(session, '实例页内：单切 3 个实例', async () => {
    const paints = []
    for (const idx of [1, 2, 3]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-run', idx)
      paints.push(firstPaintMs)
      await sleep(250)
    }
    return { 首帧ms: paints }
  })

  // 切到工作流页测页内切项
  await switchTab('workflows', 'wl-hub-wf')
  await measure(session, '工作流页内：单切 3 个工作流', async () => {
    const paints = []
    for (const idx of [1, 2, 3]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-wf', idx)
      paints.push(firstPaintMs)
      await sleep(250)
    }
    return { 首帧ms: paints }
  })

  // 切到记忆页测页内切项
  await switchTab('memories', 'wl-hub-mem')
  await measure(session, '记忆页内：单切 3 条记忆', async () => {
    const paints = []
    for (const idx of [1, 2, 3]) {
      const { firstPaintMs } = await clickItemNth('wl-hub-mem', idx)
      paints.push(firstPaintMs)
      await sleep(250)
    }
    return { 首帧ms: paints }
  })

  // 功能自检：过渡期间旧页退场 + 新页进场并存；结束后整页只暴露一个激活列表的 wl-list-thumb 且严丝合缝，无残留动画；三个隐藏主槽均不可见；切到存储 / 设置再切回正常；关闭弹窗彻底卸载。
  await clickReal(session, '[data-testid="wl-hub-runs"]')
  await sleep(60)
  const midTransition = await session.evaluate(`(() => {
    const entering = [...document.querySelectorAll('[data-hub-page][data-phase="entering"]')].map((el) => el.dataset.hubPage + ':' + el.dataset.dir);
    const leaving = [...document.querySelectorAll('[data-hub-page][data-phase="leaving"]')].map((el) => el.dataset.hubPage + ':' + el.dataset.dir);
    return { entering, leaving };
  })()`)
  if (
    midTransition.entering[0] !== 'runs:backward' ||
    midTransition.leaving[0] !== 'memories:backward'
  ) {
    throw new Error(`工作流中心换页两层过渡异常：${JSON.stringify(midTransition)}`)
  }
  await sleep(400)
  const sanity = await session.evaluate(`(() => {
    const thumbs = document.querySelectorAll('[data-testid="wl-list-thumb"]');
    const thumb = thumbs[0]?.getBoundingClientRect();
    const activeRun = [...document.querySelectorAll('[data-testid="wl-hub-run"][aria-current="true"]')]
      .find((el) => el.closest('[data-active="false"]') === null)
      ?.getBoundingClientRect();
    const hiddenSlots = [...document.querySelectorAll('[data-hub-page][data-phase="hidden"]')];
    const hiddenOk = hiddenSlots.every((el) => getComputedStyle(el).visibility === 'hidden');
    const slotAnims = [...document.querySelectorAll('[data-hub-page]')]
      .flatMap((el) => el.getAnimations())
      .filter((a) => a.playState === 'running').length;
    return {
      thumbCount: thumbs.length,
      thumbOffset: thumb && activeRun
        ? [thumb.top - activeRun.top, thumb.left - activeRun.left, thumb.width - activeRun.width, thumb.height - activeRun.height].map(Math.round)
        : null,
      hiddenCount: hiddenSlots.length,
      hiddenOk,
      slotAnims,
    };
  })()`)
  if (
    sanity.thumbCount !== 1 ||
    !sanity.hiddenOk ||
    sanity.hiddenCount !== 3 ||
    sanity.slotAnims !== 0 ||
    sanity.thumbOffset === null ||
    sanity.thumbOffset.some((v) => Math.abs(v) > 1)
  ) {
    throw new Error(`工作流中心功能自检失败：${JSON.stringify(sanity)}`)
  }
  await clickReal(session, '[data-testid="wl-hub-storage"]')
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-stats"]') !== null`, {
    timeoutMs: 10_000,
  })
  await clickReal(session, '[data-testid="wl-hub-settings"]')
  await waitFor(session, `document.querySelector('[data-testid="wl-hub-config"]') !== null`, {
    timeoutMs: 10_000,
  })
  await switchTab('triggers', 'wl-hub-trg')
  await session.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' })
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' })
  await waitFor(session, `document.querySelector('[data-testid="wl-hub"]') === null`, {
    timeoutMs: 10_000,
  })
  console.log(`\n✓ 功能自检通过：${JSON.stringify(sanity)}`)

  if (OUT !== '') await writeFile(OUT, JSON.stringify(results, null, 2))
} finally {
  if (session !== undefined) session.close()
  await env.stop()
  await chrome.stop()
  await rm(SCRATCH, { recursive: true, force: true }).catch(() => {})
}
