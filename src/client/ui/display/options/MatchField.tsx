/**
 * dsh-workflow-lite — 文件夹的「只看」：按名字筛（`*.png, report-*`），打字停一下才生效。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/options/MatchField
 */

import { FOLDER_MATCH_MAX } from '../../../../shared/types.ts'
import type { T } from '../../../i18n.ts'
import filterCss from '../../files/filterField.module.css'
import { useDelayedCommit } from '../../files/useDelayedCommit.ts'
import { Icon } from '../../kit/Icon.tsx'

/** 名字筛选框停手多久才生效。 */
const MATCH_DELAY = 320

/**
 * 文件夹的「只看」：按名字筛（`*.png, report-*`），打字停一下生效，回车立刻生效，Esc 撤回这次输入，× 清掉。
 */
export function MatchField(props: {
  t: T
  value: string | undefined
  onChange(match: string | undefined): void
}): React.JSX.Element {
  const { t } = props
  const field = useDelayedCommit(props.value ?? '', MATCH_DELAY)
  const text = field.text
  const commit = (next: string): void => {
    field.settle()
    const value = next.trim() === '' ? undefined : next.trim()
    if (value !== props.value) props.onChange(value)
  }
  return (
    <div className={filterCss.optLine}>
      <span className={filterCss.optLabel} data-wl-tip={t('display.matchTip')}>
        {t('display.filter')}
      </span>
      <div className={filterCss.filterBox}>
        <Icon name="search" size={13} />
        <input
          className={filterCss.filterInput}
          {...field.bind(commit)}
          placeholder={t('display.matchPlaceholder')}
          aria-label={t('display.filter')}
          spellCheck={false}
          maxLength={FOLDER_MATCH_MAX}
          data-testid="wl-display-match-input"
        />
        {text !== '' && (
          <button
            type="button"
            className={filterCss.clearFilter}
            aria-label={t('display.filter.clear')}
            data-wl-tip={t('display.filter.clear')}
            onClick={() => commit('')}
          >
            <Icon name="x" size={12} />
          </button>
        )}
      </div>
    </div>
  )
}
