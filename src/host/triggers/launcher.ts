/**
 * dsh-workflow-lite — 一次触发的投递：按卡片上的启动方式选会话、把消息发进去、记一条触发记录。
 *
 * 这里只管「这一次」：该不该触发（到没到点、超没超上限）和发不出去之后怎么办（连续失败自动停用）
 * 是 `service.ts` 的事。工作流后来执行得怎么样不归这里管。
 *
 * 上一次触发发起的执行还没结束（{@link RunEnds}，按运行状态算）时按卡片的「保护」：跳过（记一条跳过）、
 * 排队（记一条排队中，已经有排着的也排在后面，排满了跳过）、同时运行（照发）。
 * 选了跳过、排队却看不出上一次跑完没有（工作流没开「记录运行状态」，{@link endProblem}）时一律跳过。
 * 用户点的「立即触发一次」不拦也不排。
 * 排着的轮到了由 `service.ts` 交回 {@link Launcher.release}：和直接发的走同一段投递，结果写回原来那一条。
 *
 * @module @xiaoso/dsh-workflow-lite/host/triggers/launcher
 */

import { sessionAgent } from '../../shared/sessionChoice.ts'
import { sessionTitle } from '../../shared/sessionTitle.ts'
import {
  type FireChannel,
  type LaunchSettings,
  launchOf,
  mapAfterWorkflow,
  reachedLimit,
  sourceBrief,
} from '../../shared/trigger.ts'
import type { SessionAgent } from '../../shared/types.ts'
import type { ChoiceFallback } from '../../shared/wire/host.ts'
import type { FireOutcome, FireRecord, FireSettled } from '../../shared/wire/trigger.ts'
import type { WorkflowTrigger } from './graphs.ts'
import { fireMessage } from './message.ts'
import { endProblem, type RunEnds } from './runEnd.ts'
import type { TriggerRun } from './runRecords.ts'
import type { SessionPort } from './sessions.ts'
import { type FireDetail, newFireId, type TriggerStore } from './store.ts'

/** 跳过时记的原因：上一次触发发起的执行还没结束（卡片据此提示「视为已结束」）。 */
export const SKIP_UNFINISHED = '上次执行未结束（运行状态尚未改为结束）'

/** 跳过时记的原因：派生图不可执行（防线④——触发器走 `SessionPort.send`，不经 `run/start`）。 */
export const SKIP_FOLLOW = '这是跟随 SpecRune 任务的派生图，触发器不投递'

export interface FireInput {
  workflow: string
  trigger: WorkflowTrigger
  /** 这张卡片的运行记录（上一次的会话、上一次的触发）。 */
  run: TriggerRun
  channel: FireChannel
  /** 触发时刻（epoch 毫秒）。 */
  at: number
  /** 触发时带来的背景信息。 */
  info?: string
  /** 合并窗口里并进来了几次。 */
  merged?: number
}

/** 投递一次的结果（还没记下来）。 */
interface Delivery {
  outcome: FireSettled
  reason?: string
  session?: string
  /** 新建了会话：设的预设、模型和没用上的那几项。 */
  agent?: SessionAgent
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** 发进哪个现成的会话：固定的那个、上一次的那个；每次新建是 `undefined`。 */
function targetOf(launch: LaunchSettings, run: TriggerRun): string | undefined {
  if (launch.session === 'fixed') return launch.sessionId
  if (launch.session === 'last') return run.lastSession
  return undefined
}

export class Launcher {
  private readonly sessions: SessionPort
  private readonly store: TriggerStore
  private readonly ends: RunEnds
  /** 这个名字是不是跟随 SpecRune 任务的派生图（服务不在时不拦）。 */
  private readonly isFollow: ((name: string) => Promise<boolean>) | undefined

  constructor(
    sessions: SessionPort,
    store: TriggerStore,
    ends: RunEnds,
    isFollow?: (name: string) => Promise<boolean>,
  ) {
    this.sessions = sessions
    this.store = store
    this.ends = ends
    this.isFollow = isFollow
  }

  /**
   * 派生图不投递。查询失败按「不是」处理（fail-open）：跟随扫描内部大多已 catch，
   * 这里再抛说明是环境问题；把普通触发器一起挡住比漏一次派生图更糟——派生图本来也
   * 没有触发卡片（`graph/create` / `rename` 不让文件图撞派生图名）。取舍写在桥规范里。
   */
  private async followed(name: string): Promise<boolean> {
    if (this.isFollow === undefined) return false
    try {
      return await this.isFollow(name)
    } catch {
      return false
    }
  }

  private detail(input: FireInput): FireDetail & { record: { workflowId: string } } {
    const info = input.info?.trim()
    const workflowId = input.trigger.workflowId
    return {
      record: {
        id: newFireId(new Date(input.at)),
        workflow: this.store.name(workflowId) ?? input.workflow,
        workflowId,
        node: input.trigger.node,
        name: input.trigger.name,
        channel: input.channel,
        at: input.at,
        outcome: 'failed',
      },
      ...(input.trigger.data.note === undefined ? {} : { note: input.trigger.data.note }),
      ...(input.trigger.data.condition === undefined
        ? {}
        : { condition: input.trigger.data.condition }),
      ...(info === undefined || info === '' ? {} : { info }),
      ...(input.merged === undefined || input.merged < 2 ? {} : { merged: input.merged }),
    }
  }

  private async close(
    detail: FireDetail & { record: { workflowId: string } },
    outcome: FireOutcome,
    extra: { reason?: string; session?: string; agent?: SessionAgent },
  ): Promise<FireRecord> {
    const record: FireRecord = { ...detail.record, outcome, ...extra }
    await this.store.record(detail.record.workflowId, { ...detail, record })
    return record
  }

