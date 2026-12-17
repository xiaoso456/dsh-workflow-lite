/**
 * dsh-workflow-lite — 「执行」在哪个工作区：新建的会话建在哪、挑现成会话时列哪些、预览计划和选文件按哪里算相对路径。
 *
 * - 在会话里（会话页的「工作流」tab）：就是本会话的工作区，不能换。
 * - 在 DSH 左侧边栏打开的页面里没有会话：由人选，按工作流记在本机浏览器里，下次执行这张工作流还用它。
 *   能选的是会话列表里出现过的工作区（最近有动静的在前），也可以在主机上另选一个文件夹。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/runWorkspace
 */

import { useCallback, useMemo, useState } from 'react'
import { folderName } from '../model/hostPath.ts'
import { type SessionRow, sameDir } from './sessions.ts'
import type { ViewPlace } from './viewPlace.ts'

/** 能选的一个工作区。 */
export interface WorkspaceChoice {
  path: string
  /** 文件夹名。 */
  name: string
  /** 里面的会话最近一次有动静的时刻。 */
  updatedAt: number
}

/** 会话列表里出现过的工作区，最近有动静的在前（子代理的会话不算；同一个文件夹只列一次）。 */
export function workspaceChoices(rows: readonly SessionRow[]): WorkspaceChoice[] {
  const out: WorkspaceChoice[] = []
  for (const row of rows) {
    const path = row.cwd
    if (row.subagent || path === undefined || path === '') continue
    const known = out.find((choice) => sameDir(choice.path, path))
    if (known === undefined) out.push({ path, name: folderName(path), updatedAt: row.updatedAt })
    else known.updatedAt = Math.max(known.updatedAt, row.updatedAt)
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

const KEY = 'workflow-lite.runWorkspace'

/** 最多记几张工作流（多了丢掉最久没用的）。 */
const KEEP = 200

interface Stored {
  path: string
  at: number
}

function readAll(): Record<string, Stored> {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        (pair): pair is [string, Stored] =>
          typeof pair[1] === 'object' &&
          pair[1] !== null &&
          typeof pair[1].path === 'string' &&
          pair[1].path !== '' &&
          typeof pair[1].at === 'number',
      ),
    )
  } catch {
    return {}
  }
}

/** 这张工作流上次在哪个工作区执行；没记过是 `undefined`。 */
export function readRunWorkspace(workflow: string | null): string | undefined {
  if (workflow === null) return undefined
  return readAll()[workflow]?.path
}

/** 记下这张工作流在哪个工作区执行。存不下就算了，下次再选一次。 */
export function writeRunWorkspace(workflow: string, path: string): void {
  try {
    const all = readAll()
    all[workflow] = { path, at: Date.now() }
    const kept = Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, KEEP)
    window.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // 存不下：下次执行再选。
  }
}

export interface RunWorkspace {
  /** 在哪个工作区；侧边栏页面里还没选过是 `undefined`。 */
  cwd: string | undefined
  /** 由人选（侧边栏页面）；`false` = 本会话的工作区，不能换。 */
  choosable: boolean
  /** 要人选、这张工作流还没选过：先选了才能新建会话。 */
  unchosen: boolean
  choices: WorkspaceChoice[]
  choose(path: string): void
}

export function useRunWorkspace(input: {
  place: ViewPlace
  rows: readonly SessionRow[]
  workflow: string | null
}): RunWorkspace {
  const { place, rows, workflow } = input
  const choosable = place.kind === 'page'
  const session = place.kind === 'session' ? place.session : undefined
  /** 本页里刚选的（工作流 → 路径）：记进浏览器的同时先用上，不用等重读。 */
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({})
  const choices = useMemo(() => (choosable ? workspaceChoices(rows) : []), [choosable, rows])
  const cwd = choosable
    ? workflow === null
      ? undefined
      : (picked[workflow] ?? readRunWorkspace(workflow))
    : rows.find((row) => row.id === session)?.cwd
  const choose = useCallback(
    (path: string): void => {
      if (!choosable || workflow === null) return
      writeRunWorkspace(workflow, path)
      setPicked((current) => ({ ...current, [workflow]: path }))
    },
    [choosable, workflow],
  )
  return { cwd, choosable, unchosen: choosable && cwd === undefined, choices, choose }
}
