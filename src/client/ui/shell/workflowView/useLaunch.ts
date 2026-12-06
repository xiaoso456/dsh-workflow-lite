/**
 * dsh-workflow-lite — 「执行」：会话与工作区、主机访问、先存盘再建实例再发话、执行前的提问。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/useLaunch
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import { isInput } from '../../../../shared/model.ts'
import { resolveSessionChoice } from '../../../../shared/sessionChoice.ts'
import { sessionTitle } from '../../../../shared/sessionTitle.ts'
import type { InputAnswer } from '../../../../shared/types.ts'
import { openChosenSession } from '../../../app/agents.ts'
import type { Desktop } from '../../../app/desktop.ts'
import { createHostAccess, type HostAccess } from '../../../app/host.ts'
import { type SessionBridge, type SessionRow, useSessionRows } from '../../../app/sessions.ts'
import type { Runs } from '../../../app/useRuns.ts'
import type { Workflow } from '../../../app/useWorkflow.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { fallbackNote } from '../../../model/sessionChoice.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'
import type { FollowControl } from '../followControls.ts'

/** 「执行」不可用的原因（纯函数：顺序即优先级，测试直接调）。 */
export function launchBlockedReason(input: {
  bridge: boolean
  session: string | undefined
  followOnly: boolean
  conflict: boolean
  problems: readonly { level: string }[]
}): LocaleKey | null {
  if (!input.bridge) return 'launch.noBridge'
  // 派生图先于「没有会话」：没有当前会话时也要显示跟随提示（暂停/继续由 host 从实例记录解析会话）。
  if (input.followOnly) return 'launch.followOnly'
  if (input.session === undefined) return 'launch.noSession'
  if (input.conflict) return 'launch.conflict'
  if (input.problems.some((p) => p.level === 'save' || p.level === 'compile')) {
    return 'launch.fixFirst'
  }
  return null
}

export interface LaunchInput {
  /** 视图的 props（里面的成员在依赖数组里按原样写成 props.x）。 */
  props: {
    rpc: WorkflowLiteRpc
    session: string | undefined
    openView(view: string, focus: string): void
    sessions?: SessionBridge
    desktop?: Desktop
  }
  t: T
  wf: Workflow
  runs: Runs
  openRun(id: string): void
  /** 本会话上一次见到的当前实例（执行后先记下，免得把自己建的实例当成「新实例」提示）。 */
  seenCurrent: React.MutableRefObject<string | undefined | null>
}

