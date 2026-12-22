/**
 * dsh-workflow-lite — 「发现」页左栏：加过的来源。
 *
 * - 顶上和别的页一样是搜索框（搜来源名、地址和清单里的工作流）、视图选项（分组 / 排序 / 筛选，{@link SOURCE_LIST}），
 *   框外一个「＋」在右栏打开「添加」；
 * - 每个来源一行：名字（自带的标「自带」），几个工作流、几个有更新，读不到时换成一枚红签；有更新的行尾一个蓝点。
 *
 * 搜、筛、排在外面算好（右栏没点过时看的是这里的第一个），这里只管摆。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceList
 */

import type { SourceView } from '../../../../shared/wire/remote.ts'
import { useListDensity } from '../../../app/listDensity.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import type { ListGroup } from '../../../model/listView.ts'
import {
  type ArrangedSources,
  SOURCE_GROUPS,
  SOURCE_SHOWS,
  SOURCE_SORTS,
  type SourceGroupBy,
  type SourceGroupKey,
  type SourceKind,
  type SourceListView,
  type SourcePlace,
  type SourceShow,
  type SourceSortBy,
} from '../../../model/sourceList.ts'
import { sourceTitle, sourceUpdates } from '../../../model/sources.ts'
import { shortTime } from '../../../model/time.ts'
import { cx } from '../../kit/cx.ts'
import { Icon, type IconName } from '../../kit/Icon.tsx'
import { Skeleton } from '../../kit/Skeleton.tsx'
import ui from '../../kit/ui.module.css'
import { HubSearch } from '../HubSearch.tsx'
import hub from '../hub.module.css'
import { GroupedList, type GroupFace } from '../list/GroupedList.tsx'
import { HubRow, rowMark } from '../list/HubRow.tsx'
import { type MenuSection, ViewMenu } from '../list/ViewMenu.tsx'
import { SourceMark } from './SourceMark.tsx'
import css from './sourceList.module.css'

export function SourceList(props: {
  t: T
  /** 还没读到是 `null`。 */
  list: SourceView[] | null
  arranged: ArrangedSources
  query: string
  onQuery(text: string): void
  view: SourceListView
  onView(change: Partial<SourceListView>): void
  /** 右栏正看着的来源；开着「添加」时 `null`。 */
  selected: string | null
  /** 右栏开着「添加」。 */
  adding: boolean
  onAdd(): void
  onPick(url: string): void
}): React.JSX.Element {
  const { t, list, arranged, view, onView } = props
  return (
    <div className={hub.side}>
      <HubSearch
        t={t}
        value={props.query}
        placeholder={t('disc.search')}
        testId="wl-disc-side-search"
        onChange={props.onQuery}
        filter={
          view.show === 'all'
            ? undefined
            : {
                label: t(SHOW[view.show].label),
                count: arranged.shown,
                testId: 'wl-disc-showing',
                onClear: () => onView({ show: 'all' }),
              }
        }
        view={
          <ViewMenu
            t={t}
            sections={sourceSections(t, view, arranged.counts, onView)}
            testId="wl-disc-view"
          />
        }
      >
        <button
          type="button"
          className={cx(ui.btn, ui.icon, ui.small)}
          aria-pressed={props.adding}
          aria-label={t('disc.addTitle')}
          data-wl-tip={t('disc.addTitle')}
          disabled={list === null}
          data-testid="wl-disc-add-open"
          onClick={props.onAdd}
        >
          <Icon name="plus" size={15} />
        </button>
      </HubSearch>
      {list === null ? (
        <Skeleton label={t('disc.loading')} />
      ) : (
        <GroupedList<SourceView, SourceGroupKey>
          label={t('hub.discover')}
          groups={arranged.groups}
          keyOf={(source) => source.url}
          selected={props.selected ?? ''}
          face={(group) => sourceGroupFace(t, group)}
          empty={list.length === 0 ? t('disc.empty') : t('disc.noMatch')}
          testId="wl-disc-group"
          row={(source, at) => (
            <SourceRow
              t={t}
              source={source}
              flip={at.flip}
              selected={at.selected}
              onPick={() => props.onPick(source.url)}
            />
          )}
        />
      )}
    </div>
  )
}

const GROUP: Record<SourceGroupBy, { label: LocaleKey; icon: IconName }> = {
  place: { label: 'disc.group.place', icon: 'globe' },
  kind: { label: 'disc.group.kind', icon: 'compass' },
  none: { label: 'hub.group.none', icon: 'overview' },
}

