/**
 * 触发节点（`src/shared/trigger.ts`、`triggerHttp.ts`、`triggerMark.ts`）：
 * 读入、规范键序、结构化校验、HTTP 地址/令牌/监听网卡、事件行提取与断行检测。
 */

import { describe, expect, it } from 'vitest'
import { advertisedHost, listenInterfaces } from '../../src/host/triggers/netAddress.ts'
import { readDocument, writeDocument } from '../../src/shared/model.ts'
import {
  canonicalTrigger,
  commandOf,
  endpointMissing,
  launchMissing,
  launchOf,
  readTriggerData,
  sourceIssue,
  usesWorkspace,
} from '../../src/shared/trigger.ts'
import {
  hookFromName,
  hookIssue,
  isListenHost,
  isLoopbackHost,
  tokenIssue,
} from '../../src/shared/triggerHttp.ts'
import {
  brokenEvents,
  checkInfo,
  eventOf,
  eventsOf,
  markParts,
  TRIGGER_MARK,
} from '../../src/shared/triggerMark.ts'
import type { WorkflowDocument } from '../../src/shared/types.ts'
import { validateDocument } from '../../src/shared/validate.ts'

describe('触发节点的读入与规范写法', () => {
  it('缺省省略、七天全选省略、上限 0 不限制与非法字段回落', () => {
    expect(readTriggerData(undefined)).toEqual({
      source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } },
    })

    const data = readTriggerData({
      label: '  ',
      note: '分支用 main',
      source: {
        kind: 'schedule',
        schedule: { kind: 'daily', time: '18:30', weekdays: [5, 1, 1, 9] },
      },
      launch: { session: 'new', overlap: 'skip', catchUp: false, maxPerHour: 60, maxFailures: 5 },
    })
    expect(data).toEqual({
      note: '分支用 main',
      source: { kind: 'schedule', schedule: { kind: 'daily', time: '18:30', weekdays: [1, 5] } },
      launch: { maxFailures: 5 },
    })
    expect(launchOf(data)).toEqual({
      session: 'new',
      overlap: 'skip',
      queueMax: 10,
      catchUp: false,
      maxPerHour: 60,
      maxFailures: 5,
    })

    expect(readTriggerData({ launch: { overlap: 'queue', queueMax: 10 } }).launch).toEqual({
      overlap: 'queue',
    })
    expect(readTriggerData({ launch: { overlap: 'queue', queueMax: 0 } }).launch).toEqual({
      overlap: 'queue',
      queueMax: 0,
    })
    expect(readTriggerData({ launch: { overlap: 'wait', queueMax: -2 } }).launch).toBeUndefined()

    const open = readTriggerData({ launch: { maxPerHour: 0, maxFailures: 0 } })
    expect(open.launch).toEqual({ maxPerHour: 0, maxFailures: 0 })
    expect(launchOf(open)).toMatchObject({ maxPerHour: 0, maxFailures: 0 })
    expect(readTriggerData({ launch: { maxPerHour: 50_000 } }).launch).toEqual({
      maxPerHour: 50_000,
    })
    expect(
      launchOf(readTriggerData({ launch: { maxPerHour: -1, maxFailures: 1.5 } })),
    ).toMatchObject({
      maxPerHour: 60,
      maxFailures: 3,
    })

    expect(
      readTriggerData({
        source: { schedule: { kind: 'daily', time: '08:00', weekdays: [1, 2, 3, 4, 5, 6, 7] } },
      }).source,
    ).toEqual({ kind: 'schedule', schedule: { kind: 'daily', time: '08:00' } })
  })

  it('各触发源形状读入、过滤规则、规范键序与存盘往返', () => {
    const every = { kind: 'every', seconds: 60 }
    expect(
      readTriggerData({
        source: {
          kind: 'schedule',
          schedule: every,
          check: { command: ' git ls-remote ', when: 'success' },
        },
      }).source,
    ).toEqual({
      kind: 'schedule',
      schedule: every,
      check: { command: ' git ls-remote ', when: 'success' },
    })
    expect(
      readTriggerData({ source: { kind: 'schedule', schedule: every, check: { when: 'often' } } })
        .source,
    ).toMatchObject({ check: { command: '', when: 'every' } })
    expect(
      readTriggerData({ source: { kind: 'schedule', schedule: every, check: 'x' } }).source,
    ).not.toHaveProperty('check')
    expect(readTriggerData({ source: { kind: 'poll', command: 'x' } }).source.kind).toBe('schedule')
    expect(readTriggerData({ source: { kind: 'listen', command: 1 } }).source).toEqual({
      kind: 'listen',
      command: '',
    })
    expect(readTriggerData({ source: { kind: 'http', command: 'x' } }).source).toEqual({
      kind: 'http',
    })
    expect(
      readTriggerData({ source: { kind: 'after', workflow: ' 构建 ', when: 'done' } }).source,
    ).toEqual({
      kind: 'after',
      workflow: '构建',
    })
    expect(readTriggerData({ source: { kind: 'after', when: 'any' } }).source).toEqual({
      kind: 'after',
      workflow: '',
      when: 'any',
    })

    const listened = readTriggerData({
      source: { kind: 'listen', command: 'node tail.mjs' },
      condition: '只管支付模块',
      filter: { merge: 5, dedupe: 0, include: [' ERROR ', 'ERROR', ''], exclude: 'x' },
    })
    expect(listened.filter).toEqual({ include: ['ERROR'] })
    expect(
      readTriggerData({
        source: { kind: 'schedule', schedule: { kind: 'every', seconds: 300 } },
        filter: { merge: 5 },
      }),
    ).not.toHaveProperty('filter')
    expect(
      readTriggerData({ source: { kind: 'after', workflow: 'b' }, filter: { merge: 5 } }),
    ).not.toHaveProperty('filter')
    expect(
      readTriggerData({ source: { kind: 'http' }, filter: { merge: 99_999, dedupe: -1 } }),
    ).not.toHaveProperty('filter')

    const canonical = canonicalTrigger({
      filter: { exclude: ['health'], merge: 0 },
      condition: '只管支付',
      source: {
        check: { when: 'change', command: 'node check.mjs' },
        schedule: { seconds: 600, kind: 'every' },
        kind: 'schedule',
      },
      label: '网页变了',
    })
    expect(Object.keys(canonical)).toEqual(['label', 'source', 'condition', 'filter'])
    expect(Object.keys(canonical.source)).toEqual(['kind', 'schedule', 'check'])

    const afterData = canonicalTrigger({ source: { when: 'failed', workflow: 'b', kind: 'after' } })
    expect(Object.keys(afterData.source)).toEqual(['kind', 'workflow', 'when'])

    const document: WorkflowDocument = {
      nodes: [{ id: 'patrol', type: 'wfTrigger', position: { x: 0, y: 0 }, data: canonical }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const text = writeDocument(document)
    const parsed = readDocument(text)
    expect(parsed.document?.nodes[0]).toEqual(document.nodes[0])
    expect(writeDocument(parsed.document as WorkflowDocument)).toBe(text)
  })
})

