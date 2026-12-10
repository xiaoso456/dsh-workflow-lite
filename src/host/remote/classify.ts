/**
 * dsh-workflow-lite — 取回来的东西是什么：工作流包、源清单，还是都不是（说清楚读到了什么）。
 *
 * 只看内容，不看地址的样子：地址像清单、取回来是包，照包办。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/classify
 */

import { PACK_KIND } from '../../shared/pack.ts'
import { looksLikeSource, readSourceIndex, type SourceIndex } from '../../shared/source.ts'

export type Classified =
  | { kind: 'package' }
  | { kind: 'index'; index: SourceIndex }
  /** 都不是：`message` 说读到了什么、为什么不行。 */
  | { kind: 'other'; message: string }

/** zip 的开头：本地文件头，或空 zip 的目录尾。 */
function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  )
}

export function classify(bytes: Uint8Array, type: string): Classified {
  if (isZip(bytes)) return { kind: 'package' }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^﻿/u, '')
  const head = text.slice(0, 2048).trimStart().toLowerCase()
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || type.includes('text/html')) {
    return {
      kind: 'other',
      message:
        '读到的是一个网页，不是工作流包也不是源清单：请给包（.wflite.zip）或源清单（wflite.json）能直接下载的地址',
    }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return {
      kind: 'other',
      message: `读到的不是工作流包也不是源清单（${describe(bytes.length, type)}）`,
    }
  }
  if (looksLikeSource(raw)) {
    const read = readSourceIndex(raw)
    return read.ok ? { kind: 'index', index: read.index } : { kind: 'other', message: read.message }
  }
  if (typeof raw === 'object' && raw !== null && (raw as { kind?: unknown }).kind === PACK_KIND) {
    return {
      kind: 'other',
      message: '这是工作流包里的 manifest.json：请给整个包（.wflite.zip）的地址',
    }
  }
  return {
    kind: 'other',
    message:
      '读到的是一份 JSON，但不是 workflow-lite 的源清单（缺 "kind": "dsh-workflow-lite.source"）',
  }
}

function describe(bytes: number, type: string): string {
  const size = bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`
  const kind = type.split(';')[0]?.trim()
  return kind === undefined || kind === '' ? size : `${kind}，${size}`
}
