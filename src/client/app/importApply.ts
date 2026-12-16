/**
 * dsh-workflow-lite — 按导入预览里的选择把暂存的包导进来（「发现」页的「添加」和来源里的「导入」共用）。
 *
 * 并入编辑页正开着的那张之前先把编辑页的改动写下去；写不下去就不导，报「先处理顶栏的保存问题」。
 * 回导进来的名字、一句结果，和要不要让编辑页按磁盘重新加载。并入前也能先把同名那张现在的内容存成一版。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/importApply
 */

import type { PackImportPreview } from '../../shared/pack.ts'
import type { T } from '../i18n.ts'
import { applyRequest, type ImportChoice, type PackScope } from '../model/pack.ts'
import type { WorkflowLiteRpc } from '../rpc.ts'

/** 导入落在哪：站在哪个会话、哪个工作区，编辑页正开着哪张、怎么把它的改动写下去。 */
export interface ImportPlace {
  scope: PackScope
  /** 编辑页正开着的那张。 */
  current: string | null
  flush(): Promise<boolean>
}

export interface ImportApplyDeps extends ImportPlace {
  t: T
  rpc: WorkflowLiteRpc
}

export interface ImportApplied {
  name: string
  text: string
  /** 编辑页正开着它：要按磁盘重新加载。 */
  reload: boolean
}

/**
 * 并入之前把同名那张现在的内容存成一版（预览里「还没存成版本」那条提醒上的按钮）：编辑页正开着它就先把改动写下去。
 * 回存成的版本号。
 */
export async function saveBeforeMerge(
  deps: ImportApplyDeps,
  preview: PackImportPreview,
): Promise<number> {
  const { t } = deps
  if (preview.name === deps.current && !(await deps.flush())) throw new Error(t('ver.flushFailed'))
  const result = await deps.rpc.call('graph/versionSave', {
    name: preview.name,
    note: t('pack.saveNote'),
  })
  // 不带记忆时内容和某一版一样主机直接报错，`null` 只是类型上的可能。
  if (result.version === null) {
    throw new Error(t('ver.sameKept').replace('{n}', String(result.same ?? '')))
  }
  return result.version.n
}

export async function applyImport(
  deps: ImportApplyDeps,
  preview: PackImportPreview,
  choice: ImportChoice,
): Promise<ImportApplied> {
  const { t } = deps
  const target = choice.mode === 'merge' ? preview.name : choice.name.trim()
  if (target === deps.current && !(await deps.flush())) throw new Error(t('ver.flushFailed'))
  const result = await deps.rpc.call('pack/apply', applyRequest(preview, choice, deps.scope))
  let text = t('pack.imported')
    .replace('{name}', result.name)
    .replace('{n}', String(result.versions.length))
  if (result.duplicates.length > 0) {
    text += t('pack.importedDup').replace('{n}', String(result.duplicates.length))
  }
  return { name: result.name, text, reload: result.name === deps.current }
}
