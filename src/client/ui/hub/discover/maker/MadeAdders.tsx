/**
 * dsh-workflow-lite — 自己做的来源里加工作流的两颗按钮：「从本机选」（{@link LocalPicker}）只是按本机的工作流快速填一条，
 * 包照旧在「工作流」页导出；「手动填」在模态框里填（`onByHand`）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MadeAdders
 */

import type { WorkflowEntry } from '../../../../../shared/types.ts'
import type { SourceEntryView } from '../../../../../shared/wire/remote.ts'
import type { T } from '../../../../i18n.ts'
import type { DraftEntry } from '../../../../model/sourceDraft.ts'
import type { WorkflowLiteRpc } from '../../../../rpc.ts'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import ui from '../../../kit/ui.module.css'
import { LocalPicker } from './LocalPicker.tsx'
import css from './made.module.css'

export function MadeAdders(props: {
  t: T
  rpc: WorkflowLiteRpc
  workflows: readonly WorkflowEntry[]
  /** 清单里已经有的。 */
  entries: readonly SourceEntryView[]
  onAdd(entry: DraftEntry): Promise<boolean>
  onByHand(): void
  onError(text: string): void
}): React.JSX.Element {
  const { t } = props
  return (
    <div className={cx(css.adders, ui.fade)}>
      <LocalPicker
        t={t}
        rpc={props.rpc}
        workflows={props.workflows}
        entries={props.entries}
        className={cx(ui.btn, ui.small, ui.soft)}
        onAdd={props.onAdd}
        onError={props.onError}
      />
      <button
        type="button"
        className={cx(ui.btn, ui.small, ui.soft)}
        data-testid="wl-mk-by-hand"
        onClick={props.onByHand}
      >
        <Icon name="plus" size={14} />
        {t('mk.byHand')}
      </button>
    </div>
  )
}
