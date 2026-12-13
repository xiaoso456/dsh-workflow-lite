import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { addFromSource, addOrigin, duplicateEdit } from '../../src/client/app/addStep.ts'
import { en as enText, type LocaleKey, zh } from '../../src/client/i18n.ts'
import { linkAllowed } from '../../src/client/model/connect.ts'
import { type Edit, type EditorState, initialState, reduce } from '../../src/client/model/editor.ts'
import { cardSize, TRIGGER_H, TRIGGER_W, tidy, triggerSpot } from '../../src/client/model/layout.ts'
import { brokenLines } from '../../src/client/model/trialLines.ts'
import { checkProgress, triggerGlance } from '../../src/client/model/triggerGlance.ts'
import { problemOf } from '../../src/client/model/triggerProblem.ts'
import {
  presentTriggerSource,
  scheduleIssueText,
  sourceIssueText,
  triggerCardStatus,
} from '../../src/client/model/triggerText.ts'
import { workflowTriggerMarks } from '../../src/client/model/workflowTriggerMarks.ts'
import { ShowTrigger } from '../../src/client/ui/show/ShowTrigger.tsx'
import { parseKeywords } from '../../src/client/ui/trigger/FilterField.tsx'
import { switchSource } from '../../src/client/ui/trigger/source/kinds.ts'
import { TriggerCardFoot } from '../../src/client/ui/trigger/TriggerCardParts.tsx'
import { TriggerContext, type TriggerEnv } from '../../src/client/ui/trigger/triggerEnv.ts'
import { analyzeGraph } from '../../src/shared/graph.ts'
import { isTrigger } from '../../src/shared/model.ts'
import { scheduleIssue } from '../../src/shared/schedule.ts'
import { DEFAULT_TRIGGER, SOURCE_SEED, sourceIssue, triggerName } from '../../src/shared/trigger.ts'
import type {
  StepNode,
  TriggerData,
  TriggerNode,
  TriggerSchedule,
  WorkflowDocument,
} from '../../src/shared/types.ts'
import type {
  TriggerAllResponse,
  TriggerEntry,
  TriggerView,
} from '../../src/shared/wire/trigger.ts'
import { need } from '../support/need.ts'

const t = (key: LocaleKey): string => zh[key]
const en = (key: LocaleKey): string => enText[key]

const step = (id: string, x = 100, y = 100): StepNode => ({
  id,
  type: 'wfNode',
  position: { x, y },
  data: { prompt: `do ${id}` },
})

const trigger = (
  id: string,
  data: TriggerData = DEFAULT_TRIGGER,
  x = 100,
  y = -60,
): TriggerNode => ({
  id,
  type: 'wfTrigger',
  position: { x, y },
  data,
})

const doc = (partial: Partial<WorkflowDocument> = {}): WorkflowDocument => ({
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  ...partial,
})

const loaded = (document: WorkflowDocument): EditorState =>
  reduce(initialState, { type: 'loaded', name: 'g', doc: document, baseHash: 'h0', problems: [] })

const triggers = (state: EditorState): TriggerNode[] => (state.doc?.nodes ?? []).filter(isTrigger)

