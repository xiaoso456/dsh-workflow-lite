/**
 * dsh-workflow-lite — 自己做的来源：新建一个、就地改一处。每处改动当场写进它的 `wflite.json`，没有「保存」。
 *
 * 改动一处一处排着队来；每次先重读文件再改，不拿旧的盖掉别处刚改的（文件可能在编辑器里手改过）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useMadeSources
 */

import { useCallback, useRef } from 'react'
import { emptySourceIndex, type SourceIndex } from '../../shared/source.ts'
import type { SourceView } from '../../shared/wire/remote.ts'
import { indexOf } from '../model/sourceDraft.ts'
import { errorMessage } from '../rpc.ts'
import type { Sources } from './useSources.ts'

/** 清单上的一处改动。 */
export type SourceEdit = (index: SourceIndex) => SourceIndex

export interface MadeSources {
  /** 新建一个空的；上一个还没建好（连点两下）或者没建成是 `null`。 */
  create(name: string): Promise<SourceView | null>
  /** 改一处并写下；没写成是 `false`（原因已经提示过）。 */
  edit(url: string, change: SourceEdit): Promise<boolean>
}

export function useMadeSources(
  sources: Pick<Sources, 'latest' | 'save'>,
  onError: (text: string) => void,
): MadeSources {
  const outer = useRef({ sources, onError })
  outer.current = { sources, onError }
  const creating = useRef(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const create = useCallback(async (name: string): Promise<SourceView | null> => {
    if (creating.current) return null
    creating.current = true
    try {
      return await outer.current.sources.save(null, emptySourceIndex(name))
    } catch (caught) {
      outer.current.onError(errorMessage(caught))
      return null
    } finally {
      creating.current = false
    }
  }, [])

  const edit = useCallback((url: string, change: SourceEdit): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const { latest, save } = outer.current.sources
      try {
        const source = await latest(url)
        if (source === undefined) return false
        await save(url, change(indexOf(source)))
        return true
      } catch (caught) {
        outer.current.onError(errorMessage(caught))
        return false
      }
    }
    const done = queue.current.then(run)
    queue.current = done
    return done
  }, [])

  return { create, edit }
}