describe('结构化校验、前提条件与图集成', () => {
  it('sourceIssue / endpointMissing / commandOf', () => {
    expect(sourceIssue({ kind: 'listen', command: '' })).toEqual({ code: 'noCommand' })
    expect(
      sourceIssue({
        kind: 'schedule',
        schedule: { kind: 'every', seconds: 5 },
        check: { command: 'x', when: 'every' },
      }),
    ).toEqual({ code: 'schedule', issue: { code: 'every', min: 10, max: 7 * 24 * 3600 } })
    expect(
      sourceIssue({
        kind: 'schedule',
        schedule: { kind: 'every', seconds: 10 },
        check: { command: 'x', when: 'every' },
      }),
    ).toBeNull()
    expect(sourceIssue({ kind: 'schedule', schedule: { kind: 'every', seconds: 30 } })).toEqual({
      code: 'tooOften',
      min: 60,
    })
    expect(sourceIssue({ kind: 'after', workflow: '' })).toEqual({ code: 'noWorkflow' })
    expect(sourceIssue({ kind: 'schedule', schedule: { kind: 'daily', time: '25:00' } })).toEqual({
      code: 'schedule',
      issue: { code: 'time', time: '25:00' },
    })
    expect(sourceIssue({ kind: 'http' })).toBeNull()
    expect(sourceIssue({ kind: 'http', hook: 'ci', token: 'short' })).toEqual({
      code: 'token',
      issue: 'short',
    })
    expect(sourceIssue({ kind: 'http', hook: 'ci', token: 'x'.repeat(20) })).toBeNull()

    expect(endpointMissing({ kind: 'http' })).toBe(true)
    expect(endpointMissing({ kind: 'http', hook: 'ci' })).toBe(true)
    expect(endpointMissing({ kind: 'http', hook: 'ci', noToken: true })).toBe(false)
    expect(endpointMissing({ kind: 'listen', command: 'x' })).toBe(false)
    expect(commandOf({ kind: 'http' })).toBeUndefined()
    expect(commandOf({ kind: 'listen', command: 'node a.mjs' })).toBe('node a.mjs')
    expect(
      commandOf({
        kind: 'schedule',
        schedule: { kind: 'every', seconds: 60 },
        check: { command: 'node a.mjs', when: 'every' },
      }),
    ).toBe('node a.mjs')
  })

  it('launchMissing 与 usesWorkspace（{workspace} 在命令/目录里时固定会话也要求工作区）', () => {
    const listen = readTriggerData({ source: { kind: 'listen', command: 'x' } })
    expect(launchMissing(listen)).toBe('workspace')
    expect(launchMissing({ ...listen, workspace: 'D:/w' })).toBeNull()

    const fixedListen = readTriggerData({
      source: { kind: 'listen', command: 'x' },
      launch: { session: 'fixed' },
    })
    expect(launchMissing(fixedListen)).toBe('session')
    const fixedHttp = readTriggerData({
      source: { kind: 'http' },
      launch: { session: 'fixed', sessionId: 's1' },
    })
    expect(launchMissing(fixedHttp)).toBeNull()

    const fixedWs = readTriggerData({
      source: { kind: 'listen', command: 'node -e "1" "{workspace}/a.log"' },
      launch: { session: 'fixed', sessionId: 's1' },
    })
    expect(usesWorkspace(fixedWs)).toBe(true)
    expect(launchMissing(fixedWs)).toBe('workspace')
    expect(launchMissing({ ...fixedWs, workspace: 'D:/w' })).toBeNull()
    expect(usesWorkspace({ ...fixedHttp, cwd: '{workspace}' })).toBe(true)
  })

  it('图校验：错 cron / 等自己只是警告不挡编译，触发节点连线报错', () => {
    const withCron = (expression: string): WorkflowDocument => ({
      nodes: [
        {
          id: 'tick',
          type: 'wfTrigger',
          position: { x: 0, y: 0 },
          data: readTriggerData({ source: { schedule: { kind: 'cron', expression } } }),
        },
        { id: 'work', type: 'wfNode', position: { x: 200, y: 0 }, data: { prompt: '干活' } },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    })
    expect(
      validateDocument(withCron('0 9 * * *'), { workflowName: 'w', maxNodes: 100 }).canCompile,
    ).toBe(true)

    const badCron = validateDocument(withCron('0 25 * * *'), { workflowName: 'w', maxNodes: 100 })
    expect(badCron.warning.map((p) => [p.node, p.code])).toEqual([['tick', 'trigger_invalid']])
    expect(badCron.canLoad && badCron.canCompile).toBe(true)

    const selfAfter: WorkflowDocument = {
      nodes: [
        {
          id: 'tick',
          type: 'wfTrigger',
          position: { x: 0, y: 0 },
          data: { source: { kind: 'after', workflow: 'w' } },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    expect(
      validateDocument(selfAfter, { workflowName: 'w', maxNodes: 100 }).warning.map((p) => p.code),
    ).toContain('trigger_invalid')

    const linked: WorkflowDocument = {
      ...withCron('0 9 * * *'),
      edges: [{ id: 'e', source: 'tick', target: 'work', sourceHandle: null, targetHandle: null }],
    }
    const linkedProblems = validateDocument(linked, { workflowName: 'w', maxNodes: 100 })
    expect(
      [...linkedProblems.save, ...linkedProblems.compile, ...linkedProblems.warning].length,
    ).toBeGreaterThan(0)
  })
})

describe('HTTP 触发地址、令牌与网卡', () => {
  it('hookIssue / tokenIssue / hookFromName', () => {
    expect(hookIssue('巡检-日报_2')).toBeNull()
    expect(hookIssue('deploy')).toBeNull()
    expect(hookIssue('字'.repeat(64))).toBeNull()
    expect(hookIssue('')).toBe('empty')
    expect(hookIssue('a/b')).toBe('chars')
    expect(hookIssue('a b')).toBe('chars')
    expect(hookIssue('x'.repeat(65))).toBe('long')

    expect(tokenIssue('abcdefghijklmnop')).toBeNull()
    expect(tokenIssue('a.b-c_d~e1234567')).toBeNull()
    expect(tokenIssue('short')).toBe('short')
    expect(tokenIssue('abcdefghijklmnop&')).toBe('chars')
    expect(tokenIssue('中文令牌中文令牌中文令牌中文令牌')).toBe('chars')
    expect(tokenIssue('a'.repeat(257))).toBe('long')

    expect(hookFromName('巡检 日报', new Set())).toBe('巡检-日报')
    expect(hookFromName('  release / notes!! ', new Set())).toBe('release-notes')
    expect(hookFromName('patrol', new Set(['patrol', 'patrol-2']))).toBe('patrol-3')
    expect(hookFromName('!!!', new Set())).toBeUndefined()
    expect([...(hookFromName('长'.repeat(80), new Set()) ?? '')].length).toBe(60)
  })

  it('isListenHost / isLoopbackHost / listenInterfaces / advertisedHost', () => {
    for (const ok of ['127.0.0.1', '0.0.0.0', '192.168.1.20']) expect(isListenHost(ok)).toBe(true)
    for (const bad of ['192.168.1', '256.0.0.1', '01.2.3.4', 'localhost'])
      expect(isListenHost(bad)).toBe(false)
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('0.0.0.0')).toBe(false)

    const table = {
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      'Wi-Fi': [
        { address: 'fe80::1', family: 'IPv6', internal: false },
        { address: '192.168.1.20', family: 'IPv4', internal: false },
      ],
    } as unknown as Parameters<typeof listenInterfaces>[0]
    expect(listenInterfaces(table)).toEqual([{ name: 'Wi-Fi', address: '192.168.1.20' }])
    expect(advertisedHost('0.0.0.0', table)).toBe('192.168.1.20')
    expect(advertisedHost('0.0.0.0', {})).toBe('127.0.0.1')
    expect(advertisedHost('10.0.0.5', table)).toBe('10.0.0.5')
  })
})

describe('事件行（::trigger::）与断行检测', () => {
  it('eventOf / markParts / eventsOf / checkInfo', () => {
    expect(eventOf('::trigger:: {"id":7}')).toBe('{"id":7}')
    expect(eventOf('  ::trigger::new file  ')).toBe('new file')
    expect(eventOf('::trigger::')).toBe('')
    for (const nope of ['[watch] 20 条', 'log: ::trigger:: middle', '::TRIGGER:: case']) {
      expect(eventOf(nope)).toBeNull()
    }
    expect(markParts('  ::trigger:: a b')).toEqual({ mark: TRIGGER_MARK, rest: ' a b' })
    expect(markParts('a')).toBeNull()
    expect(eventsOf('ready\r\n::trigger:: a\nnoise\n::trigger:: b\n')).toEqual(['a', 'b'])
    expect(eventsOf('')).toEqual([])
    expect(checkInfo('checked at 10:00\n::trigger:: {"id":7}\n::trigger:: {"id":8}\n')).toBe(
      '{"id":7}\n{"id":8}',
    )
    expect(checkInfo('  abc123 refs/heads/main\n')).toBe('abc123 refs/heads/main')
  })

  it('brokenEvents 检测断行堆栈与未配平括号，不误判普通缩进日志', () => {
    expect(
      brokenEvents([
        '::trigger:: Error: timeout',
        '    at pay (a.js:1:1)',
        '    at main (a.js:9:1)',
      ]),
    ).toEqual({ count: 1, sample: 'at pay (a.js:1:1)', cut: [1, 2] })
    expect(
      brokenEvents(['::trigger:: {', '"id": 7', '}', '::trigger:: Caused by', 'Caused by: x']),
    ).toEqual({ count: 2, sample: '"id": 7', cut: [1, 2, 4] })
    expect(
      brokenEvents([
        '::trigger:: {"id":7}',
        '[watch] 已处理 7',
        '    缩进的日志',
        '::trigger:: 新文件 a.csv',
        '',
        '[watch] 下一轮',
      ]),
    ).toBeNull()
  })
})