describe('触发卡片：编辑器操作与放置', () => {
  it('添加、选中、重建新 id 与撤销恢复旧 id', async () => {
    let state = loaded(doc({ nodes: [step('a', 100, 100)] }))
    const add = () =>
      addFromSource(
        {
          t,
          doc: state.doc,
          edit: (edit) => {
            state = reduce(state, edit)
          },
          loadTemplate: async () => null,
        },
        { kind: 'trigger' },
        triggerSpot(state.doc ?? doc()),
      )
    await add()
    const [first] = triggers(state)
    expect(first).toBeDefined()
    expect(state.selection).toEqual({ kind: 'node', id: first.id })
    expect(first.position.y).toBeLessThan(100 - TRIGGER_H)
    expect(first.id).toMatch(/^trigger-[0-9a-f]{32}$/u)
    expect(triggerName(first)).toBe(first.id.slice(0, 16))

    state = reduce(state, { type: 'removeNode', id: first.id })
    state = reduce(state, { type: 'undo' })
    expect(triggers(state)[0]?.id).toBe(first.id)
    state = reduce(state, { type: 'redo' })
    await add()
    expect(triggers(state)[0]?.id).not.toBe(first.id)
  })

  it('patchTrigger：更新、删除属性、幂等、只认触发节点及同合并键只留一条撤销', () => {
    let state = loaded(doc({ nodes: [trigger('tick'), step('a')] }))
    state = reduce(state, {
      type: 'patchTrigger',
      id: 'tick',
      patch: {
        note: '只看 src',
        source: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' } },
      },
    })
    expect(triggers(state)[0]?.data.note).toBe('只看 src')
    const same = state
    expect(reduce(state, { type: 'patchTrigger', id: 'tick', patch: { note: '只看 src' } })).toBe(
      same,
    )
    expect(reduce(state, { type: 'patchTrigger', id: 'a', patch: { label: 'x' } })).toBe(same)
    state = reduce(state, { type: 'patchTrigger', id: 'tick', patch: { note: undefined } })
    expect(triggers(state)[0]?.data).not.toHaveProperty('note')

    let typed = loaded(doc({ nodes: [trigger('tick')] }))
    for (const note of ['只', '只看', '只看 src']) {
      typed = reduce(typed, {
        type: 'patchTrigger',
        id: 'tick',
        patch: { note },
        merge: 'tick:trigger:note',
      })
    }
    typed = reduce(typed, { type: 'undo' })
    expect(triggers(typed)[0]?.data.note).toBeUndefined()
  })

  it('触发卡片不连线：两端都拒绝', () => {
    const document = doc({ nodes: [step('a'), trigger('tick')] })
    expect(linkAllowed(document, { source: 'tick', target: 'a' })).toBe(false)
    expect(linkAllowed(document, { source: 'a', target: 'tick' })).toBe(false)
    expect(
      reduce(loaded(document), { type: 'connect', source: 'tick', target: 'a' }).doc?.edges,
    ).toEqual([])
  })

  it('从步骤库拖入、addOrigin=none 与复制规则', async () => {
    const edits: Edit[] = []
    await addFromSource(
      { t, doc: doc(), edit: (edit) => edits.push(edit), loadTemplate: async () => null },
      { kind: 'trigger' },
      { x: 40, y: 50 },
    )
    expect(edits).toEqual([
      {
        type: 'addTrigger',
        id: expect.any(String),
        data: DEFAULT_TRIGGER,
        position: { x: 40, y: 50 },
      },
    ])
    expect(addOrigin(doc({ nodes: [trigger('tick')] }), 'tick')).toBe('none')

    const data: TriggerData = {
      label: '夜巡',
      source: { kind: 'schedule', schedule: { kind: 'every', seconds: 1800 } },
    }
    const dup = duplicateEdit(doc({ nodes: [trigger('tick', data)] }), 'tick', '副本')
    expect(dup?.type).toBe('addTrigger')
    if (dup?.type === 'addTrigger') {
      expect(dup.id).not.toBe('tick')
      expect(dup.data.source).toEqual(data.source)
      expect(dup.data.label).toContain('副本')
    }
  })

  it('triggerSpot 放置（空图/上方/横排防叠）与 tidy 不与步骤重叠', async () => {
    expect(triggerSpot(doc())).toEqual({ x: 80, y: 80 })
    const first = triggerSpot(doc({ nodes: [step('a', 200, 120), step('b', 500, 300)] }))
    expect(first.x).toBe(200)
    expect(first.y).toBeLessThanOrEqual(120 - TRIGGER_H)
    const second = triggerSpot(
      doc({ nodes: [step('a', 200, 120), trigger('t1', DEFAULT_TRIGGER, first.x, first.y)] }),
    )
    expect(second.y).toBe(first.y)
    expect(second.x).toBeGreaterThanOrEqual(first.x + TRIGGER_W)

    const graph = doc({
      nodes: [step('a'), step('b'), trigger('tick')],
      edges: [{ id: 'a->b', source: 'a', target: 'b', sourceHandle: null, targetHandle: null }],
    })
    const placed = await tidy(graph, analyzeGraph(graph))
    const at = placed.tick
    for (const id of ['a', 'b']) {
      const other = placed[id]
      const size = cardSize(step(id))
      expect(
        at.x + TRIGGER_W <= other.x ||
          other.x + size.w <= at.x ||
          at.y + TRIGGER_H <= other.y ||
          other.y + size.h <= at.y,
      ).toBe(true)
    }
  })

  it('presentTriggerSource UUID 解析、parseKeywords 与 switchSource 缓存/切源迁移', () => {
    const wfId = 'c85cfbdc-db42-490c-bb4a-881c9052a418'
    const presented = presentTriggerSource({ kind: 'after', workflow: wfId }, [
      { workflowId: wfId, name: '改名后' },
    ])
    expect(presented).toMatchObject({ kind: 'after', workflow: '改名后' })
    expect(presentTriggerSource({ kind: 'after', workflow: wfId }, undefined)).toMatchObject({
      kind: 'after',
      upstreamMissing: true,
    })

    expect(parseKeywords('ERROR, 失败，超时、\n timeout ,,')).toEqual([
      'ERROR',
      '失败',
      '超时',
      'timeout',
    ])

    const check = (command: string) =>
      ({
        kind: 'schedule',
        schedule: { kind: 'every', seconds: 60 },
        check: { command, when: 'every' },
      }) as const
    const kept = new Map([['schedule', check('git status')]] as const)
    expect(switchSource({ kind: 'http' }, 'schedule', kept)).toBe(kept.get('schedule'))
    expect(switchSource({ kind: 'http' }, 'after', kept)).toEqual(SOURCE_SEED.after)
    expect(switchSource(check('tail -f log'), 'listen', new Map())).toEqual({
      kind: 'listen',
      command: 'tail -f log',
    })
    const written = { kind: 'listen', command: 'node watch.mjs' } as const
    expect(switchSource(check('x'), 'listen', new Map([['listen', written]]))).toBe(written)
    expect(switchSource(written, 'schedule', new Map())).toEqual(SOURCE_SEED.schedule)
  })

  it('触发错误 i18n 结构守卫：英文文案不夹中文，错误格式化返回非空', () => {
    for (const key of Object.keys(enText) as LocaleKey[]) {
      if (key.startsWith('trigger.issue.') || key.startsWith('trigger.cronField.')) {
        expect(enText[key], key).not.toMatch(/[\u4e00-\u9fff]/u)
      }
    }
    const cron = need(scheduleIssue({ kind: 'cron', expression: '60 9 * * *' }))
    const cmd = need(sourceIssue({ kind: 'listen', command: ' ' }))
    expect(scheduleIssueText(t, cron).length).toBeGreaterThan(0)
    expect(scheduleIssueText(en, cron).length).toBeGreaterThan(0)
    expect(sourceIssueText(t, cmd).length).toBeGreaterThan(0)
    expect(sourceIssueText(en, cmd).length).toBeGreaterThan(0)
  })
})

