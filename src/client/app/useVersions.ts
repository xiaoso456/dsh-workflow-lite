/**
 * dsh-workflow-lite — 一个工作流的版本：列、存、切、改说明、删，外加「切到这一版会变什么」。
 *
 * 编辑页的「版本」对话框和工作流中心的「工作流」页共用它。版本存的是**磁盘上**那份：
 * 动手之前先调 `before()`（编辑页正开着这张图时把还没写下去的改动存掉）；
 * 切换写回了工作流之后调 `onRestored()`（正开着就按磁盘重新加载）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useVersions
 */

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import { type GraphChange, graphChanges } from '../../shared/graphDiff.ts'
import { sameSettings } from '../../shared/model.ts'
import type {
  VersionChanges,
  VersionEntry,
  VersionSwitches,
  VersionTimeline,
  WorkflowDocument,
} from '../../shared/types.ts'
import type { T } from '../i18n.ts'
import { errorMessage, type WorkflowLiteRpc } from '../rpc.ts'
import { type ReadSignal, readCache } from './readCache.ts'

export interface VersionNotice {
  tone: 'ok' | 'error'
  text: string
  /** 每条提示一个新值：同样的字再出现一次也要重新淡入。 */
  seq: number
}

/** 切到某一版会变什么：`base` = 现在，`next` = 那一版。 */
export interface VersionDiff {
  changes: GraphChange[]
  settings: boolean
  base: WorkflowDocument
  next: WorkflowDocument
}

/** 一列版本共有的那几件事：列、存、切、改说明、删（工作流的、记忆的都是这一套）。 */
export interface VersionActions<E> {
  /** `null` = 还在读。 */
  list: E[] | null
  /** 正在做的那件事（按钮按住）。 */
  busy: boolean
  notice: VersionNotice | null
  refresh(): Promise<void>
  /** `switches`：工作流版本里触发卡片的开关恢复成当时的（缺省）还是全部关掉；记忆的版本不管。 */
  restore(n: number, switches?: VersionSwitches): Promise<boolean>
  setNote(n: number, note: string): Promise<boolean>
  remove(n: number): Promise<boolean>
}

export interface Versions extends VersionActions<VersionEntry> {
  /** 现在的内容哪一版都不是时：比最新那版改了什么（说不出改了什么就没有）。 */
  unsaved: VersionChanges | undefined
  /** `memories` = 连同这张引用的记忆一起存一版。 */
  save(note: string, memories?: boolean): Promise<boolean>
  diff(n: number): Promise<VersionDiff>
}

/** 读一次拿回来的：全部版本（新的在前）；工作流的另带没存的改动。 */
export interface VersionsRead<E> {
  versions: E[]
  unsaved?: VersionChanges
}

/** {@link useVersionCore} 拿回来的：列表、提示，和「一件改动」的做法。 */
export interface VersionCore<E> {
  /** `null` = 还在读。 */
  read: VersionsRead<E> | null
  setRead: Dispatch<SetStateAction<VersionsRead<E> | null>>
  /** 换掉一版（改了说明）：回来的那份里没有的字段照旧留着（改动摘要只有列的时候才算）。 */
  patch(version: E): void
  busy: boolean
  notice: VersionNotice | null
  say(tone: VersionNotice['tone'], text: string): void
  refresh(): Promise<void>
  /** 一件改动：按住按钮 → before → 做 → 重新列 → 报一句。 */
  act(task: () => Promise<string>): Promise<boolean>
}

/**
 * 版本列表的底子：`load` 换了就重读，上一份的回包不要；换了一张工作流、一条记忆（`subject` 变了）当场换成
 * 已经读过的那份（`initial`），没读过先空着；只是改了名（`subject` 没变）就留着旧的列表等新的回来，不闪一下加载。
 * 成功的提示过一会儿自己淡掉，出错的留着。
 */