export function useLaunch({ props, t, wf, runs, openRun, seenCurrent }: LaunchInput): {
  sessionRows: readonly SessionRow[]
  starting: boolean
  launchBlocked: LocaleKey | null
  sessionCwd: string | undefined
  host: HostAccess
  canCreate: boolean
  /** 派生图上的暂停 / 继续（顶栏用）。 */
  follow: FollowControl
  startRun(target: string | null, answers?: Record<string, InputAnswer>): Promise<void>
  asking: { target: string | null } | null
  setAsking: React.Dispatch<React.SetStateAction<{ target: string | null } | null>>
  lastAnswers: React.MutableRefObject<Map<string, Record<string, InputAnswer>>>
  launch(target: string | null): void
} {
  const { state } = wf
  // ── 执行 ────────────────────────────────────────────────────
  const sessionRows = useSessionRows(props.sessions)
  const [starting, setStarting] = useState(false)
  /** 派生图只读（防线②）：就算绕过 UI，host 的 run/start 也会拒。 */
  const followEntry =
    state.name === null
      ? undefined
      : wf.catalog?.workflows.find(
          (entry) => entry.name === state.name && entry.source === 'specrune',
        )
  const followOnly = followEntry !== undefined
  const launchBlocked = launchBlockedReason({
    bridge: props.sessions?.available() === true,
    session: props.session,
    followOnly,
    conflict: wf.conflict !== null,
    problems: state.problems,
  })
  /** 本会话的工作区（新建会话建在这里；预览计划也按它写工作区路径）。 */
  const sessionCwd = sessionRows.find((row) => row.id === props.session)?.cwd
  /** 给资源选文件、文件夹、Skill 时看主机（相对路径按本会话的工作区）。 */
  const host = useMemo(
    () =>
      createHostAccess(props.rpc, {
        cwd: sessionCwd,
        session: props.session,
        desktop: props.desktop,
      }),
    [props.rpc, sessionCwd, props.session, props.desktop],
  )
  const canCreate = props.sessions?.canCreate() === true && props.session !== undefined
  /**
   * 执行：先把没存的改动存下去（实例拿磁盘上的那份做快照），要新建会话就先建好，建实例，
   * 再往目标会话发那句话，然后跳过去看它跑。发不出去就把刚建的实例删掉，不留一个没人认领的实例。
   * 新建的会话按画布上这张工作流的设置带上预设、装上模型，执行方式是 Agent 团队时打开团队模式（发进现成的会话不动它的）；
   * 用不上的回退默认、照常执行，发完提示一句。
   *
   * @param target - 会话 id；`null` = 在本工作区新建一个会话。
   * @param answers - 用户在「执行前填写」里的回答（图里有输入节点时）。
   */
  const startRun = useCallback(
    async (target: string | null, answers?: Record<string, InputAnswer>): Promise<void> => {
      const name = state.name
      const bridge = props.sessions
      if (name === null || bridge === undefined || props.session === undefined) return
      setStarting(true)
      try {
        if (!(await wf.flush())) throw new Error(t('launch.unsaved'))
        const here = props.session
        const opened =
          target === null
            ? await openChosenSession(
                props.rpc,
                here,
                resolveSessionChoice(undefined, state.doc?.settings),
                (preset) => bridge.create(here, sessionCwd, preset),
                {
                  title: sessionTitle(name, t('launch.titleManual'), new Date()),
                  team: state.doc?.settings?.mode === 'team',
                },
              )
            : { session: target, fallbacks: [], agent: undefined, catalog: null }
        const { session } = opened
        const row = sessionRows.find((candidate) => candidate.id === session)
        const cwd = row?.cwd ?? (target === null ? sessionCwd : undefined)
        const started = await props.rpc.call('run/start', {
          workflow: name,
          session,
          ...(cwd === undefined ? {} : { cwd }),
          ...(answers === undefined ? {} : { answers }),
          ...(opened.agent === undefined ? {} : { agent: opened.agent }),
        })
        try {
          await bridge.deliver(session, started.prompt)
        } catch (error) {
          await props.rpc
            .call('run/delete', { id: started.instance.id, withState: true })
            .catch(() => {})
          throw error
        }
        await runs.refresh()
        if (opened.fallbacks.length > 0) {
          wf.notify(fallbackNote(t, opened.catalog, opened.fallbacks))
        }
        if (session === props.session) {
          // 本会话：切到对话 tab 看它跑（回到工作流 tab 时显示的就是这个实例）。
          seenCurrent.current = started.instance.id
          openRun(started.instance.id)
          props.openView('chat', 'workflow-lite:run')
        } else if (!bridge.open(session)) {
          wf.notify(t('launch.sent').replace('{title}', row?.title ?? session))
        }
      } catch (error) {
        wf.notify(`${t('launch.failed')}：${errorMessage(error)}`, 'error')
      } finally {
        setStarting(false)
      }
    },
    [
      state.name,
      state.doc?.settings,
      props.sessions,
      props.rpc,
      props.session,
      props.openView,
      wf,
      t,
      sessionRows,
      sessionCwd,
      runs,
      openRun,
    ],
  )

  /**
   * 「执行」的入口：图里有输入节点就先弹「执行前填写」，填好再执行；没有就直接执行。
   * 上一次填的回答按工作流记着（只在这个视图里），再执行时预先填好。
   */
  const [asking, setAsking] = useState<{ target: string | null } | null>(null)
  const lastAnswers = useRef(new Map<string, Record<string, InputAnswer>>())
  const launch = useCallback(
    (target: string | null): void => {
      const doc = state.doc
      if (doc?.nodes.some(isInput)) {
        setAsking({ target })
        return
      }
      void startRun(target)
    },
    [state.doc, startRun],
  )
  /** 派生图的暂停 / 继续：host 从实例记录解析所属会话，这里只传图名。 */
  const followAction = useCallback(
    async (action: 'pause' | 'resume'): Promise<void> => {
      const name = state.name
      if (name === null) return
      try {
        // 没有当前会话也照样发：host 从派生实例记录里解析它属于哪个会话（R2-3）。
        const result = await props.rpc.call('follow/control', {
          action,
          workflow: name,
          ...(props.session === undefined ? {} : { session: props.session }),
        })
        wf.notify(result.message)
        // 停 / 继续之后会话的 running 变了：重列一次，顶栏按钮跟着换（暂停 ⇄ 继续）。
        await wf.refreshCatalog()
      } catch (error) {
        wf.notify(`${t('launch.failed')}：${errorMessage(error)}`, 'error')
      }
    },
    [state.name, props.rpc, props.session, wf, t],
  )
  const follow = useMemo(
    () => ({
      onPause: (): void => void followAction('pause'),
      onResume: (): void => void followAction('resume'),
      // 有实例会话才有 running；任务完成时顶栏不显示暂停 / 继续（走只读提示）。
      running: followEntry?.running,
      completed: followEntry?.status === 'completed',
    }),
    [followAction, followEntry?.running, followEntry?.status],
  )
  return {
    sessionRows,
    starting,
    launchBlocked,
    follow,
    sessionCwd,
    host,
    canCreate,
    startRun,
    asking,
    setAsking,
    lastAnswers,
    launch,
  }
}
