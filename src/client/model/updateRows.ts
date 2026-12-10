/**
 * dsh-workflow-lite — 更新对话框里的版本行：按选的「当前用哪一版」标出当前，没存的改动单独一行
 * （排在新加的版本下面、原有的版本上面）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/updateRows
 */

import type { UpdatePreview } from '../../shared/wire/remote.ts'

/** 更新对话框里的一行版本（按选的「当前用哪一版」标出当前）。 */
export interface UpdateRowView {
  key: string
  /** 本机编号；没存的改动、还没自动存时是 `null`。 */
  n: number | null
  note: string
  createdAt: number
  upstream?: number
  autoBefore?: number
  fresh: boolean
  current: boolean
  /** 没存的改动那一行（切的时候会先自动存成 `n`）。 */
  unsaved: boolean
}

export function updateRows(preview: UpdatePreview, switching: boolean): UpdateRowView[] {
  const target = switching ? preview.target : null
  const rows: UpdateRowView[] = preview.versions.map((row) => ({
    key: `v${row.n}`,
    n: row.n,
    note: row.note,
    createdAt: row.createdAt,
    ...(row.upstream === undefined ? {} : { upstream: row.upstream }),
    ...(row.autoBefore === undefined ? {} : { autoBefore: row.autoBefore }),
    fresh: row.fresh,
    current: target === null ? row.current : row.n === target.n,
    unsaved: false,
  }))
  if (preview.unsaved) {
    // 没存的改动排在新加的版本下面、原有的版本上面。
    const at = rows.filter((row) => row.fresh).length
    rows.splice(at, 0, {
      key: 'unsaved',
      n: target === null ? null : preview.autoSave,
      note: '',
      createdAt: Date.now(),
      fresh: false,
      current: target === null,
      unsaved: true,
    })
  }
  return rows
}
