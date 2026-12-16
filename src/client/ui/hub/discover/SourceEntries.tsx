/**
 * dsh-workflow-lite — 源清单里的工作流：一个框，一条一行。「发现」页选中来源时列出其中的工作流。
 *
 * 每行左边三行字：名字（本机导入过的后面一枚签：有更新是「本机 vN」，否则「本机已有最新版」）、说明、
 * 版本号 · 更新时间 · 标签；右边一个按钮占满三行高：「导入」（主按钮）、「查看更新」（描边）、「已导入」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceEntries
 */

import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { entryStatus } from '../../../model/sources.ts'
import { shortTime } from '../../../model/time.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import hub from '../hub.module.css'
import css from './sourceEntries.module.css'

export function SourceEntries(props: {
  t: T
  entries: readonly SourceEntryView[]
  /** 正在取的那一条（它的按钮换成「取消」，别的按钮先不让点）。 */
  busy: string | null
  onImport(entry: SourceEntryView): void
  /** 取到一半不要了。 */
  onCancel(): void
  /** 本机导入过、来源又更新了：打开更新对话框。 */
  onUpdate(workflow: string): void
  /** 本机导入过：在「工作流」页选中它（不给就不能点）。 */
  onShow?: (workflow: string) => void
  empty: string
}): React.JSX.Element {
  const { t } = props
  if (props.entries.length === 0) {
    return <p className={css.empty}>{props.empty}</p>
  }
  return (
    <div className={hub.box} data-testid="wl-src-entries">
      {props.entries.map((entry, index) => {
        const status = entryStatus(entry)
        const local = entry.local
        const busy = props.busy === entry.id
        const renamed =
          local !== undefined && local.workflow.toLowerCase() !== entry.name.toLowerCase()
        return (
          <div
            key={entry.id}
            className={css.entry}
            style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            data-testid={`wl-src-entry-${entry.id}`}
          >
            <p className={css.name}>
              <span className={css.nameText}>{entry.name}</span>
              {local !== undefined && (
                <span className={hub.tag} data-tone={status === 'update' ? undefined : 'ok'}>
                  {status === 'update'
                    ? t('src.localAt').replace('{n}', String(local.received ?? 0))
                    : t('src.localLatest')}
                </span>
              )}
              {renamed && (
                <span className={hub.tag} data-tone="plain">
                  {t('src.localAs').replace('{name}', local.workflow)}
                </span>
              )}
            </p>
            {entry.description !== '' && <p className={css.desc}>{entry.description}</p>}
            <p className={css.meta}>
              <span className={css.version}>v{entry.version}</span>
              {entry.updatedAt !== '' && (
                <>
                  <span>·</span>
                  <span>{t('src.updatedAt').replace('{time}', shortTime(entry.updatedAt))}</span>
                </>
              )}
              {entry.tags.map((tag) => (
                <span key={tag} className={hub.tag} data-tone="plain">
                  {tag}
                </span>
              ))}
              {entry.href === null && <span className={css.bad}>{t('src.badUrl')}</span>}
            </p>
            <div className={css.action}>
              {status === 'new' && busy ? (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, css.button)}
                  data-testid={`wl-src-cancel-${entry.id}`}
                  onClick={props.onCancel}
                >
                  <span className={hub.spinner} />
                  {t('common.cancel')}
                </button>
              ) : status === 'new' ? (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, ui.primary, css.button)}
                  disabled={props.busy !== null || entry.href === null}
                  data-testid={`wl-src-import-${entry.id}`}
                  onClick={() => props.onImport(entry)}
                >
                  {t('src.import')}
                </button>
              ) : status === 'update' && local !== undefined ? (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, css.button, css.outline)}
                  disabled={props.busy !== null}
                  data-testid={`wl-src-update-${entry.id}`}
                  onClick={() => props.onUpdate(local.workflow)}
                >
                  {t('src.viewUpdate')}
                </button>
              ) : (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, css.button)}
                  disabled={local === undefined || props.onShow === undefined}
                  data-testid={`wl-src-imported-${entry.id}`}
                  onClick={() => {
                    if (local !== undefined) props.onShow?.(local.workflow)
                  }}
                >
                  <Icon name="check" size={13} />
                  {t('src.imported')}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
