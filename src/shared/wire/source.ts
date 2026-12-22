/**
 * dsh-workflow-lite — 线格式：`source/*` 端点形状：打开、保存本机文件夹里的源清单（「制作自己的来源」页）。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/wire/source
 */

import type { SourceIndex } from '../source.ts'

/** `source/open`：看一个文件夹里的清单；不给 `folder` 看缺省的那个（主目录下的 `my-workflows`）。 */
export interface SourceOpenRequest {
  folder?: string
}

export interface SourceFolderView {
  /** 绝对路径，分隔符 `/`。 */
  folder: string
  /** 文件夹在不在（不在也能保存，那时新建）。 */
  exists: boolean
  /** 里面的清单；没有是 `null`。 */
  index: SourceIndex | null
  /** 有清单、但读不出来的原因（这时不让往里写）。 */
  problem?: string
}

/** `source/save`：把清单写进文件夹（不在就新建）。 */
export interface SourceSaveRequest {
  folder: string
  index: SourceIndex
}

export interface SourceSaveResponse {
  folder: string
  /** 写下的那个文件（完整路径）。 */
  file: string
  index: SourceIndex
}
