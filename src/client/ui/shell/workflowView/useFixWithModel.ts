/**
 * dsh-workflow-lite — 「检查」里的「交给模型修」：先把改动存下去，在本工作区新建一个会话，把检查出的问题发过去，跳过去看它改。
 *
 * 发的是一句普通的用户消息，带上清单里算进徽标的每一条；模型改完用工具的 `check` 再查一遍。
 * 新建的会话只起个标题，不带工作流设置里的预设、模型（那是给执行用的，这里是改图）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/useFixWithModel
 */

import { useCallback, useState } from 'react'
import { sessionTitle } from '../../../../shared/sessionTitle.ts'
import type { ValidationProblem } from '../../../../shared/types.ts'
import { openChosenSession } from '../../../app/agents.ts'
import type { SessionBridge } from '../../../app/sessions.ts'
import type { Workflow } from '../../../app/useWorkflow.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { fixPrompt } from '../../../model/issueList.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'
import type { IssueFix } from '../../chrome/Issues.tsx'

export function useFixWithModel(input: {
  t: T
  rpc: WorkflowLiteRpc
  wf: Workflow
  /** 这个 tab 所在的会话（新会话建在它的工作区里）；侧边栏页面里没有。 */
  session: string | undefined
  sessions: SessionBridge | undefined
  /** 新会话建在哪个工作区（侧边栏页面里是「执行」选的，没选过是 `undefined`）。 */
  cwd: string | undefined
  /** 能在同一工作区新建会话。 */
  canCreate: boolean
  /** 「检查」里列的全部问题（图本身的 + 这台机器才有的）。 */
  problems: readonly ValidationProblem[]
}): IssueFix {
  const { t, rpc, wf, session: here, sessions, cwd, canCreate, problems } = input
  const [busy, setBusy] = useState(false)
  const blocked: LocaleKey | null =
    sessions === undefined || !sessions.available() || !canCreate
      ? 'issues.fixUnreachable'
      : here === undefined && cwd === undefined
        ? 'issues.fixNoWorkspace'
        : wf.conflict !== null
          ? 'issues.fixConflict'
          : null
  const name = wf.state.name
  const onFix = useCallback((): void => {
    if (sessions === undefined || name === null) return
    setBusy(true)
    void (async () => {
      try {
        // 模型读的是磁盘：先存下去，它看到的才是画布上这张图。
        if (!(await wf.flush())) throw new Error(t('launch.unsaved'))
        const title = sessionTitle(name, t('issues.fixTitle'), new Date())
        const { session } = await openChosenSession(
          rpc,
          here,
          {},
          (preset) => sessions.create(here, cwd, preset),
          { title },
        )
        await sessions.deliver(session, fixPrompt(t, name, problems))
        if (!sessions.open(session)) wf.notify(t('issues.fixSent').replace('{title}', title))
      } catch (error) {
        wf.notify(`${t('issues.fixFailed')}：${errorMessage(error)}`, 'error')
      } finally {
        setBusy(false)
      }
    })()
  }, [sessions, here, name, wf, t, rpc, cwd, problems])
  return { blocked, busy, onFix }
}
