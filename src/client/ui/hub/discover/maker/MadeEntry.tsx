/**
 * dsh-workflow-lite — 自己做的来源里的一条：样子和加来的一样（{@link EntryFace}、{@link EntryButton}），多了能改：
 * 点这一行、点铅笔在模态框里改，✕ 问一句再去掉。
 *
 * 没写说明的，第二行写包地址。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MadeEntry
 */

import { useEffect, useRef } from 'react'
import type { SourceEntryView } from '../../../../../shared/wire/remote.ts'
import type { T } from '../../../../i18n.ts'
import { useConfirm } from '../../../kit/Confirm.tsx'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import ui from '../../../kit/ui.module.css'
import { type EntryActions, EntryButton } from '../EntryButton.tsx'
import { EntryFace, EntryVersion } from '../EntryFace.tsx'
import row from '../sourceEntries.module.css'
import css from './made.module.css'

export function MadeEntry(props: {
  t: T
  entry: SourceEntryView
  actions: EntryActions
  /** 刚加的：出现时滚进视野。 */
  fresh: boolean
  onOpen(): void
  onRemove(): void
}): React.JSX.Element {
  const { t, entry, fresh } = props
  const item = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (fresh) item.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [fresh])
  const confirm = useConfirm<HTMLButtonElement>()
  const tool = cx(ui.btn, ui.icon, ui.small, ui.inRow)
  return (
    <div ref={item} className={cx(row.entry, css.item)} data-testid="wl-mk-entry">
      <button
        type="button"
        className={css.main}
        data-testid="wl-mk-entry-open"
        onClick={props.onOpen}
      >
        <EntryFace t={t} entry={entry} second={entry.description || entry.url} />
        <EntryVersion t={t} entry={entry} />
      </button>
      <EntryButton t={t} entry={entry} {...props.actions} />
      <span className={css.rowTools}>
        <button
          type="button"
          className={tool}
          aria-label={`${t('mk.editEntry')}：${entry.name}`}
          data-wl-tip={t('mk.editEntry')}
          data-testid="wl-mk-entry-pencil"
          onClick={props.onOpen}
        >
          <Icon name="pencil" size={13} />
        </button>
        <button
          ref={confirm.anchorRef}
          type="button"
          className={cx(tool, ui.dangerQuiet)}
          aria-label={`${t('mk.remove')}：${entry.name}`}
          aria-expanded={confirm.open}
          data-wl-tip={confirm.open ? undefined : t('mk.remove')}
          data-testid="wl-mk-entry-remove"
          onClick={confirm.toggle}
        >
          <Icon name="x" size={14} />
        </button>
      </span>
      {confirm.render({
        t,
        title: t('mk.removeTitle').replace('{name}', entry.name),
        desc: t('mk.removeDesc'),
        confirmText: t('mk.remove'),
        testId: 'wl-mk-entry-remove-confirm',
        onConfirm: props.onRemove,
      })}
    </div>
  )
}