export function useVersionCore<E extends { n: number }>(options: {
  t: T
  load: () => Promise<VersionsRead<E>>
  /** 列的是谁：改名前后不变的那个身份。不给就当 `load` 一换就是换了一个。 */
  subject?: string | undefined
  /** 挂上、换了 `subject` 时已经有的一份（读过、缓存着）：先拿它显示，后台照常再读一遍，不闪「读取中」。 */
  initial?: VersionsRead<E> | undefined
  before?: (() => Promise<boolean>) | undefined
  onChanged?: (() => void) | undefined
}): VersionCore<E> {
  const { load } = options
  const [read, setRead] = useState<VersionsRead<E> | null>(options.initial ?? null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<VersionNotice | null>(null)
  const outer = useRef(options)
  outer.current = options
  const seq = useRef(0)
  /** 列的是谁（见 `subject`）。换了就当场换成已经读过的那份，没读过先空着。 */
  const [listed, setListed] = useState(options.subject)
  if (options.subject !== listed) {
    setListed(options.subject)
    setRead(options.initial ?? null)
    setNotice(null)
  }

  // 下面几样都认着自己是给哪一份（`load`）做的：换走之后上一份晚到的回包、提示不要了。
  const say = useCallback(
    (tone: VersionNotice['tone'], text: string): void => {
      if (outer.current.load !== load) return
      seq.current += 1
      setNotice({ tone, text, seq: seq.current })
    },
    [load],
  )

  // 成功的那句过一会儿自己淡掉；出错的留着。
  useEffect(() => {
    if (notice?.tone !== 'ok') return
    const timer = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const refresh = useCallback(async (): Promise<void> => {
    if (outer.current.load !== load) return
    try {
      const result = await load()
      if (outer.current.load === load) setRead(result)
    } catch (error) {
      if (outer.current.load !== load) return
      setRead({ versions: [] })
      say('error', errorMessage(error))
    }
  }, [load, say])

  useEffect(() => {
    if (outer.current.subject === undefined) {
      setRead(null)
      setNotice(null)
    }
    void (async () => {
      // 先把编辑页的改动写下去，「当前」才比得准。
      await outer.current.before?.()
      await refresh()
    })()
  }, [refresh])

  const act = useCallback(
    async (task: () => Promise<string>): Promise<boolean> => {
      setBusy(true)
      try {
        if ((await outer.current.before?.()) === false) {
          say('error', outer.current.t('ver.flushFailed'))
          return false
        }
        const text = await task()
        await refresh()
        outer.current.onChanged?.()
        say('ok', text)
        return true
      } catch (error) {
        say('error', errorMessage(error))
        await refresh()
        return false
      } finally {
        setBusy(false)
      }
    },
    [refresh, say],
  )

  const patch = useCallback(
    (version: E): void => {
      if (outer.current.load !== load) return
      setRead(
        (current) =>
          current && {
            ...current,
            versions: current.versions.map((entry) =>
              entry.n === version.n ? { ...entry, ...version } : entry,
            ),
          },
      )
    },
    [load],
  )

  return { read, setRead, patch, busy, notice, say, refresh, act }
}

/**
 * 各工作流读回来的版本列表，按「工作流 + 信号」（修改时间、版本数）留一份：工作流中心换到读过的那张时直接用，
 * 换之前也能先读好（{@link primeVersions}），右栏「现在的内容还没存成版本」这一行不会先没了再出来。
 */
const versionsRead = readCache<VersionTimeline>({ entries: 40 })

/** 换到这张工作流之前先把版本读好；已经有了回 `null`。读不出来也算读完（换过去照常读、报错）。 */
export function primeVersions(
  rpc: WorkflowLiteRpc,
  name: string,
  signal: ReadSignal,
): Promise<void> | null {
  if (versionsRead.get(name, signal) !== undefined) return null
  return rpc.call('graph/versions', { name }).then(
    (result) => versionsRead.put(name, signal, result),
    () => undefined,
  )
}

export function useVersions(options: {
  t: T
  rpc: WorkflowLiteRpc
  name: string
  /** 改名前后不变的身份（见 `useVersionCore`）：给了，改名时列表不清空。 */
  subject?: string
  /** 这张工作流的信号（修改时间、版本数）：给了，读过的那份先拿来用（见 {@link primeVersions}）。 */
  signal?: ReadSignal
  /** 动手前（存掉编辑页还没写下去的改动）；回 `false` 就不做了。 */
  before?: () => Promise<boolean>
  /** 切换写回了工作流之后。 */
  onRestored?: () => void
  /** 版本数变了（列表里的「N 个版本」跟上）。 */
  onChanged?: () => void
  /** 连同记忆存了版本（记忆那边的列表跟上）。 */
  onMemoriesSaved?: () => void
}): Versions {
  const { name } = options
  const outer = useRef(options)
  outer.current = options
  const load = useCallback(async () => {
    const timeline = await outer.current.rpc.call('graph/versions', { name })
    const { signal } = outer.current
    // 读的路上换到了别的工作流：那时的信号不是这一张的。
    if (signal !== undefined && outer.current.name === name)
      versionsRead.put(name, signal, timeline)
    return timeline
  }, [name])
  const { read, patch, busy, notice, say, refresh, act } = useVersionCore({
    t: options.t,
    load,
    subject: options.subject,
    initial: options.signal === undefined ? undefined : versionsRead.get(name, options.signal),
    before: options.before,
    onChanged: options.onChanged,
  })

  const { t } = options
  return {
    list: read?.versions ?? null,
    unsaved: read?.unsaved,
    busy,
    notice,
    refresh,
    save: (note, memories) =>
      act(async () => {
        const result = await outer.current.rpc.call('graph/versionSave', {
          name,
          note,
          ...(memories === true ? { memories: true } : {}),
        })
        const text =
          result.version === null
            ? t('ver.sameKept').replace('{n}', String(result.same ?? ''))
            : t('ver.saved').replace('{n}', String(result.version.n))
        if (result.memories === undefined) return text
        outer.current.onMemoriesSaved?.()
        return `${text}${memoriesSavedText(t, result.memories)}`
      }),
    restore: (n, switches) =>
      act(async () => {
        const { saved } = await outer.current.rpc.call('graph/versionRestore', {
          name,
          n,
          ...(switches === undefined ? {} : { switches }),
        })
        outer.current.onRestored?.()
        return saved === null
          ? t('ver.restored').replace('{n}', String(n))
          : t('ver.restoredAuto').replace('{n}', String(n)).replace('{m}', String(saved.n))
      }),
    setNote: async (n, note) => {
      try {
        const { version } = await outer.current.rpc.call('graph/versionNote', { name, n, note })
        patch(version)
        return true
      } catch (error) {
        say('error', errorMessage(error))
        return false
      }
    },
    remove: (n) =>
      act(async () => {
        await outer.current.rpc.call('graph/versionDelete', { name, n })
        return t('ver.deleted').replace('{n}', String(n))
      }),
    diff: async (n) => {
      const [version, current] = await Promise.all([
        outer.current.rpc.call('graph/versionLoad', { name, n }),
        outer.current.rpc.call('graph/load', { name }),
      ])
      return {
        changes: graphChanges(current.document, version.document),
        settings: !sameSettings(current.document.settings, version.document.settings),
        base: current.document,
        next: version.document,
      }
    },
  }
}

/** 连同记忆存版本之后补的那半句：存了几条、几条没变、几条没存成。 */
function memoriesSavedText(t: T, rows: readonly { version: unknown; error?: string }[]): string {
  const saved = rows.filter((row) => row.version !== null).length
  const failed = rows.filter((row) => row.error !== undefined).length
  const same = rows.length - saved - failed
  const parts = [
    saved > 0 ? t('ver.memSaved').replace('{n}', String(saved)) : null,
    same > 0 ? t('ver.memSame').replace('{n}', String(same)) : null,
    failed > 0 ? t('ver.memFailed').replace('{n}', String(failed)) : null,
  ].filter((part) => part !== null)
  return parts.length === 0 ? '' : `${t('ver.memJoin')}${parts.join(t('ver.memJoin'))}`
}
