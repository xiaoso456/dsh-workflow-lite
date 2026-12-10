/**
 * dsh-workflow-lite — 收进来的东西：输入框里认出的链接类型、拖进来 / 粘贴的是文件还是链接。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/incoming
 */

import { type LinkKind, parseLink } from '../../shared/remoteLink.ts'

/** 输入框里的字看起来是什么：空着是 `null`，不是链接是 `invalid`。 */
export function linkHint(text: string): LinkKind | 'invalid' | null {
  if (text.trim() === '') return null
  return parseLink(text)?.kind ?? 'invalid'
}

/** 拖进来、粘贴进来的东西：一个文件，或一个链接（都没有是 `null`）。 */
export type Incoming = { file: File } | { link: string }

/** 从拖放 / 剪贴板里取：有文件先取文件；否则取 `text/uri-list` 的第一条，再不行看纯文字像不像链接。 */
export function incomingFrom(transfer: {
  files?: ArrayLike<File> | null
  getData(type: string): string
}): Incoming | null {
  const file = transfer.files?.[0]
  if (file !== undefined) return { file }
  const listed = transfer
    .getData('text/uri-list')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'))
  const text = listed ?? transfer.getData('text/plain').trim()
  return text !== '' && parseLink(text) !== null ? { link: text } : null
}

/** 拖动里带的东西能不能收（拖着的时候只看得到类型，看不到内容）。 */
export function canReceive(types: readonly string[]): boolean {
  return types.includes('Files') || types.includes('text/uri-list')
}
