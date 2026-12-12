/**
 * dsh-workflow-lite — 工作流中心「工作流」页左边的一行：点它在右栏看这张（标签、版本、改名、删除都在右栏）。
 *
 * 一行是 {@link HubRow}：名字；第二行有标签就只写标签（最多两个和「+N」），没有标签才写步数、版本数
 * （步数、版本数、修改时间都在右栏标题下面，左栏不挤）；紧凑时行尾跟着排序：按修改时间排写修改时间，
 * 按名称排是标签的色块（没有标签写步数）。
 * 画布上正开着的那张名字后面写「当前」；记住来源的，来源有更新写「有更新 vN」（带个点），读不到写「来源读不到」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/workflows/WorkflowRow
 */

import { memo, useCallback } from 'react'
import type { WorkflowEntry } from '../../../../shared/types.ts'
import type { OriginView } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { originMark } from '../../../model/origins.ts'
import { WorkflowKindMark } from '../../chrome/KindMark.tsx'
import { cx } from '../../kit/cx.ts'
import hub from '../hub.module.css'
import { HubRow, rowMark } from '../list/HubRow.tsx'
import type { TagColors } from './TagMark.tsx'
import { RowTagDots, RowTags } from './Tags.tsx'
import css from './wfRow.module.css'

export interface WorkflowRowProps {
  t: T
  entry: WorkflowEntry
  colors: TagColors
  /** 列表动画认的键（改过名的行沿用旧键，见 model/rowKeys.ts；同一张在别的组里再出现时加上组的键）。 */
  flipKey: string
  /** 右边正显示这张（选中底块在这一行下面）。 */
  selected: boolean
  /** 右边正显示这张，选中底块在它的另一个组里。 */
  also: boolean
  /** 编辑页正开着这张。 */
  open: boolean
  /** 记住的来源（没有是 `undefined`）。 */
  origin?: OriginView | undefined
  /** 按时间排着时排序用的那个时间（修改时间）：紧凑时行尾写它，不画标签色块。 */
  when?: string
  /** 这一行所在的分组键（传给 `onPick` 避免外层逐行新建闭包）。 */
  group: string
  onPick(name: string, group: string): void
}

export const WorkflowRow = memo(function WorkflowRow(props: WorkflowRowProps): React.JSX.Element {
  const { t, entry, group, onPick } = props
  const handlePick = useCallback(() => onPick(entry.name, group), [onPick, entry.name, group])
  const invalid = entry.invalid === true
  const facts = [
    t('ver.steps').replace('{n}', String(entry.nodeCount)),
    ...((entry.versions ?? 0) > 0 ? [t('ver.count').replace('{n}', String(entry.versions))] : []),
  ].join(' · ')
  const tags = entry.tags ?? []
  const mark = originMark(props.origin)
  const markText =
    mark === null
      ? ''
      : mark.kind === 'update'
        ? t('org.state.update').replace('{n}', String(mark.version))
        : mark.kind === 'broken'
          ? t('org.state.broken')
          : t('org.rowGone')
  return (
    <HubRow
      flip={props.flipKey}
      selected={props.selected}
      current={props.selected || props.also}
      testId="wl-hub-wf"
      value={entry.name}
      mark={<WorkflowKindMark invalid={invalid} className={rowMark} />}
      name={entry.name}
      // 画布上正开着的那张：名字后面「当前」（和「运行实例」页本会话当前的实例同一个签）。
      badge={
        <>
          {props.open && (
            <span className={hub.tag} data-wl-tip={t('hub.wfEditing')}>
              {t('hub.current')}
            </span>
          )}
          {mark !== null && (
            <span
              className={cx(hub.tag, css.origin)}
              data-tone={mark.kind === 'update' ? undefined : 'warn'}
              data-testid={`wl-hub-wf-origin-${entry.name}`}
            >
              {mark.kind === 'update' && <span className={css.originDot} />}
              <span className={css.originText} data-wl-tip={markText} data-wl-tip-overflow>
                {markText}
              </span>
            </span>
          )}
        </>
      }
      meta={
        tags.length > 0 ? (
          <RowTags tags={tags} colors={props.colors} />
        ) : (
          <span className={css.metaText}>{facts}</span>
        )
      }
      end={
        props.when !== undefined ? (
          props.when
        ) : tags.length > 0 ? (
          <RowTagDots tags={tags} colors={props.colors} />
        ) : (
          t('ver.steps').replace('{n}', String(entry.nodeCount))
        )
      }
      tip={[entry.name, tags.length > 0 ? tags.join('、') : facts].join(' · ')}
      onPick={handlePick}
    />
  )
})
