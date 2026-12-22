/**
 * dsh-workflow-lite — 来源里一条工作流行尾的按钮，按它对本机是什么状态换。
 *
 * 「导入」平时灰底，指到这一行才亮成主按钮（正在取的那条换成「取消」）；「查看更新」；
 * 「已导入」点了去「工作流」页选中它（自己做的来源里列的本机工作流写「本机已有」）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/EntryButton
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { entryStatus } from '../../../model/sources.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import hub from '../hub.module.css'
import css from './sourceEntries.module.css'

export interface EntryActions {
  /** 正在取的那一条（它的按钮换成「取消」，别的按钮先不让点）。 */
  busy: string | null
  onImport(entry: SourceEntryView): void
  /** 取到一半不要了。 */
  onCancel(): void
  /** 本机导入过、来源又更新了：打开更新对话框。 */
  onUpdate(workflow: string): void
  /** 本机导入过：在「工作流」页选中它（不给就不能点）。 */
  onShow?: (workflow: string) => void
}

export function EntryButton(
  props: EntryActions & { t: T; entry: SourceEntryView },
): React.JSX.Element {
  const { t, entry, onShow } = props
  const { local } = entry
  const status = entryStatus(entry)
  if (status === 'new' || local === undefined) {
    return props.busy === entry.id ? (
      <button
        type="button"
        className={cx(ui.btn, ui.small, ui.soft, css.button)}
        data-testid={`wl-src-cancel-${entry.id}`}
        onClick={props.onCancel}
      >
        <span className={cx(hub.spinner, css.spinner)} />
        {t('common.cancel')}
      </button>
    ) : (
      <button
        type="button"
        className={cx(ui.btn, ui.small, ui.soft, css.button, css.wake)}
        disabled={props.busy !== null || entry.href === null}
        data-testid={`wl-src-import-${entry.id}`}
        onClick={() => props.onImport(entry)}
      >
        {t('src.import')}
      </button>
    )
  }
  if (status === 'update') {
    return (
      <button
        type="button"
        className={cx(ui.btn, ui.small, css.button, css.update)}
        disabled={props.busy !== null}
        data-testid={`wl-src-update-${entry.id}`}
        onClick={() => props.onUpdate(local.workflow)}
      >
        {t('src.viewUpdate')}
      </button>
    )
  }
  return (
    <button
      type="button"
      className={cx(ui.btn, ui.small, ui.inRow, css.button)}
      disabled={onShow === undefined}
      data-wl-tip={onShow === undefined ? undefined : t('src.showTip')}
      data-testid={`wl-src-imported-${entry.id}`}
      onClick={() => onShow?.(local.workflow)}
    >
      <span className={css.done}>
        <Icon name="check" size={13} />
      </span>
      {t(local.own === true ? 'src.own' : 'src.imported')}
    </button>
  )
}