const SORT: Record<SourceSortBy, { label: LocaleKey; icon: IconName }> = {
  name: { label: 'hub.sort.name', icon: 'font' },
  recent: { label: 'disc.sort.recent', icon: 'history' },
  count: { label: 'disc.sort.count', icon: 'hub' },
}

const SHOW: Record<SourceShow, { label: LocaleKey; icon: IconName }> = {
  all: { label: 'disc.show.all', icon: 'overview' },
  updates: { label: 'disc.show.updates', icon: 'download' },
  broken: { label: 'disc.show.broken', icon: 'alert' },
}

function sourceSections(
  t: T,
  view: SourceListView,
  counts: Record<SourceShow, number>,
  onView: (change: Partial<SourceListView>) => void,
): MenuSection[] {
  return [
    {
      id: 'group',
      title: t('hub.groupBy'),
      choices: SOURCE_GROUPS.map((value) => ({
        value,
        label: t(GROUP[value].label),
        icon: GROUP[value].icon,
      })),
      checked: (value) => view.group === value,
      onPick: (value) => onView({ group: value as SourceGroupBy }),
    },
    {
      id: 'sort',
      title: t('hub.sortBy'),
      choices: SOURCE_SORTS.map((value) => ({
        value,
        label: t(SORT[value].label),
        icon: SORT[value].icon,
      })),
      checked: (value) => view.sort === value,
      onPick: (value) => onView({ sort: value as SourceSortBy }),
    },
    {
      id: 'show',
      title: t('hub.showBy'),
      choices: SOURCE_SHOWS.map((value) => ({
        value,
        label: t(SHOW[value].label),
        icon: SHOW[value].icon,
        count: counts[value],
      })),
      checked: (value) => view.show === value,
      onPick: (value) => onView({ show: value as SourceShow }),
    },
  ]
}

/** 每一组的标题：按位置是本地 / 远程，按类型是自带 / 我添加的。 */
const BUCKET: Record<SourcePlace | SourceKind, LocaleKey> = {
  local: 'disc.bucket.local',
  remote: 'disc.bucket.remote',
  builtin: 'disc.bucket.builtin',
  added: 'disc.bucket.added',
}

/** 分组标题；不分组时没有。 */
function sourceGroupFace(t: T, group: ListGroup<SourceView, SourceGroupKey>): GroupFace {
  if (group.by === 'none') return { label: '' }
  return { label: t(BUCKET[group.key as SourcePlace | SourceKind]) }
}

/**
 * 一行：图标块，名字（自带的后面「自带」），第二行几个工作流、几个有更新，读不到时换成一枚红签；
 * 有更新的行尾一个蓝点。紧凑行高时第二行收起，读不到的签挪到名字后面。
 */
function SourceRow(props: {
  t: T
  source: SourceView
  flip: string
  selected: boolean
  onPick(): void
}): React.JSX.Element {
  const { t, source } = props
  const compact = useListDensity() === 'compact'
  const name = sourceTitle(source, t('disc.unnamed'))
  const updates = sourceUpdates(source)
  const count = t('src.entries').replace('{n}', String(source.entries.length))
  const brokenText =
    source.okAt === undefined
      ? t('disc.broken')
      : t('disc.brokenSince').replace('{time}', shortTime(source.okAt))
  return (
    <HubRow
      flip={props.flip}
      selected={props.selected}
      current={props.selected}
      testId="wl-disc-source"
      value={source.url}
      mark={<SourceMark source={source} size={14} className={rowMark} />}
      name={name}
      badge={
        <>
          {source.builtin === true && (
            <span className={hub.tag} data-tone="plain">
              {t('disc.builtin')}
            </span>
          )}
          {compact && source.error !== undefined && (
            <span className={hub.tag} data-tone="danger" data-testid="wl-disc-source-broken">
              {t('disc.broken')}
            </span>
          )}
        </>
      }
      meta={
        source.error !== undefined ? (
          <span
            className={hub.tag}
            data-tone="danger"
            data-testid={compact ? undefined : 'wl-disc-source-broken'}
          >
            {brokenText}
          </span>
        ) : (
          <span className={css.meta}>
            {updates > 0
              ? `${count} · ${t('disc.updates').replace('{n}', String(updates))}`
              : count}
          </span>
        )
      }
      end={
        updates > 0 ? (
          <span
            className={css.dot}
            data-wl-tip={t('disc.updates').replace('{n}', String(updates))}
          />
        ) : (
          String(source.entries.length)
        )
      }
      tip={`${name} · ${source.file ?? source.url}`}
      onPick={props.onPick}
    />
  )
}