describe('试运行断行、速览、问题提示与下拉标记', () => {
  it('brokenLines：标准错误夹杂不打断事件位置计算，纯 stderr 堆栈不报', () => {
    const broken = brokenLines([
      { stream: 'out', text: '::trigger:: 支付失败 Error: timeout' },
      { stream: 'err', text: 'warn: retry' },
      { stream: 'out', text: '    at pay (a.js:1:1)' },
      { stream: 'out', text: '[watch] 下一轮' },
    ])
    expect(broken?.count).toBe(1)
    expect([...(broken?.cut ?? [])]).toEqual([2])
    expect(
      brokenLines([
        { stream: 'out', text: '::trigger:: 支付失败' },
        { stream: 'err', text: '    at pay (a.js:1:1)' },
      ]),
    ).toBeNull()
  })

  it('checkProgress 夹限与边界、triggerGlance 各类型结构与星期位图', () => {
    expect(checkProgress(70_000, 120, 10_000)).toEqual({ from: 0.5, left: 60_000 })
    expect(checkProgress(5_000, 60, 10_000)).toEqual({ from: 1, left: 0 })
    expect(checkProgress(1_009_000, 60, 10_000)).toEqual({ from: 0, left: 999_000 })
    expect(checkProgress(undefined, 60, 10_000)).toBeNull()
    expect(checkProgress(20_000, 0, 10_000)).toBeNull()

    const workdays = triggerGlance(t, {
      kind: 'schedule',
      schedule: { kind: 'daily', time: '02:30', weekdays: [1, 2, 3, 4, 5] },
    })
    expect(workdays.shape).toBe('days')
    if (workdays.shape === 'days') {
      expect(workdays.time).toBe('02:30')
      expect(workdays.days.map((d) => d.on)).toEqual([true, true, true, true, true, false, false])
    }
    const daily = triggerGlance(en, {
      kind: 'schedule',
      schedule: { kind: 'daily', time: '09:00' },
    })
    expect(daily.shape === 'days' && daily.days.every((d) => d.on)).toBe(true)

    expect(
      triggerGlance(t, { kind: 'schedule', schedule: { kind: 'every', seconds: 7200 } }).shape,
    ).toBe('every')
    expect(
      triggerGlance(t, { kind: 'schedule', schedule: { kind: 'cron', expression: ' 0 9 * * 1 ' } }),
    ).toEqual({
      shape: 'cron',
      expression: '0 9 * * 1',
    })
    const checked = (
      schedule: TriggerSchedule,
      when: 'every' | 'success' | 'change' = 'every',
      command = 'x',
    ) => ({ kind: 'schedule', schedule, check: { command, when } }) as const
    expect(triggerGlance(t, checked({ kind: 'every', seconds: 300 }, 'change'))).toMatchObject({
      shape: 'check',
      seconds: 300,
    })
    expect(triggerGlance(t, checked({ kind: 'every', seconds: 60 }, 'every', ' ')).shape).toBe(
      'empty',
    )
    expect(triggerGlance(t, { kind: 'listen', command: ' tail -f app.log ' })).toEqual({
      shape: 'listen',
      command: 'tail -f app.log',
    })
    expect(triggerGlance(t, { kind: 'listen', command: '  ' }).shape).toBe('empty')
    expect(triggerGlance(t, { kind: 'http' }).shape).toBe('http')
    expect(triggerGlance(t, { kind: 'after', workflow: '夜间巡检', when: 'failed' })).toMatchObject(
      {
        shape: 'after',
        workflow: '夜间巡检',
        outcome: 'failed',
      },
    )
    expect(triggerGlance(t, { kind: 'after', workflow: '' }).shape).toBe('empty')
  })

  it('problemOf：状态配色与 action（reopen / runState / waive / elsewhere pid）优先级', () => {
    const listen: TriggerData = { source: { kind: 'listen', command: 'node watch.js' } }
    const http: TriggerData = { source: { kind: 'http' } }
    const view = (patch: Partial<TriggerView>): TriggerView => ({
      node: 'n',
      enabled: true,
      state: 'waiting',
      runState: true,
      ...patch,
    })
    const NOW = 1_000_000_000

    expect(problemOf(t, view({ state: 'waiting' }), listen, undefined)).toBeNull()
    expect(problemOf(t, view({ state: 'listening' }), listen, undefined)).toBeNull()
    expect(problemOf(t, view({ state: 'off', enabled: false }), http, undefined)).toBeNull()

    expect(problemOf(t, view({ state: 'error', problem: 'err' }), listen, undefined)?.tone).toBe(
      'bad',
    )
    expect(
      problemOf(t, view({ state: 'restarting', problem: 'err' }), listen, undefined)?.tone,
    ).toBe('warn')
    expect(
      problemOf(t, view({ state: 'stopped', problem: '连续失败' }), listen, undefined),
    ).toMatchObject({
      tone: 'bad',
      action: { run: 'reopen' },
    })
    expect(problemOf(t, view({ state: 'elsewhere' }), listen, undefined)).toBeNull()
    expect(problemOf(t, view({ state: 'elsewhere' }), listen, 4242)?.text).toContain('4242')

    expect(
      problemOf(t, view({ state: 'off', enabled: false, runState: undefined }), http, undefined),
    ).toMatchObject({
      tone: 'warn',
      action: { run: 'runState' },
    })
    expect(
      problemOf(t, view({ state: 'invalid', runState: undefined, problem: 'x' }), http, undefined)
        ?.action?.run,
    ).toBe('runState')
    expect(
      problemOf(
        t,
        view({ state: 'off', enabled: false, runState: undefined }),
        { ...http, launch: { overlap: 'parallel' } },
        undefined,
      ),
    ).toBeNull()

    const waiting = {
      fire: 'f',
      at: NOW,
      session: 's',
      instance: '20261117-100109-c967',
      status: 'waiting' as const,
      since: NOW,
    }
    expect(
      problemOf(t, view({ state: 'listening', waiting }), listen, undefined, NOW),
    ).toMatchObject({
      tone: 'warn',
      action: { run: 'waive' },
    })
    expect(
      problemOf(t, view({ state: 'listening', waiting, queued: 2 }), listen, undefined, NOW),
    ).toBeNull()
  })

  it('workflowTriggerMarks：按工作流数开启数，全部暂停与未读失败可见，已读后灭掉', () => {
    const mk = (
      workflow: string,
      node: string,
      enabled: boolean,
      lastFailure?: number,
    ): TriggerEntry => ({
      workflow,
      name: node,
      data: { source: { kind: 'http' } } as TriggerEntry['data'],
      view: {
        node,
        enabled,
        state: enabled ? 'waiting' : 'off',
        ...(lastFailure === undefined ? {} : { lastFailure }),
      },
    })

    const basic: TriggerAllResponse = {
      triggers: [
        mk('巡检', 'a', true),
        mk('巡检', 'b', true),
        mk('巡检', 'c', false),
        mk('发版', 'a', false),
      ],
      hookOrigin: '',
    }
    const marks = workflowTriggerMarks(basic, {})
    expect(marks.get('巡检')).toEqual({ on: 2, paused: false, unseen: false })
    expect(marks.has('发版')).toBe(false)

    const pausedWithFail: TriggerAllResponse = {
      triggers: [mk('巡检', 'a', true, 100), mk('发版', 'a', false, 50)],
      paused: 1,
      hookOrigin: '',
    }
    const unseen = workflowTriggerMarks(pausedWithFail, {})
    expect(unseen.get('巡检')).toEqual({ on: 1, paused: true, unseen: true })
    expect(unseen.get('发版')).toEqual({ on: 0, paused: true, unseen: true })

    const seen = workflowTriggerMarks(pausedWithFail, { '巡检\na': 100, '发版\na': 50 })
    expect(seen.get('巡检')).toEqual({ on: 1, paused: true, unseen: false })
    expect(seen.has('发版')).toBe(false)
  })

  it('ShowTrigger：展示模式按本机现场呈现全部触发状态、说明与排队，实例视图回退开关快照', () => {
    const box = { id: 'watch', x: 0, y: 0, w: 168, h: 72, feed: '' }
    const listenNode = trigger('watch', {
      enabled: true,
      label: 'ONES 新问题',
      source: { kind: 'listen', command: 'node watch.mjs' },
    })
    const checkNode = trigger('watch', {
      enabled: true,
      label: '巡检',
      source: {
        kind: 'schedule',
        schedule: { kind: 'every', seconds: 60 },
        check: { command: 'git status', when: 'change' },
      },
    })
    const renderShow = (
      node: TriggerNode,
      view: TriggerView | undefined,
      withEnv = true,
    ): string => {
      const env = withEnv
        ? ({
            workflow: '巡检',
            triggers: { view: () => view },
          } as unknown as TriggerEnv)
        : null
      return renderToStaticMarkup(
        createElement(
          TriggerContext.Provider,
          { value: env },
          createElement(ShowTrigger, {
            t,
            box,
            node,
            workflows: undefined,
            from: undefined,
            peek: false,
            onOpen: () => {},
          }),
        ),
      )
    }

    const stoppedHtml = renderShow(listenNode, {
      node: 'watch',
      enabled: true,
      state: 'stopped',
      problem: '连续 3 次失败：监视程序已退出 (1)',
      lastFailure: 1_700_000_000_000,
    })
    expect(stoppedHtml).toContain('data-state="stopped"')
    expect(stoppedHtml).toContain('data-tone="bad"')
    expect(stoppedHtml).toContain('已自动停用')
    expect(stoppedHtml).toContain('连续 3 次失败：监视程序已退出 (1)')
    expect(stoppedHtml).toContain('data-testid="wl-trigger-unseen" data-on="true"')

    const cases: Array<[TriggerNode, TriggerView, string, string]> = [
      [listenNode, { node: 'watch', enabled: false, state: 'off' }, 'off', '已停用'],
      [
        { ...listenNode, data: { ...listenNode.data, source: SOURCE_SEED.schedule } },
        { node: 'watch', enabled: true, state: 'waiting' },
        'armed',
        '等待中',
      ],
      [checkNode, { node: 'watch', enabled: true, state: 'waiting' }, 'live', '检查中'],
      [listenNode, { node: 'watch', enabled: true, state: 'listening' }, 'live', '接收中'],
      [listenNode, { node: 'watch', enabled: true, state: 'restarting' }, 'warn', '重启中'],
      [
        listenNode,
        { node: 'watch', enabled: true, state: 'error', problem: '端口被占' },
        'bad',
        '出错',
      ],
      [
        listenNode,
        { node: 'watch', enabled: true, state: 'invalid', problem: '缺少命令' },
        'bad',
        '设置不对',
      ],
      [listenNode, { node: 'watch', enabled: true, state: 'elsewhere' }, 'other', '别处负责'],
      [listenNode, { node: 'watch', enabled: true, state: 'unavailable' }, 'warn', '无法触发'],
      [listenNode, { node: 'watch', enabled: true, state: 'paused' }, 'warn', '已暂停'],
    ]
    for (const [node, view, expectedTone, expectedLabel] of cases) {
      const html = renderShow(node, view)
      expect(html).toContain(`data-tone="${expectedTone}"`)
      expect(html).toContain(expectedLabel)
    }

    const queuedHtml = renderShow(listenNode, {
      node: 'watch',
      enabled: true,
      state: 'listening',
      queued: 3,
      problem: '排队时说明照写',
    })
    // 排队是名字那行行尾的取号小票：右下角 ×N（悬停写全），不占「● 状态 · 说明」那一行。
    expect(queuedHtml).toContain('data-testid="wl-show-trigger-queued"')
    expect(queuedHtml).toContain('3 个在排队，等待上次执行结束')
    expect(queuedHtml).toContain('×3')
    expect(queuedHtml).not.toContain('排队 3 个')
    expect(queuedHtml).toContain('排队时说明照写')
    // 只排着一个：只有小票，不写 ×1。
    const oneHtml = renderShow(listenNode, {
      node: 'watch',
      enabled: true,
      state: 'listening',
      queued: 1,
    })
    expect(oneHtml).toContain('1 个在排队，等待上次执行结束')
    expect(oneHtml).not.toContain('×1')
    expect(renderShow(listenNode, { node: 'watch', enabled: true, state: 'listening' })).toMatch(
      /data-testid="wl-show-trigger-queued" hidden=""|hidden=""[^>]*data-testid="wl-show-trigger-queued"/,
    )

    // 编辑画布的底行：有排着的时候说明让给「排队 3 个」。
    const foot = (queued: number): string =>
      renderToStaticMarkup(
        createElement(TriggerCardFoot, {
          t,
          kind: 'listen',
          state: 'listening',
          queued,
          note: '原因',
        }),
      )
    expect(foot(3)).toContain('排队 3 个')
    expect(foot(3)).not.toContain('原因')
    expect(foot(0)).toContain('原因')

    expect(
      triggerCardStatus(
        t,
        'listen',
        { node: 'watch', enabled: true, state: 'stopped', problem: '原因' },
        { hasEnv: true },
      ),
    ).toEqual({
      state: 'stopped',
      badge: '已自动停用',
      tone: 'bad',
      queued: 0,
      note: '原因',
    })
    expect(triggerCardStatus(t, 'listen', undefined, { hasEnv: false, enabled: true })).toEqual({
      state: undefined,
      badge: '开着',
      tone: 'armed',
      queued: 0,
      note: '',
    })

    const snapshotOn = renderShow(listenNode, undefined, false)
    expect(snapshotOn).toContain('data-tone="armed"')
    expect(snapshotOn).toContain('开着')
    const snapshotOff = renderShow(
      { ...listenNode, data: { source: listenNode.data.source, label: listenNode.data.label } },
      undefined,
      false,
    )
    expect(snapshotOff).toContain('data-tone="off"')
    expect(snapshotOff).toContain('关着')
  })
})
