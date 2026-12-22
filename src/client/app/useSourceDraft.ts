/**
 * dsh-workflow-lite — 「制作自己的来源」：打开文件夹里的源清单、编辑、保存。
 *
 * 草稿留在工作流中心里：去看别的来源再回来还在，关掉工作流中心才没。插件不记做过哪些来源——
 * 第一次进这一页看缺省的文件夹，里面已有清单就读进来接着改；换到别的文件夹也一样。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useSourceDraft
 */

import { useCallback, useRef, useState } from 'react'
import type { SourceIndex } from '../../shared/source.ts'
import type { SourceFolderView } from '../../shared/wire/source.ts'
import {
  type DraftEntry,
  draftIndex,
  openedDraft,
  type SourceDraft,
  savedDraft,
} from '../model/sourceDraft.ts'
import { errorMessage, type WorkflowLiteRpc } from '../rpc.ts'

/** 新清单的名字（和缺省的文件夹同名）。 */
const DEFAULT_NAME = 'my-workflows'

export interface SourceMaking {
  /** 还没读到缺省的文件夹是 `null`。 */
  folder: SourceFolderView | null
  draft: SourceDraft
  saving: boolean
  /** 打开、保存没成的原因（文件夹里的清单读不出来另见 `folder.problem`）。 */
  error: string | null
  /** 刚写下的那个文件（改了东西、换了文件夹就收掉）。 */
  written: string | null
  /** 刚从选的文件夹里读进来几条（同上）。 */
  readIn: number | null
}

export interface SourceDraftStore extends SourceMaking {
  /** 第一次进这一页：看缺省的文件夹。 */
  start(): void
  chooseFolder(folder: string): void
  rename(name: string): void
  /** 放进清单：已有的（同一个 id）换掉，没有的接在后面。 */
  put(entry: DraftEntry): void
  remove(id: string): void
  save(): void
  /** 收掉「已保存」「读进来了」和出错的提示。 */
  dismiss(): void
}

const EMPTY: SourceMaking = {
  folder: null,
  draft: { name: DEFAULT_NAME, entries: [] },
  saving: false,
  error: null,
  written: null,
  readIn: null,
}

/** 改了东西：上一次的提示都不再对了。 */
const QUIET = { error: null, written: null, readIn: null } as const

export function useSourceDraft(rpc: WorkflowLiteRpc): SourceDraftStore {
  const [state, setState] = useState<SourceMaking>(EMPTY)
  const latest = useRef(state)
  latest.current = state
  const started = useRef(false)

  const start = useCallback((): void => {
    if (started.current) return
    started.current = true
    rpc.call('source/open', {}).then(
      (folder) =>
        setState((now) => ({
          ...now,
          folder,
          draft: folder.index === null ? now.draft : openedDraft(folder.index, now.draft),
        })),
      (caught: unknown) => {
        started.current = false
        setState((now) => ({ ...now, error: errorMessage(caught) }))
      },
    )
  }, [rpc])

  const chooseFolder = useCallback(
    (wanted: string): void => {
      // 选的还是这一个：不重读，免得没保存的改动被文件里的盖掉（清单读不出来时才再试一次）。
      const { folder: current } = latest.current
      if (current?.folder === wanted && current.problem === undefined) return
      rpc.call('source/open', { folder: wanted }).then(
        (folder) =>
          setState((now) => ({
            ...now,
            ...QUIET,
            folder,
            draft: folder.index === null ? now.draft : openedDraft(folder.index, now.draft),
            readIn: folder.index?.workflows.length ?? null,
          })),
        (caught: unknown) => setState((now) => ({ ...now, error: errorMessage(caught) })),
      )
    },
    [rpc],
  )

  const change = useCallback(
    (next: (now: SourceMaking) => Partial<SourceMaking>): void =>
      setState((now) => ({ ...now, ...QUIET, ...next(now) })),
    [],
  )

  const save = useCallback((): void => {
    const { folder, draft, saving } = latest.current
    if (folder === null || folder.problem !== undefined || saving) return
    const index: SourceIndex = draftIndex(draft, folder.index, new Date())
    setState((now) => ({ ...now, ...QUIET, saving: true }))
    rpc.call('source/save', { folder: folder.folder, index }).then(
      (saved) =>
        setState((now) => ({
          ...now,
          saving: false,
          folder: { folder: saved.folder, exists: true, index: saved.index },
          draft: savedDraft(now.draft, saved.index),
          written: saved.file,
        })),
      (caught: unknown) =>
        setState((now) => ({ ...now, saving: false, error: errorMessage(caught) })),
    )
  }, [rpc])

  return {
    ...state,
    start,
    chooseFolder,
    save,
    rename: (name) => change((now) => ({ draft: { ...now.draft, name } })),
    put: (entry) =>
      change(({ draft }) => {
        const has = draft.entries.some((item) => item.id === entry.id)
        const entries = has
          ? draft.entries.map((item) => (item.id === entry.id ? entry : item))
          : [...draft.entries, entry]
        return { draft: { ...draft, entries } }
      }),
    remove: (id) =>
      change(({ draft }) => ({
        draft: { ...draft, entries: draft.entries.filter((entry) => entry.id !== id) },
      })),
    dismiss: () => setState((now) => ({ ...now, ...QUIET })),
  }
}
