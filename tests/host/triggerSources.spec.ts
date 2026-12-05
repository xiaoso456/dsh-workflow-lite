/**
 * 常驻触发源（host）：过滤、定时轮询判定/调度、监听退避、HTTP 钩子、本机进程树清理、试运行、`testCard` 与实跑 `TriggerRuntime`。
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createNetServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DATABASE_FILE, PluginDatabase } from '../../src/host/store/database.ts'
import { type CardTestInput, testCard } from '../../src/host/triggers/cardTest.ts'
import type { TriggerDefinition } from '../../src/host/triggers/graphs.ts'
import { type HookRoute, HookServer, hookUrl } from '../../src/host/triggers/hooks.ts'
import { Intake, type IntakeBatch, type IntakeClock } from '../../src/host/triggers/intake.ts'
import {
  backoff,
  exitText,
  HEALTHY_MS,
  Listener,
  type ListenerHandlers,
} from '../../src/host/triggers/listener.ts'
import { OutputLog } from '../../src/host/triggers/outputLog.ts'
import {
  FRESH_PROBE,
  firstCheck,
  judge,
  nextCheck,
  type PollCheck,
  Poller,
  ruleKey,
} from '../../src/host/triggers/poller.ts'
import {
  type ExitInfo,
  type RunResult,
  runCommand,
  startProcess,
} from '../../src/host/triggers/processes.ts'
import type { LiveFile } from '../../src/host/triggers/runRecords.ts'
import { type LiveSpec, lastLineText, TriggerRuntime } from '../../src/host/triggers/runtime.ts'
import { windowsPowerShell } from '../../src/host/triggers/shells.ts'
import { PING_BODY, pingHook, tryCheck, tryListen } from '../../src/host/triggers/trial.ts'
import { filterOf, keywordMiss } from '../../src/shared/trigger.ts'
import type { TriggerData } from '../../src/shared/types.ts'

const NO_FILTER = { merge: 0, dedupe: 0, include: [], exclude: [] }

function manualClock(): IntakeClock & { advance(ms: number): void } {
  let now = 0
  let timers: { at: number; run: () => void; id: number }[] = []
  let seq = 0
  return {
    now: () => now,
    setTimeout: (run, ms) => {
      seq += 1
      timers.push({ at: now + ms, run, id: seq })
      return seq
    },
    clearTimeout: (handle) => {
      timers = timers.filter((timer) => timer.id !== handle)
    },
    advance(ms) {
      now += ms
      const due = timers.filter((timer) => timer.at <= now)
      timers = timers.filter((timer) => timer.at > now)
      for (const timer of due) timer.run()
    },
  }
}

async function freePort(): Promise<number> {
  const server = createNetServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  if (address === null || typeof address === 'string') throw new Error('拿不到端口')
  return address.port
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const ownLines = (lines: readonly { stream: string; text: string }[]): string[] =>
  lines
    .filter((line) => !line.text.startsWith('(node:') && !line.text.startsWith('(Use '))
    .map((line) => `${line.stream} ${line.text}`)

describe('过滤（Intake / filterOf）', () => {
  it('关键字包含/排除、去重窗口、合并窗口与 dispose 丢弃未发出缓存', () => {
    const filter = { ...NO_FILTER, include: ['error', '失败'], exclude: ['health'] }
    expect(keywordMiss(filter, 'ERROR: disk full')).toBeNull()
    expect(keywordMiss(filter, 'error in /health')).toContain('health')
    expect(keywordMiss(filter, 'all good')).toContain('error')

    const dedupeClock = manualClock()
    const deduped: IntakeBatch[] = []
    const dIntake = new Intake(
      { ...NO_FILTER, dedupe: 10 },
      '\n',
      (b) => deduped.push(b),
      dedupeClock,
    )
    dIntake.push('磁盘 91%')
    dIntake.push('  磁盘 91%  ')
    dedupeClock.advance(10 * 60_000)
    dIntake.push('磁盘 91%')
    expect(deduped.map((b) => b.info)).toEqual(['磁盘 91%', '磁盘 91%'])

    const mergeClock = manualClock()
    const merged: IntakeBatch[] = []
    const mIntake = new Intake({ ...NO_FILTER, merge: 5 }, '\n', (b) => merged.push(b), mergeClock)
    mIntake.push('a')
    mergeClock.advance(3000)
    mIntake.push('b')
    mergeClock.advance(1999)
    expect(merged).toEqual([])
    mergeClock.advance(1)
    expect(merged).toEqual([{ info: 'a\nb', count: 2 }])
    mIntake.push('c')
    mIntake.dispose()
    mergeClock.advance(5000)
    expect(merged).toHaveLength(1)

    expect(filterOf({ source: { kind: 'listen', command: 'x' } }).merge).toBe(5)
    expect(
      filterOf({
        source: {
          kind: 'schedule',
          schedule: { kind: 'every', seconds: 60 },
          check: { command: 'x', when: 'every' },
        },
      }).merge,
    ).toBe(0)
  })
})

describe('定时检查（judge / Poller / schedule）', () => {
  const result = (code: number | null, output = ''): RunResult => ({ code, output, errors: '' })

  it('success / every / change 与 FRESH_PROBE 判定正确', () => {
    expect(judge('success', {}, result(0))).toEqual({ met: true, probe: { ok: true } })
    expect(judge('success', { ok: true }, result(0)).met).toBe(false)
    expect(judge('success', FRESH_PROBE, result(0)).met).toBe(false)
    expect(judge('every', { ok: true }, result(0)).met).toBe(true)
    expect(judge('every', { ok: true }, result(3))).toMatchObject({
      met: false,
      probe: { ok: false },
    })

    const first = judge('change', {}, result(0, 'abc\n'))
    expect(first.met).toBe(false)
    expect(judge('change', first.probe, result(0, '  abc ')).met).toBe(false)
    const failed = judge('change', first.probe, result(2, 'boom'))
    expect(failed).toMatchObject({ met: false, probe: first.probe })
    expect(judge('change', failed.probe, result(0, 'abd')).met).toBe(true)
  })

  it('Poller 间隔节奏、失败保留旧探针与 firstCheck/nextCheck 调度', async () => {
    vi.useFakeTimers()
    try {
      const outcomes: RunResult[] = [
        { code: 0, output: 'one', errors: '' },
        { code: 0, output: 'one', errors: '' },
        { code: null, output: '', errors: '', failure: '找不到命令' },
        { code: 0, output: 'two', errors: '' },
      ]
      const fired: string[] = []
      const failed: string[] = []
      const checks: PollCheck[] = []
      const poller = new Poller(
        {
          command: 'x',
          cwd: '.',
          schedule: { kind: 'every', seconds: 60 },
          when: 'change',
          probe: {},
          catchUp: true,
        },
        { fire: (o) => fired.push(o), fail: (r) => failed.push(r), checked: (c) => checks.push(c) },
        async () => outcomes.shift() as RunResult,
      )
      poller.start()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(180_000)
      poller.stop()
      await vi.advanceTimersByTimeAsync(600_000)
      expect(checks.map((c) => c.met)).toEqual([false, false, false, true])
      expect(fired).toEqual(['two'])
      expect(failed).toEqual(['找不到命令'])
      expect(checks[2]?.probe.digest).toBe(checks[1]?.probe.digest)
    } finally {
      vi.useRealTimers()
    }

    const daily = { kind: 'daily', time: '09:00' } as const
    const every = { kind: 'every', seconds: 600 } as const
    const now = new Date(2026, 10, 16, 10, 0).getTime()
    const nine = (day: number): number => new Date(2026, 10, day, 9, 0).getTime()
    expect(firstCheck(every, {}, now, true)).toBe(now)
    expect(firstCheck(daily, { next: { at: nine(16), rule: ruleKey(daily) } }, now, true)).toBe(now)
    expect(firstCheck(daily, { next: { at: nine(16), rule: ruleKey(daily) } }, now, false)).toBe(
      nine(17),
    )
    expect(firstCheck(daily, { next: { at: nine(16), rule: ruleKey(every) } }, now, true)).toBe(
      nine(17),
    )
    expect(nextCheck(daily, now)).toBe(nine(17))
  })
})

describe('监听程序（Listener）', () => {
  it('lastLineText/backoff/exitText 及退避重启、健康清零与停止不重拉', async () => {
    expect(lastLineText(' \u001b[31mERROR\u001b[0m pay timeout  ')).toBe('ERROR pay timeout')
    expect(lastLineText('😀'.repeat(201))).toBe(`${'😀'.repeat(200)}…`)
    expect([1, 2, 6, 20].map(backoff)).toEqual([2000, 4000, 60_000, 60_000])
    expect(exitText({ code: 1, signal: null, errors: 'a\nb\nc\nd' }, 2400)).toContain('2 秒')

    vi.useFakeTimers()
    try {
      const exits: ((info: ExitInfo) => void)[] = []
      const lines: string[] = []
      const events: string[] = []
      let emit: (line: string) => void = () => {}
      const listener = new Listener(
        { command: 'x', cwd: '.' },
        {
          event: (info) => lines.push(info),
          output: () => {},
          running: ({ restarts }) => events.push(`run ${String(restarts)}`),
          healthy: () => events.push('healthy'),
          exited: ({ counted, retryAt, restarts }) =>
            events.push(
              `exit ${String(counted)} +${String(retryAt - Date.now())} #${String(restarts)}`,
            ),
        },
        (_spec, h) => {
          exits.push(h.onExit)
          emit = h.onLine
          return { pid: 1, stop: async () => {} }
        },
      )
      listener.start()
      emit('[watch] log')
      emit('  ::trigger::   第一行  ')
      emit('::trigger::')
      await vi.advanceTimersByTimeAsync(1000)
      exits[0]?.({ code: 1, signal: null, errors: '' })
      await vi.advanceTimersByTimeAsync(2000)
      exits[1]?.({ code: 1, signal: null, errors: '' })
      await vi.advanceTimersByTimeAsync(4000)
      await vi.advanceTimersByTimeAsync(HEALTHY_MS)
      exits[2]?.({ code: 0, signal: null, errors: '' })
      await vi.advanceTimersByTimeAsync(2000)
      await listener.stop()
      expect(lines).toEqual(['第一行', ''])
      expect(events).toEqual([
        'run 0',
        'exit true +2000 #1',
        'run 1',
        'exit true +4000 #2',
        'run 2',
        'healthy',
        'exit false +2000 #1',
        'run 1',
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('HTTP 钩子服务器（HookServer）', () => {
  let hooks: HookServer
  let blocker: Server | undefined

  beforeEach(() => {
    hooks = new HookServer()
  })
  afterEach(async () => {
    await hooks.close()
    if (blocker !== undefined) await new Promise((resolve) => blocker?.close(resolve))
    blocker = undefined
  })

  it('鉴权 202/401/404/405、开放端点、中文路径编码与 0.0.0.0', async () => {
    const port = await freePort()
    const bodies: string[] = []
    await hooks.sync(
      { host: '0.0.0.0', port },
      new Map<string, HookRoute>([
        ['巡检-日报', { token: 'secret', accept: (b) => bodies.push(b) }],
        ['open', { token: null, accept: (b) => bodies.push(b) }],
      ]),
    )
    const cnUrl = hookUrl('127.0.0.1', port, '巡检-日报')
    expect(
      (
        await fetch(cnUrl, {
          method: 'POST',
          body: 'hi',
          headers: { authorization: 'Bearer secret' },
        })
      ).status,
    ).toBe(202)
    expect((await fetch(`${cnUrl}?token=secret`, { method: 'POST', body: 'q' })).status).toBe(202)
    expect(
      (await fetch(cnUrl, { method: 'POST', body: 'x', headers: { authorization: 'Bearer bad' } }))
        .status,
    ).toBe(401)
    expect((await fetch(cnUrl)).status).toBe(405)
    expect(
      (await fetch(hookUrl('127.0.0.1', port, 'nope'), { method: 'POST', body: 'x' })).status,
    ).toBe(404)
    expect(await pingHook(hookUrl('127.0.0.1', port, 'open'), null)).toMatchObject({ status: 202 })
    expect(bodies).toEqual(['hi', 'q', PING_BODY])

    await hooks.sync({ host: '127.0.0.1', port }, new Map())
    expect(hooks.current()).toEqual({ kind: 'closed' })
  })

  it('无效本机地址或端口被占用时报 error 不抛异常', async () => {
    const port = await freePort()
    const routes = new Map([['abc', { token: 't', accept: () => {} }]])
    await hooks.sync({ host: '203.0.113.7', port }, routes)
    expect(hooks.current()).toMatchObject({ kind: 'error', host: '203.0.113.7' })

    blocker = createNetServer()
    await new Promise<void>((resolve) => blocker?.listen(port, '127.0.0.1', resolve))
    await hooks.sync({ host: '127.0.0.1', port }, routes)
    expect(hooks.current().kind).toBe('error')
  })
})

describe('进程、试运行与常驻输出日志', () => {
  const cwd = process.cwd()

  it('runCommand 环境变量/退出码/缺失/超时，startProcess 常驻行输出与无冗余 exit', async () => {
    const limits = { timeoutMs: 10_000, maxBytes: 1024 }
    expect(
      await runCommand(
        {
          command: `node -e "console.log(process.env.WORKFLOW_DIR)"`,
          cwd,
          env: { WORKFLOW_DIR: 'D:/wf' },
        },
        limits,
      ),
    ).toMatchObject({ code: 0, output: 'D:/wf\n' })
    expect(await runCommand({ command: 'no-such-command-wl-test', cwd }, limits)).toMatchObject({
      failure: expect.stringContaining('找不到命令'),
    })
    expect(
      await runCommand(
        { command: 'node -e "setTimeout(() => {}, 30000)"', cwd },
        { timeoutMs: 500, maxBytes: 1024 },
      ),
    ).toMatchObject({ failure: expect.stringContaining('没结束') })

    const lines: string[] = []
    const exits: ExitInfo[] = []
    const live = startProcess(
      { command: 'node -e "console.log(\'一\');setInterval(() => {}, 1000)"', cwd },
      { onLine: (l) => lines.push(l), onExit: (i) => exits.push(i) },
    )
    for (let i = 0; i < 100 && lines.length < 1; i += 1) await new Promise((r) => setTimeout(r, 50))
    expect(lines).toEqual(['一'])
    await live.stop()
    expect(exits).toEqual([])
  }, 30_000)

  it('刚启动即 stop：连带清掉 PowerShell 子进程树不残留', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-tree-'))
    try {
      await writeFile(
        join(dir, 'hold.mjs'),
        "import { writeFileSync } from 'node:fs'\nwriteFileSync('pid.txt', String(process.pid))\nsetInterval(() => {}, 1000)\n",
      )
      const shell = process.platform === 'win32' ? windowsPowerShell(process.env) : undefined
      for (let round = 0; round < 3; round += 1) {
        await rm(join(dir, 'pid.txt'), { force: true })
        const live = startProcess(
          { command: 'node hold.mjs', cwd: dir, ...(shell === undefined ? {} : { shell }) },
          { onLine: () => {}, onExit: () => {} },
        )
        await live.stop()
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const pid = await readFile(join(dir, 'pid.txt'), 'utf8').then(Number, () => undefined)
        expect(
          pid === undefined || !alive(pid),
          `第 ${String(round + 1)} 次留下了 ${String(pid)}`,
        ).toBe(true)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('tryCheck / tryListen / pingHook 对话框试运行', async () => {
    const checkOk = await tryCheck({
      command: `node -e "console.log('up');console.log('::trigger:: x');console.error('warn');process.exit(2)"`,
      cwd,
    })
    expect(checkOk).toMatchObject({ code: 2, events: 1 })
    expect(ownLines(checkOk.lines)).toEqual(['out up', 'out ::trigger:: x', 'err warn'])

    const listenOk = await tryListen(
      {
        command:
          "node -e \"console.log('ready');console.log('::trigger:: b');setInterval(() => {}, 1000)\"",
        cwd,
      },
      1500,
    )
    expect(listenOk).toMatchObject({ code: null, stopped: true, events: 1 })
  }, 30_000)

  it('TriggerRuntime 记下监听 stderr 输出时间戳与 stopped 结局，以及轮询检查输出流与退出码', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'workflow-lite-runtime-'))
    const database = new PluginDatabase(() => join(dir, DATABASE_FILE))
    try {
      const outputs = new OutputLog(database)
      const liveFiles: LiveFile[] = []
      const runtime = new TriggerRuntime({
        live: { writeLive: (file: LiveFile) => liveFiles.push(file) },
        outputs,
        keep: () => 300,
        listen: () => ({ host: '127.0.0.1', port: 0 }),
        events: { deliver: () => {}, failed: () => {}, healthy: () => {}, probed: () => {} },
        hooks: new HookServer(),
      })
      const spec = (node: string, source: LiveSpec['source'], command: string): LiveSpec => ({
        workflow: 'wf',
        node,
        source,
        filter: NO_FILTER,
        cwd,
        command,
      })
      const until = async (done: () => boolean, ms = 15_000): Promise<void> => {
        for (let waited = 0; !done() && waited < ms; waited += 100) {
          await new Promise((r) => setTimeout(r, 100))
        }
      }

      const listenCmd = `node -e "console.error('oops');setInterval(() => {}, 1000)"`
      await runtime.sync([spec('l', { kind: 'listen', command: listenCmd }, listenCmd)])
      await until(() => liveFiles.some((f) => f.sources.wf?.l?.output !== undefined))
      await runtime.stopAll()
      expect(outputs.list('wf', 'l', 'all', 5).entries[0]).toMatchObject({
        kind: 'run',
        verdict: 'stopped',
      })

      const pollCmd = `node -e "console.log('up');console.error('warn');process.exit(3)"`
      await runtime.sync([
        spec(
          'p',
          {
            kind: 'schedule',
            schedule: { kind: 'every', seconds: 60 },
            check: { command: pollCmd, when: 'success' },
          },
          pollCmd,
        ),
      ])
      await until(() => outputs.list('wf', 'p', 'all', 5).entries.length > 0)
      await runtime.stopAll()
      const [entry] = outputs.list('wf', 'p', 'all', 5).entries
      expect(entry).toMatchObject({ kind: 'check', verdict: 'unmet', code: 3, preview: 'up' })
      expect(
        (outputs.lines('wf', 'p', [entry?.id ?? 0])[0]?.lines ?? []).map((l) => [l.stream, l.text]),
      ).toContainEqual(['err', 'warn'])
    } finally {
      database.close()
      await rm(dir, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('模型试一张卡片（testCard）', () => {
  let cwd: string
  const now = new Date(2026, 10, 17, 8, 0).getTime()
  const base = (data: TriggerData, extra: Partial<CardTestInput> = {}): CardTestInput => ({
    workflow: 'patrol',
    trigger: {
      node: 'tick',
      name: '巡检',
      data,
      runState: true,
      choice: {},
      workflowChoice: {},
    } as TriggerDefinition,
    now,
    infoFile: 'fires/f.txt',
    options: {},
    ...extra,
  })
  const check = (command: string, when: 'every' | 'success' | 'change' = 'every'): TriggerData => ({
    source: {
      kind: 'schedule',
      schedule: { kind: 'every', seconds: 60 },
      check: { command, when },
    },
    note: '处理新任务',
  })

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'workflow-lite-cardtest-'))
  })
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true })
  })

  it('定时、检查命令（退出码/上一次结果/::trigger:: 防抖日志）与 HTTP / 接续触发模拟', async () => {
    const sched = await testCard(
      base({ source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } } }),
    )
    expect(sched.verdict).toBe('fire')
    expect(sched.next).toHaveLength(5)

    const digest = createHash('sha256').update('{"id":7}').digest('hex')
    const at = (time: string) => ({
      command: `node -e "console.log('checked at ${time}');console.log('::trigger:: {\\"id\\":7}')"`,
      cwd,
    })
    expect((await testCard(base(check('x', 'change'), { spec: at('10:00') }))).info).toBe(
      '{"id":7}',
    )
    expect(
      (await testCard(base(check('x', 'change'), { spec: at('10:05'), probe: { digest } })))
        .verdict,
    ).toBe('skip')
    expect(
      (await testCard(base(check('x'), { spec: { command: 'no-such-command-wl-test', cwd } })))
        .verdict,
    ).toBe('error')

    expect(
      (
        await testCard(
          base(
            { source: { kind: 'http' }, filter: { exclude: ['"draft":true'] } },
            { options: { body: '{"draft":true}' } },
          ),
        )
      ).verdict,
    ).toBe('skip')

    const after = await testCard(
      base(
        { source: { kind: 'after', workflow: '构建', when: 'failed' } },
        {
          after: {
            problem: null,
            runs: [
              { id: 'r1', status: 'failed', at: now - 2000 },
              { id: 'r2', status: 'done', at: now - 1000 },
            ],
          },
        },
      ),
    )
    expect(after.verdict).toBe('fire')
    expect(after.runs?.map((r) => [r.id, r.fires])).toEqual([
      ['r2', false],
      ['r1', true],
    ])
  }, 30_000)

  it('监听模拟：poke（含 {workflow} 与环境变量）产生过滤明细，纯日志或不退出均正确判定', async () => {
    const listener = `node -e "console.log('ready');setInterval(()=>{try{const fs=require('fs');const t=fs.readFileSync('poke.txt','utf8');fs.unlinkSync('poke.txt');console.log('::trigger:: '+t.trim());console.log('::trigger:: INFO done')}catch{}},100)"`
    const fired = await testCard(
      base(
        { source: { kind: 'listen', command: listener }, filter: { include: ['ERROR'], merge: 0 } },
        {
          spec: { command: listener, cwd, env: { WORKFLOW_DIR: cwd, TRIGGER_DATA_DIR: cwd } },
          options: {
            seconds: 3,
            poke: `node -e "require('fs').writeFileSync('{workflow}/poke.txt', process.env.TRIGGER_DATA_DIR === require('path').normalize('{workflow}') ? 'ERROR in pay' : 'bad')"`,
          },
        },
      ),
    )
    expect(fired.verdict).toBe('fire')
    expect(fired.fires).toBe(1)
    expect(fired.events?.map((e) => e.text)).toEqual(['ERROR in pay', 'INFO done'])
    expect(fired.events?.[1]?.result).not.toBe('pass')

    const quick = `node -e "console.log('::trigger:: a');process.exit(3)"`
    expect(
      (
        await testCard(
          base({ source: { kind: 'listen', command: quick } }, { spec: { command: quick, cwd } }),
        )
      ).verdict,
    ).toBe('error')

    const chatty = `node -e "console.log('[watch] only log');setInterval(()=>{},1000)"`
    expect(
      (
        await testCard(
          base(
            { source: { kind: 'listen', command: chatty } },
            { spec: { command: chatty, cwd }, options: { seconds: 2 } },
          ),
        )
      ).verdict,
    ).toBe('skip')
  }, 30_000)
})
