/**
 * dsh-workflow-lite — 展示模式触发卡短卡里的「当前状态」那一区：按触发源给一两个字段，出了问题给原因，关着给一句话。
 *
 * - 定时：下次触发；定时检查：上次检查（满足没有）、下次检查；
 * - 监听：运行自、最新输出；接续：上游工作流；
 * - 有排着的：排队几个（哪种触发源都可能有）；
 * - 出了问题、停着等人处理（`bad` / `warn`）：原因；关着：一句「已关闭，不会触发」。
 *
 * 只看本机现场（{@link TriggerView}）：还没读到时这一区先不显示；实例视图没有现场，不走这里。纯函数，不碰界面。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/triggerCardNow
 */

import type { RunStatus } from '../../shared/runState.ts'
import type { TriggerView } from '../../shared/wire/trigger.ts'
import type { T } from '../i18n.ts'
import { momentText, type SourceFace, stateNote, stateTone } from './triggerText.ts'

export interface NowRow {
  label: string
  value: string
  /** 值是程序输出（等宽字）。 */
  mono?: true
  /** 接续：上游最新实例的整体状态（值后面挂一个状态小标）与实例 id（点名字打开它）。 */
  upstream?: { id: string; status: RunStatus | undefined }
}

export type TriggerNow =
  | { kind: 'rows'; rows: NowRow[] }
  | { kind: 'problem'; text: string }
  | { kind: 'off'; text: string }
  /** 没什么可说的（比如 HTTP 开着、没排队）：这一区不显示。 */
  | { kind: 'none' }

export function triggerCardNow(
  t: T,
  view: TriggerView | undefined,
  face: SourceFace,
  now: number = Date.now(),
): TriggerNow {
  if (view === undefined) return { kind: 'none' }
  if (view.state === 'off') {
    return { kind: 'off', text: t('show.trigger.card.offNote') }
  }
  const tone = stateTone(view.state, face)
  if (tone === 'bad' || tone === 'warn') {
    const text = view.problem ?? stateNote(t, view, face, now)
    if (text !== '') return { kind: 'problem', text }
  }
  const at = (moment: number): string => momentText(t, moment, now)
  const rows: NowRow[] = []
  if (face === 'check' && view.checked !== undefined) {
    const met = t(view.checked.met ? 'show.trigger.card.met' : 'show.trigger.card.unmet')
    rows.push({ label: t('show.trigger.card.checked'), value: `${at(view.checked.at)} · ${met}` })
  }
  if (view.next !== undefined && (face === 'schedule' || face === 'check')) {
    const key = face === 'check' ? 'show.trigger.card.nextCheck' : 'show.trigger.card.next'
    rows.push({ label: t(key), value: at(view.next) })
  }
  if (face === 'listen') {
    if (view.since !== undefined)
      rows.push({ label: t('show.trigger.card.since'), value: at(view.since) })
    if (view.line !== undefined) {
      rows.push({ label: t('show.trigger.card.line'), value: view.line.text, mono: true })
    }
  }
  if (face === 'after' && view.upstreamWorkflow !== undefined) {
    const { upstream } = view
    rows.push({
      label: t('show.trigger.card.upstream'),
      value: view.upstreamWorkflow,
      ...(upstream === undefined ? {} : { upstream: { id: upstream.id, status: upstream.status } }),
    })
  }
  const queued = view.queued ?? 0
  if (queued > 0) {
    rows.push({
      label: t('show.trigger.card.queued'),
      value: t('show.trigger.card.queuedN').replace('{n}', String(queued)),
    })
  }
  return rows.length === 0 ? { kind: 'none' } : { kind: 'rows', rows }
}
