/**
 * dsh-workflow-lite — 来源页里搜这个来源的工作流（加来的、自己做的共用）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceSearch
 */

import type { T } from '../../../i18n.ts'
import { HubSearch } from '../HubSearch.tsx'
import css from './sourcePane.module.css'

export function SourceSearch(props: {
  t: T
  value: string
  onChange(value: string): void
}): React.JSX.Element {
  const { t } = props
  return (
    <div className={css.search}>
      <HubSearch
        t={t}
        value={props.value}
        placeholder={t('src.search')}
        testId="wl-disc-search"
        flush
        onChange={props.onChange}
      />
    </div>
  )
}
