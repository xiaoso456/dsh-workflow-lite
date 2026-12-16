/**
 * dsh-workflow-lite — 一栏里的导入：把暂存的包读成导入预览，按预览里的选择导进来
 * （「发现」页的「添加」和来源里的「导入」共用）。
 *
 * 暂存的去留照 {@link useStaging}：开始读新的、停下、离开这一栏时删掉，导进来了就不删；
 * 怎么导、并入前怎么存一版见 `importApply.ts`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useImportSession
 */

import type { PackImportPreview } from '../../shared/pack.ts'
import type { ImportChoice } from '../model/pack.ts'
import {
  applyImport,
  type ImportApplied,
  type ImportApplyDeps,
  saveBeforeMerge,
} from './importApply.ts'
import { type Staging, type Ticket, useStaging } from './staging.ts'

export interface Inspected {
  preview: PackImportPreview
  /** 已有的工作流名（小写，判断新名字撞没撞）。 */
  taken: ReadonlySet<string>
}

export interface ImportSession extends Staging {
  /** 收下这一轮取到的暂存，读成导入预览；这一轮作废了回 `null`（暂存已删）。 */
  inspect(ticket: Ticket, token: string): Promise<Inspected | null>
  /** 并入前把同名那张现在的内容存成一版，回版本号。 */
  saveCurrent(preview: PackImportPreview): Promise<number>
  /** 照选择导进来；导进来了暂存就用掉了。 */
  apply(preview: PackImportPreview, choice: ImportChoice): Promise<ImportApplied>
}

export function useImportSession(deps: ImportApplyDeps): ImportSession {
  const staging = useStaging(deps.rpc)
  return {
    ...staging,
    async inspect(ticket, token) {
      if (!ticket.keep(token)) return null
      const [preview, catalog] = await Promise.all([
        deps.rpc.call('pack/inspect', { token, ...deps.scope }),
        deps.rpc.call('graph/list', {}),
      ])
      if (!ticket.live()) return null
      return { preview, taken: new Set(catalog.workflows.map((known) => known.name.toLowerCase())) }
    },
    saveCurrent: (preview) => saveBeforeMerge(deps, preview),
    async apply(preview, choice) {
      const done = await applyImport(deps, preview, choice)
      staging.consumed()
      return done
    },
  }
}
