/**
 * dsh-workflow-lite — 视图在哪：挂在哪（会话页 tab / 侧边栏页面）、绑着哪个会话、宿主的会话列表、在哪个工作区执行、
 * 按那个工作区看主机。
 *
 * 视图里执行、触发卡片、工作流中心、预览计划、选文件都按这一份取，不各自推断。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/workflowView/useWhere
 */

import { useMemo } from 'react'
import type { Desktop } from '../../../app/desktop.ts'
import { createHostAccess, type HostAccess } from '../../../app/host.ts'
import { type RunWorkspace, useRunWorkspace } from '../../../app/runWorkspace.ts'
import { type SessionBridge, type SessionRow, useSessionRows } from '../../../app/sessions.ts'
import { placeSession, type ViewPlace } from '../../../app/viewPlace.ts'
import type { WorkflowLiteRpc } from '../../../rpc.ts'

export interface Where {
  place: ViewPlace
  /** 绑着的会话（会话页 tab）；侧边栏页面没有。 */
  session: string | undefined
  /** 宿主的会话列表。 */
  sessionRows: readonly SessionRow[]
  /** 在哪个工作区执行（会话页 tab 是本会话的，侧边栏页面由人选）。 */
  workspace: RunWorkspace
  /** 给资源选文件、文件夹、Skill 时看主机（相对路径按 `workspace.cwd` 算）。 */
  host: HostAccess
}

export function useWhere(input: {
  place: ViewPlace
  rpc: WorkflowLiteRpc
  sessions: SessionBridge | undefined
  desktop: Desktop | undefined
  /** 当前工作流（侧边栏页面按它记选的工作区）。 */
  workflow: string | null
}): Where {
  const { place, rpc, sessions, desktop, workflow } = input
  const session = placeSession(place)
  const sessionRows = useSessionRows(sessions)
  const workspace = useRunWorkspace({ place, rows: sessionRows, workflow })
  const cwd = workspace.cwd
  const host = useMemo(
    () => createHostAccess(rpc, { cwd, session, desktop }),
    [rpc, cwd, session, desktop],
  )
  return { place, session, sessionRows, workspace, host }
}
