/**
 * dsh-workflow-lite — 来源里一条工作流的样子：图标、名字和标签、第二行一句话、版本号和更新日期。
 *
 * 行按位置沿用（换了来源还是这一行）：字原地滚着换，标签和小签淡入。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/EntryFace
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { entryStatus } from '../../../model/sources.ts'
import { shortDate, shortTime } from '../../../model/time.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import { SwapText } from '../../motion/swapText.tsx'
import hub from '../hub.module.css'
import css from './sourceEntries.module.css'

export function EntryFace(props: {
  t: T
  entry: SourceEntryView
  /** 第二行；空的就不占。 */
  second: string
  /** 点了标签：按它搜。 */
  onTag(tag: string): void
}): React.JSX.Element {
  const { t, entry, second, onTag } = props
  const { local } = entry
  const renamed = local !== undefined && local.workflow.toLowerCase() !== entry.name.toLowerCase()
  return (
    <>
      <span
        className={css.mark}
        data-local={local !== undefined}
        data-wl-tip={t(local === undefined ? 'src.notHere' : 'src.here')}
      >
        <Icon name="hub" size={14} />
      </span>
      <span className={css.text}>
        <span className={css.name}>
          <span className={css.nameText} data-wl-tip={entry.name} data-wl-tip-overflow>
            <SwapText text={entry.name} lead />
          </span>
          {renamed && (
            <span className={cx(hub.tag, ui.fade)} data-tone="plain">
              {t('src.localAs').replace('{name}', local.workflow)}
            </span>
          )}
          {entry.href === null && (
            <span className={cx(hub.tag, ui.fade)} data-tone="warn">
              {t('src.badUrl')}
            </span>
          )}
          {entry.tags.length > 0 && (
            <span className={css.tags}>
              {entry.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={cx(hub.tag, ui.fade, css.tag)}
                  data-tone="plain"
                  data-wl-tip={t('src.onlyTag').replace('{tag}', tag)}
                  onClick={() => onTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </span>
          )}
        </span>
        {second !== '' && (
          <span className={css.desc} data-wl-tip={second} data-wl-tip-overflow>
            <SwapText text={second} />
          </span>
        )}
      </span>
    </>
  )
}

/** 版本号和更新日期；本机收过旧版本、来源又更新了时写「旧 → 新」。 */
export function EntryVersion(props: { t: T; entry: SourceEntryView }): React.JSX.Element {
  const { t, entry } = props
  const status = entryStatus(entry)
  const received = status === 'update' ? entry.local?.received : null
  return (
    <span
      className={css.version}
      data-wl-tip={
        entry.updatedAt === ''
          ? undefined
          : t('src.updatedAt').replace('{time}', shortTime(entry.updatedAt))
      }
    >
      <span className={css.versionN} data-status={status}>
        <SwapText
          text={`${typeof received === 'number' ? `v${received} → ` : ''}v${entry.version}`}
        />
      </span>
      {entry.updatedAt !== '' && (
        <>
          {' · '}
          <SwapText text={shortDate(entry.updatedAt)} />
        </>
      )}
    </span>
  )
}
