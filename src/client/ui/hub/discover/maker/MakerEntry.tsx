/**
 * dsh-workflow-lite — 制作来源时清单里的一条：名称、标签、说明（没有就写地址）、版本。
 *
 * 点这一行在模态框里改（{@link EntryDialog}），行尾 ✕ 去掉它。两颗按钮并排、互不压着，点哪儿就是哪儿。
 * 从文件里读进来的条目可能地址写得不对，这时第二行说缺哪几项。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MakerEntry
 */

import { useEffect, useRef } from 'react'
import type { T } from '../../../../i18n.ts'
import { type DraftEntry, missingFields } from '../../../../model/sourceDraft.ts'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import ui from '../../../kit/ui.module.css'
import type { TagColors } from '../../workflows/TagMark.tsx'
import { RowTags } from '../../workflows/Tags.tsx'
import row from '../sourceEntries.module.css'
import css from './sourceMaker.module.css'

export function MakerEntry(props: {
  t: T
  entry: DraftEntry
  colors: TagColors
  /** 刚在模态框里加的：出现时滚进视野。 */
  fresh: boolean
  onOpen(): void
  onRemove(): void
}): React.JSX.Element {
  const { t, entry, fresh } = props
  const missing = missingFields(entry)
  const second =
    missing.length > 0
      ? t('mk.missing').replace(
          '{fields}',
          missing.map((field) => t(`mk.field.${field}`)).join(t('pack.listJoin')),
        )
      : entry.description || entry.url
  const item = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (fresh) item.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [fresh])
  return (
    <div ref={item} className={css.item} data-testid="wl-mk-entry">
      <button
        type="button"
        className={css.main}
        data-testid="wl-mk-entry-open"
        onClick={props.onOpen}
      >
        <span className={row.mark}>
          <Icon name="hub" size={14} />
        </span>
        <span className={row.text}>
          <span className={row.name}>
            <span className={css.nameText} data-wl-tip={entry.name} data-wl-tip-overflow>
              {entry.name}
            </span>
            <RowTags tags={entry.tags} colors={props.colors} />
          </span>
          <span
            className={cx(row.desc, missing.length > 0 && css.missing)}
            data-wl-tip={second}
            data-wl-tip-overflow
          >
            {second}
          </span>
        </span>
        <span className={css.version}>v{entry.version}</span>
        {/* 点它也是点这一行；样子和行尾的 ✕ 是一对。 */}
        <span
          className={cx(ui.btn, ui.icon, ui.small, ui.inRow)}
          aria-hidden="true"
          data-testid="wl-mk-entry-pencil"
        >
          <Icon name="pencil" size={13} />
        </span>
      </button>
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small, ui.dangerQuiet, ui.inRow)}
        aria-label={`${t('mk.remove')}：${entry.name}`}
        data-wl-tip={t('mk.remove')}
        data-testid="wl-mk-entry-remove"
        onClick={props.onRemove}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  )
}
