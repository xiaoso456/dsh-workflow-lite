/**
 * dsh-workflow-lite — 源清单里的工作流：一条一行，按对本机是什么状态分组（「发现」页选中来源时列出）。
 *
 * - 分组：有更新、没导入、已导入；只有一组时不出标题；
 * - 一行：图标（本机有的蓝底、没有的灰底）、名字和标签（点标签就按它搜）、一句说明、版本号和更新日期、一个按钮；
 * - 按钮：「导入」平时灰底，指到这一行才亮成主按钮（正在取的那条换成「取消」）；「查看更新」；
 *   「已导入」点了去「工作流」页选中它。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceEntries
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { type EntryStatus, entryGroups } from '../../../model/sources.ts'
import { shortDate, shortTime } from '../../../model/time.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import hub from '../hub.module.css'
import css from './sourceEntries.module.css'

const GROUP_LABEL: Record<EntryStatus, LocaleKey> = {
  update: 'src.group.update',
  new: 'src.group.new',
  imported: 'src.imported',
}

interface EntryActions {
  /** 正在取的那一条（它的按钮换成「取消」，别的按钮先不让点）。 */
  busy: string | null
  onImport(entry: SourceEntryView): void
  /** 取到一半不要了。 */
  onCancel(): void
  /** 本机导入过、来源又更新了：打开更新对话框。 */
  onUpdate(workflow: string): void
  /** 本机导入过：在「工作流」页选中它（不给就不能点）。 */
  onShow?: (workflow: string) => void
  /** 点了标签：按它搜。 */
  onTag(tag: string): void
}

export function SourceEntries(
  props: EntryActions & { t: T; entries: readonly SourceEntryView[]; empty: string },
): React.JSX.Element {
  const { t, entries, empty, ...actions } = props
  if (entries.length === 0) return <p className={css.empty}>{empty}</p>
  const groups = entryGroups(entries)
  let index = 0
  return (
    <div className={css.list} data-testid="wl-src-entries">
      {groups.map(({ status, entries: own }) => (
        <section key={status} className={css.group}>
          {groups.length > 1 && (
            <p className={css.groupHead} data-status={status}>
              <span className={css.groupDot} />
              {t(GROUP_LABEL[status])}
              <span className={css.groupCount}>{own.length}</span>
            </p>
          )}
          {own.map((entry) => (
            <Entry
              key={entry.id}
              t={t}
              entry={entry}
              status={status}
              index={index++}
              {...actions}
            />
          ))}
        </section>
      ))}
    </div>
  )
}

function Entry(
  props: EntryActions & {
    t: T
    entry: SourceEntryView
    status: EntryStatus
    /** 第几条（依次浮出）。 */
    index: number
  },
): React.JSX.Element {
  const { t, entry, status } = props
  const { local } = entry
  const renamed = local !== undefined && local.workflow.toLowerCase() !== entry.name.toLowerCase()
  return (
    <div
      className={css.entry}
      style={{ animationDelay: `${Math.min(props.index, 8) * 40}ms` }}
      data-testid={`wl-src-entry-${entry.id}`}
    >
      <span
        className={css.mark}
        data-local={local !== undefined}
        data-wl-tip={t(local === undefined ? 'src.notHere' : 'src.here')}
      >
        <Icon name="hub" size={14} />
      </span>
      <div className={css.text}>
        <p className={css.name}>
          <span className={css.nameText} data-wl-tip={entry.name} data-wl-tip-overflow>
            {entry.name}
          </span>
          {renamed && (
            <span className={hub.tag} data-tone="plain">
              {t('src.localAs').replace('{name}', local.workflow)}
            </span>
          )}
          {entry.href === null && (
            <span className={hub.tag} data-tone="warn">
              {t('src.badUrl')}
            </span>
          )}
          {entry.tags.length > 0 && (
            <span className={css.tags}>
              {entry.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={cx(hub.tag, css.tag)}
                  data-tone="plain"
                  data-wl-tip={t('src.onlyTag').replace('{tag}', tag)}
                  onClick={() => props.onTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </span>
          )}
        </p>
        {entry.description !== '' && (
          <p className={css.desc} data-wl-tip={entry.description} data-wl-tip-overflow>
            {entry.description}
          </p>
        )}
      </div>
      <span
        className={css.version}
        data-wl-tip={
          entry.updatedAt === ''
            ? undefined
            : t('src.updatedAt').replace('{time}', shortTime(entry.updatedAt))
        }
      >
        {status === 'update' && typeof local?.received === 'number' && `v${local.received} → `}
        <span className={css.versionN} data-status={status}>
          v{entry.version}
        </span>
        {entry.updatedAt !== '' && ` · ${shortDate(entry.updatedAt)}`}
      </span>
      <EntryButton {...props} />
    </div>
  )
}

function EntryButton(
  props: EntryActions & { t: T; entry: SourceEntryView; status: EntryStatus },
): React.JSX.Element {
  const { t, entry, status, onShow } = props
  const { local } = entry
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
      {t('src.imported')}
    </button>
  )
}
