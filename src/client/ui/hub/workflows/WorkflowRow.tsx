/**
 * dsh-workflow-lite — 工作流中心「工作流」页左边的一行：点它在右栏看这张（标签、版本、改名、删除都在右栏）。
 *
 * 一行是 {@link HubRow}：名字；第二行有标签就只写标签（最多两个和「+N」），没有标签才写步数、版本数
 * （步数、版本数、修改时间都在右栏标题下面，左栏不挤）；紧凑时行尾跟着排序：按修改时间排写修改时间，
 * 按名称排是标签的色块（没有标签写步数）。
 * 画布上正开着的那张名字后面写「当前」。
 *
 * 跟随 SpecRune 任务的派生图（`source === 'specrune'`）多两样：名字后面一个「跟随」小标，
 * 行尾两个按钮——暂停（停掉正在跑的一轮）、继续（发一句「继续。当前任务 …」进会话）。
 * 按钮在 {@link HubRow} 外层：HubRow 整行本身是一个 `<button>`，不能嵌套按钮。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/workflows/WorkflowRow
 */

import type { WorkflowEntry } from '../../../../shared/types.ts'
import type { T } from '../../../i18n.ts'
import { WorkflowKindMark } from '../../chrome/KindMark.tsx'
import { Icon } from '../../kit/Icon.tsx'
import hub from '../hub.module.css'
import { HubRow, rowMark } from '../list/HubRow.tsx'
import type { TagColors } from './TagMark.tsx'
import { RowTagDots, RowTags } from './Tags.tsx'
import css from './wfRow.module.css'

/** 派生图上能做的两个动作。 */
export type FollowAction = 'pause' | 'resume'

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
  /** 按时间排着时排序用的那个时间（修改时间）：紧凑时行尾写它，不画标签色块。 */
  when?: string
  /** 派生图上的暂停 / 继续；文件图不给。 */
  onFollow?: (action: FollowAction) => void
  onPick(): void
}

export function WorkflowRow(props: WorkflowRowProps): React.JSX.Element {
  const { t, entry } = props
  const invalid = entry.invalid === true
  const follow = entry.source === 'specrune'
  const facts = [
    t('ver.steps').replace('{n}', String(entry.nodeCount)),
    ...((entry.versions ?? 0) > 0 ? [t('ver.count').replace('{n}', String(entry.versions))] : []),
  ].join(' · ')
  const tags = entry.tags ?? []
  const row = (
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
          {follow && (
            <span className={hub.tag} data-wl-tip={t('hub.wfFollowTip')}>
              {t('hub.wfFollow')}
            </span>
          )}
          {props.open && (
            <span className={hub.tag} data-wl-tip={t('hub.wfEditing')}>
              {t('hub.current')}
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
      onPick={props.onPick}
    />
  )
  if (!follow || props.onFollow === undefined) return row
  return (
    <div className={css.followRow}>
      {row}
      <div className={css.followActions}>
        <button
          type="button"
          className={css.followButton}
          data-wl-tip={t('hub.followPause')}
          onClick={(event) => {
            event.stopPropagation()
            props.onFollow?.('pause')
          }}
        >
          <Icon name="pause" size={12} />
          {t('hub.followPause')}
        </button>
        <button
          type="button"
          className={css.followButton}
          data-wl-tip={t('hub.followResume')}
          onClick={(event) => {
            event.stopPropagation()
            props.onFollow?.('resume')
          }}
        >
          <Icon name="play" size={12} />
          {t('hub.followResume')}
        </button>
      </div>
    </div>
  )
}
