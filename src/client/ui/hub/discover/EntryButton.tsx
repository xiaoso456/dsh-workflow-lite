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
import { SwapText } from '../../motion/swapText.tsx'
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
  /** 本机导入过：在「工作流」页选中它。 */
  onShow(workflow: string): void
}

interface Face {
  testId: string
  label: string
  /** 按钮的样子（类名）。 */
  look: string | undefined
  icon?: React.ReactNode
  tip?: string
  disabled?: boolean
  onClick(): void
}

export function EntryButton(
  props: EntryActions & { t: T; entry: SourceEntryView },
): React.JSX.Element {
  const face = faceOf(props)
  return (
    <button
      type="button"
      className={cx(ui.btn, ui.small, css.button, face.look)}
      disabled={face.disabled}
      data-wl-tip={face.tip}
      data-testid={`${face.testId}-${props.entry.id}`}
      onClick={face.onClick}
    >
      {face.icon}
      <SwapText text={face.label} />
    </button>
  )
}

function faceOf(props: EntryActions & { t: T; entry: SourceEntryView }): Face {
  const { t, entry, busy, onShow } = props
  const { local } = entry
  const status = entryStatus(entry)
  if (status === 'new' || local === undefined) {
    return busy === entry.id
      ? {
          testId: 'wl-src-cancel',
          label: t('common.cancel'),
          look: ui.soft,
          icon: <span className={cx(hub.spinner, css.spinner)} />,
          onClick: props.onCancel,
        }
      : {
          testId: 'wl-src-import',
          label: t('src.import'),
          look: cx(ui.soft, css.wake),
          disabled: busy !== null || entry.href === null,
          onClick: () => props.onImport(entry),
        }
  }
  if (status === 'update') {
    return {
      testId: 'wl-src-update',
      label: t('src.viewUpdate'),
      look: css.update,
      disabled: busy !== null,
      onClick: () => props.onUpdate(local.workflow),
    }
  }
  return {
    testId: 'wl-src-imported',
    label: t(local.own === true ? 'src.own' : 'src.imported'),
    look: ui.inRow,
    icon: (
      <span className={cx(css.done, ui.fade)}>
        <Icon name="check" size={13} />
      </span>
    ),
    tip: t('src.showTip'),
    onClick: () => onShow(local.workflow),
  }
}