  /** 这一次不触发，只记一条（没轮到它的原因）。 */
  skip(input: FireInput, reason: string): Promise<FireRecord> {
    return this.close(this.detail(input), 'skipped', { reason })
  }

  /** 这一次发不出去，只记一条。 */
  fail(input: FireInput, reason: string): Promise<FireRecord> {
    return this.close(this.detail(input), 'failed', { reason })
  }

  /** 发起一次：上一次还没跑完时按「保护」跳过或排队，否则选会话、发消息；记下结果。 */
  async fire(input: FireInput): Promise<FireRecord> {
    const detail = this.detail(input)
    if (await this.followed(input.workflow)) return this.skip(input, SKIP_FOLLOW)
    const launch = launchOf(input.trigger.data)
    if (input.channel !== 'now' && launch.overlap !== 'parallel') {
      const problem = endProblem(input.trigger.data, input.trigger.runState)
      if (problem !== null) return this.close(detail, 'skipped', { reason: problem })
      const running = !(await this.ends.previous(input.run)).ended
      if (launch.overlap === 'skip' && running) {
        return this.close(detail, 'skipped', { reason: SKIP_UNFINISHED })
      }
      if (launch.overlap === 'queue') {
        const waiting = await this.store.queuedCount(input.trigger.workflowId, input.trigger.node)
        if (running || waiting > 0) {
          if (reachedLimit(waiting, launch.queueMax)) {
            return this.close(detail, 'skipped', {
              reason: `已经排了 ${String(waiting)} 个，排满了`,
            })
          }
          return this.close(detail, 'queued', {})
        }
      }
    }
    const delivery = await this.deliver(detail, input.trigger, input.run, launch)
    const { outcome, ...extra } = delivery
    return this.close(detail, outcome, extra)
  }

  /**
   * 排着的一次轮到了：照卡片现在的设置发进会话，结果写回原来那一条（记下轮到的时刻）。
   * 发的这会儿被取消了（已经不是排着的）回 `null`。
   */
  async release(
    detail: FireDetail,
    trigger: WorkflowTrigger,
    run: TriggerRun,
    at: number,
  ): Promise<FireRecord | null> {
    const delivery = await this.deliver(detail, trigger, run, launchOf(trigger.data))
    return this.settleQueued(detail, delivery, at)
  }

  /** 排着的一次轮到了，但发不了（工作流现在执行不了）：记成没发出去。 */
  releaseFailed(detail: FireDetail, reason: string, at: number): Promise<FireRecord | null> {
    return this.settleQueued(detail, { outcome: 'failed', reason }, at)
  }

  private async settleQueued(
    detail: FireDetail,
    delivery: Delivery,
    at: number,
  ): Promise<FireRecord | null> {
    const { outcome, ...extra } = delivery
    if (!(await this.store.release(detail.record.id, outcome, extra, at))) return null
    return { ...detail.record, outcome, ...extra, sentAt: at }
  }

  /**
   * 选会话、发消息：发进现成的会话（固定的、上一次的），不在了（上一次的）就在工作区里新建一个。
   * 新建时按卡片和工作流设的预设、模型建（{@link WorkflowTrigger.choice}）；发进现成的会话时沿用那个会话的。
   */
  private async deliver(
    detail: FireDetail,
    trigger: WorkflowTrigger,
    run: TriggerRun,
    launch: LaunchSettings,
  ): Promise<Delivery> {
    if (await this.followed(detail.record.workflow)) {
      return { outcome: 'failed', reason: SKIP_FOLLOW }
    }
    const unavailable = this.sessions.unavailable()
    if (unavailable !== null) return { outcome: 'failed', reason: unavailable }
    const target = targetOf(launch, run)
    const { workspace } = trigger.data
    if (launch.session === 'fixed' && target === undefined) {
      return { outcome: 'failed', reason: '还没选定发进哪个会话' }
    }
    const source = mapAfterWorkflow(trigger.data.source, (id) => this.store.name(id))
    const data = { ...trigger.data, source }
    const text = fireMessage(detail, data, this.store.infoPath(detail.record.id))
    if (target !== undefined) {
      try {
        await this.sessions.send(target, text)
        return { outcome: 'sent', session: target }
      } catch (error) {
        if (launch.session === 'fixed') {
          return { outcome: 'failed', reason: `选定的会话发不进去：${reasonOf(error)}` }
        }
        // 「接着上一次的会话」：那个会话不在了就新建一个。
      }
    }
    if (workspace === undefined) {
      return { outcome: 'failed', reason: '还没选在哪个工作区里新建会话' }
    }
    let session: string
    let fallbacks: ChoiceFallback[]
    try {
      ;({ session, fallbacks } = await this.sessions.open({
        cwd: workspace,
        title: sessionTitle(
          detail.record.workflow,
          trigger.data.label ?? sourceBrief(data.source),
          new Date(detail.record.at),
        ),
        choice: trigger.choice,
        ...(trigger.team ? { team: true } : {}),
      }))
    } catch (error) {
      return {
        outcome: 'failed',
        reason: `在 ${workspace} 里新建不了会话：${reasonOf(error)}`,
      }
    }
    try {
      await this.sessions.send(session, text)
    } catch (error) {
      return { outcome: 'failed', reason: `新建的会话发不进去：${reasonOf(error)}`, session }
    }
    const agent = sessionAgent(trigger.choice, fallbacks)
    return {
      outcome: 'sent',
      session,
      ...(agent === undefined ? {} : { agent }),
    }
  }
}
