/**
 * dsh-workflow-lite — 工作流中心「发现」页：左边加过的来源（源清单），右边选中那个来源里的工作流。
 *
 * - 左栏顶上和别的页一样是搜索框（搜来源名、地址和清单里的工作流）、视图选项（{@link SOURCE_LIST}），
 *   框外的「＋」在右栏打开添加（{@link DiscoverAdd}）：收来源和工作流的唯一入口，源清单加成来源、
 *   工作流包和本机文件原地导入；一个来源都没有时右栏就是它；把包或链接拖到、粘贴到这一页上也是交给它；
 *   每个来源一行：名字、几个工作流、有几个有更新、读不到；自带的官方来源也能移除；
 * - 右栏：来源名、地址、读于何时，「检查」重新读、「移除来源」浮出确认卡；读不到时一条提醒，下面照样列上次读到的；
 *   工作流能搜，每条「导入」（取包后在右栏原地出导入预览，记住来源默认勾着）、「查看更新」（更新对话框）、
 *   「已导入」（到「工作流」页选中它）。
 *
 * 每次打开工作流中心后第一次进这一页，联网把来源都读一遍（见 {@link useSources}）。
 * 「查看更新」交给外面打开更新对话框；更新完（`updated`）来源跟上，这一页正开着就顶上一句结果。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/HubDiscover
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PackImportPreview } from '../../../shared/pack.ts'
import type { FetchTrace, SourceEntryView, SourceView } from '../../../shared/wire/remote.ts'
import { applyImport, type ImportApplyDeps, saveBeforeMerge } from '../../app/importApply.ts'
import { useListDensity } from '../../app/listDensity.ts'
import { useListView } from '../../app/listView.ts'
import { useSources } from '../../app/useSources.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { arrangeList, type ListGroup } from '../../model/listView.ts'
import { canSuggestMirror } from '../../model/mirror.ts'
import { matchesWords, searchWords } from '../../model/search.ts'
import {
  SOURCE_GROUPS,
  SOURCE_LIST,
  SOURCE_SHOWS,
  SOURCE_SORTS,
  SOURCE_VIEW,
  type SourceGroupBy,
  type SourceListView,
  type SourceShow,
  type SourceSortBy,
  sourceSearchText,
} from '../../model/sourceList.ts'
import { sourceTitle, sourceUpdates } from '../../model/sources.ts'
import { shortTime } from '../../model/time.ts'
import { errorMessage, unreachableUrl, type WorkflowLiteRpc } from '../../rpc.ts'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { Skeleton } from '../kit/Skeleton.tsx'
import ui from '../kit/ui.module.css'
import { DiscoverAdd } from './DiscoverAdd.tsx'
import { DropVeil, dropHost } from './DropVeil.tsx'
import css from './discover.module.css'
import type { PackScope } from './HubExport.tsx'
import { HubSearch } from './HubSearch.tsx'
import hub from './hub.module.css'
import { ImportPreview } from './ImportPreview.tsx'
import type { GroupFace } from './list/GroupedList.tsx'
import { GroupedList } from './list/GroupedList.tsx'
import { HubRow, rowMark } from './list/HubRow.tsx'
import { keepShown } from './list/keepShown.ts'
import { type MenuSection, ViewMenu } from './list/ViewMenu.tsx'
import { MirrorHint } from './MirrorHint.tsx'
import { MirrorTag } from './MirrorTag.tsx'
import { Callout } from './PackRow.tsx'
import pack from './pack.module.css'
import { SourceEntries } from './SourceEntries.tsx'
import type { UpdateDone } from './UpdateDialog.tsx'
import { useImportReceiver } from './useImportReceiver.ts'

/** 右栏正在导入的那一条：取到的包和导入预览。 */
interface Importing {
  source: string
  preview: PackImportPreview
  trace: FetchTrace
}

export function HubDiscover(props: {
  t: T
  rpc: WorkflowLiteRpc
  active: boolean
  scope: PackScope
  /** 编辑页正开着的那张。 */
  current: string | null
  flush(): Promise<boolean>
  onReload(): void
  /** 工作流目录变了（导入、更新之后）。 */
  onChanged(): void
  /** 到「工作流」页选中这一张。 */
  onShow(workflow: string): void
  /** 打开更新对话框。 */
  onUpdate(workflow: string): void
  /** 最近一次从来源更新的结果。 */
  updated: UpdateDone | null
  onNotice(text: string, tone?: 'info' | 'error'): void
}): React.JSX.Element {
  const { t, rpc } = props
  /** 导入、并入前存一版共用：作用域、编辑页正开着哪张、怎么把编辑页的改动写下去。 */
  const importDeps: ImportApplyDeps = {
    t,
    rpc,
    scope: props.scope,
    current: props.current,
    flush: props.flush,
  }
  const noticeRef = useRef(props.onNotice)
  noticeRef.current = props.onNotice
  const sources = useSources(rpc, props.active, (text) => noticeRef.current(text, 'error'))
  const [picked, setPicked] = useState<string | null>(null)
  /** 右栏开着「添加来源」。 */
  const [addOpen, setAddOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** 左栏的搜索（右栏另有一个搜这个来源里的工作流）。 */
  const [sideQuery, setSideQuery] = useState('')
  const [view, changeView] = useListView(SOURCE_VIEW)
  const [entryBusy, setEntryBusy] = useState<string | null>(null)
  const [importing, setImporting] = useState<Importing | null>(null)
  const [applying, setApplying] = useState(false)
  /** 这一栏的报错；`mirror` = 没连通的 GitHub 地址，和换了镜像之后怎么重试。 */
  const [error, setError] = useState<{
    text: string
    mirror?: { url: string; retry(): Promise<void> }
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** 已有的工作流名（导入预览判断新名字撞没撞）：点「导入」时读一次。 */
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
  const removeConfirm = useConfirm<HTMLButtonElement>()

  const list = sources.list
  const arranged = useMemo(() => {
    const words = searchWords(sideQuery)
    const matched = (list ?? []).filter((source) =>
      matchesWords(words, sourceSearchText(source, t('disc.unnamed'))),
    )
    return arrangeList(matched, view, SOURCE_LIST)
  }, [list, sideQuery, view, t])
  // 没点过左栏时右栏看左栏第一个；搜不到、筛空了也不换成「添加」，还看原来的第一个。
  const selected =
    list?.find((source) => source.url === picked) ?? arranged.groups[0]?.entries[0] ?? list?.[0]
  const showAdd = list !== null && (addOpen || selected === undefined)
  // 把包或链接拖到、粘贴到这一页上：打开「添加」交进去（宿主那层「拖动到此处即可添加」不弹，见 useImportReceiver）。
  const receiver = useImportReceiver(props.active, () => {
    leaveImport()
    setAddOpen(true)
  })
  const entries = useMemo(() => {
    if (selected === undefined) return []
    const words = searchWords(query)
    return selected.entries.filter((entry) =>
      matchesWords(words, [entry.name, entry.description, ...entry.tags]),
    )
  }, [selected, query])

  const discard = (token: string): void => {
    void rpc.call('pack/discard', { token }).catch(() => undefined)
  }
  const leaveImport = (): void => {
    if (importing !== null) discard(importing.preview.token)
    setImporting(null)
  }

  const pick = (url: string): void => {
    setAddOpen(false)
    if (url === selected?.url) return
    leaveImport()
    setPicked(url)
    setQuery('')
    setError(null)
    setNotice(null)
  }

  const onView = (change: Partial<SourceListView>): void => {
    keepShown(picked, selected?.url, setPicked)
    changeView(change)
  }

  const added = (source: SourceView): void => {
    pick(source.url)
    setNotice(t('disc.added').replace('{name}', sourceTitle(source, t('disc.unnamed'))))
  }

  /** 每取一条加一：取到一半点了「取消」（或又取了别的），晚到的结果不要，暂存让主机删掉。 */
  const importSeq = useRef(0)
  const startImport = async (source: SourceView, entry: SourceEntryView): Promise<void> => {
    const mine = ++importSeq.current
    setEntryBusy(entry.id)
    setError(null)
    setNotice(null)
    try {
      const [staged, catalog] = await Promise.all([
        rpc.call('remote/entry', { url: source.url, entry: entry.id }),
        rpc.call('graph/list', {}),
      ])
      if (mine !== importSeq.current) {
        discard(staged.token)
        return
      }
      try {
        const preview = await rpc.call('pack/inspect', { token: staged.token, ...props.scope })
        if (mine !== importSeq.current) {
          discard(staged.token)
          return
        }
        setTaken(new Set(catalog.workflows.map((known) => known.name.toLowerCase())))
        setImporting({ source: source.url, preview, trace: staged.trace })
      } catch (caught) {
        discard(staged.token)
        throw caught
      }
    } catch (caught) {
      if (mine !== importSeq.current) return
      const url = unreachableUrl(caught)
      setError({
        text: errorMessage(caught),
        ...(canSuggestMirror(url)
          ? { mirror: { url, retry: () => startImport(source, entry) } }
          : {}),
      })
    } finally {
      if (mine === importSeq.current) setEntryBusy(null)
    }
  }
  const cancelImport = (): void => {
    importSeq.current += 1
    setEntryBusy(null)
  }

  // 从来源更新完：「已导入」「有更新」跟上；这一页正开着就顶上一句结果。
  const updated = props.updated
  useEffect(() => {
    if (updated === null) return
    sources.reload()
    if (props.active) setNotice(updated.text)
  }, [updated?.seq])

  const finished = (text: string, reload: boolean): void => {
    setNotice(text)
    if (reload) props.onReload()
    sources.reload()
    props.onChanged()
  }

  return (
    <div
      className={cx(hub.wfPage, dropHost, receiver.dragging && pack.dropping)}
      data-wl-file-drop=""
      data-testid="wl-discover"
    >
      {/* 拖着东西在页面上、右栏还不是「添加」：盖一层「松开就导入」。 */}
      <DropVeil t={t} show={receiver.dragging && !showAdd} />
      <div className={hub.side}>
        <HubSearch
          t={t}
          value={sideQuery}
          placeholder={t('disc.search')}
          testId="wl-disc-side-search"
          onChange={setSideQuery}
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
            aria-pressed={showAdd}
            aria-label={t('disc.addTitle')}
            data-wl-tip={t('disc.addTitle')}
            disabled={list === null}
            data-testid="wl-disc-add-open"
            onClick={() => receiver.receive(null)}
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
            selected={showAdd ? '' : (selected?.url ?? '')}
            face={(group) => sourceGroupFace(t, group)}
            empty={list.length === 0 ? t('disc.empty') : t('disc.noMatch')}
            testId="wl-disc-group"
            row={(source, at) => (
              <SourceRow
                t={t}
                source={source}
                flip={at.flip}
                selected={at.selected}
                onPick={() => pick(source.url)}
              />
            )}
          />
        )}
      </div>
      {list === null ? (
        <div className={hub.empty} data-testid="wl-disc-empty">
          <span className={hub.emptyIcon}>
            <Icon name="compass" size={20} />
          </span>
          <p className={hub.emptyTitle}>{t('disc.loading')}</p>
        </div>
      ) : showAdd || selected === undefined ? (
        <DiscoverAdd
          t={t}
          rpc={rpc}
          scope={props.scope}
          incoming={receiver.received}
          over={receiver.dragging}
          current={props.current}
          flush={props.flush}
          addSource={sources.add}
          onBack={
            selected === undefined
              ? null
              : () => {
                  receiver.clear()
                  setAddOpen(false)
                }
          }
          onSourceAdded={(source) => {
            receiver.clear()
            added(source)
          }}
          onImported={(_name, reload) => {
            if (reload) props.onReload()
            sources.reload()
            props.onChanged()
          }}
          onShow={props.onShow}
        />
      ) : (
        <div key={selected.url} className={cx(hub.wfDetail, hub.paneIn, hub.pinned)}>
          <header className={hub.wfHead}>
            <span className={cx(ui.kind, hub.wfMark)} data-color={sourceColor(selected)}>
              <Icon name={selected.builtin === true ? 'compass' : 'library'} size={17} />
            </span>
            <div className={hub.wfHeadText}>
              <p className={hub.wfTitle} data-testid="wl-disc-title">
                {sourceTitle(selected, t('disc.unnamed'))}
              </p>
              <p className={cx(hub.wfSub, css.sub)}>
                <span
                  className={css.url}
                  data-wl-tip={selected.url}
                  data-wl-tip-overflow
                  data-wl-tip-hold
                >
                  {selected.url}
                </span>
                <MirrorTag t={t} mirror={selected.mirror} testId="wl-disc-mirror-tag" />
                {selected.okAt !== undefined && (
                  <span>{t('disc.checked').replace('{time}', shortTime(selected.okAt))}</span>
                )}
              </p>
            </div>
            <div className={hub.headActions}>
              <button
                type="button"
                className={cx(ui.btn, ui.small)}
                disabled={sources.refreshing !== null}
                data-wl-tip={t('disc.checkTip')}
                data-testid="wl-disc-check"
                onClick={() => void sources.refresh(selected.url)}
              >
                {sources.refreshing === '*' || sources.refreshing === selected.url ? (
                  <span className={hub.spinner} />
                ) : (
                  <Icon name="reload" size={13} />
                )}
                {t('disc.check')}
              </button>
              <button
                ref={removeConfirm.anchorRef}
                type="button"
                className={cx(ui.btn, ui.icon, ui.small, ui.dangerQuiet)}
                aria-label={t('disc.remove')}
                aria-expanded={removeConfirm.open}
                data-wl-tip={removeConfirm.open ? undefined : t('disc.remove')}
                data-testid="wl-disc-remove"
                onClick={removeConfirm.toggle}
              >
                <Icon name="trash" size={14} />
              </button>
              {removeConfirm.render({
                t,
                title: t('disc.removeTitle').replace(
                  '{name}',
                  sourceTitle(selected, t('disc.unnamed')),
                ),
                desc: t('disc.removeDesc'),
                confirmText: t('disc.remove'),
                testId: 'wl-disc-remove-confirm',
                onConfirm: () => {
                  const url = selected.url
                  leaveImport()
                  sources.remove(url).catch((caught: unknown) => {
                    props.onNotice(errorMessage(caught), 'error')
                  })
                },
              })}
            </div>
          </header>
          {selected.description !== '' && importing === null && (
            <p className={css.desc}>{selected.description}</p>
          )}
          {selected.error !== undefined && (
            <Callout tone="warn" testId="wl-disc-broken">
              {selected.okAt === undefined
                ? t('disc.neverRead').replace('{reason}', selected.error)
                : t('disc.brokenDesc')
                    .replace('{time}', shortTime(selected.okAt))
                    .replace('{reason}', selected.error)}
            </Callout>
          )}
          {selected.unreachable === true && canSuggestMirror(selected.url) && (
            <MirrorHint
              t={t}
              rpc={rpc}
              url={selected.url}
              testId="wl-disc-broken-mirror"
              onRetry={() => sources.refresh(selected.url)}
            />
          )}
          {error !== null && (
            <Callout
              tone="error"
              testId="wl-disc-error"
              closeLabel={t('common.close')}
              onClose={() => setError(null)}
            >
              {error.text}
            </Callout>
          )}
          {error?.mirror !== undefined && (
            <MirrorHint
              t={t}
              rpc={rpc}
              url={error.mirror.url}
              testId="wl-disc-error-mirror"
              onRetry={error.mirror.retry}
            />
          )}
          {notice !== null && (
            <Callout
              tone="ok"
              testId="wl-disc-notice"
              closeLabel={t('common.close')}
              onClose={() => setNotice(null)}
            >
              {notice}
            </Callout>
          )}
          {importing !== null && importing.source === selected.url ? (
            applying ? (
              <div className={css.applying}>
                <span className={hub.spinner} />
                {t('pack.importing')}
              </div>
            ) : (
              <div className={cx(pack.page, css.preview)} data-testid="wl-disc-import">
                <ImportPreview
                  key={importing.preview.token}
                  t={t}
                  preview={importing.preview}
                  taken={taken}
                  onCancel={leaveImport}
                  onSaveCurrent={() => saveBeforeMerge(importDeps, importing.preview)}
                  onApply={async (choice) => {
                    setError(null)
                    setApplying(true)
                    try {
                      const done = await applyImport(importDeps, importing.preview, choice)
                      setImporting(null)
                      finished(done.text, done.reload)
                    } catch (caught) {
                      setError({ text: errorMessage(caught) })
                    } finally {
                      setApplying(false)
                    }
                  }}
                />
              </div>
            )
          ) : (
            <>
              {selected.entries.length > 0 && (
                <HubSearch
                  t={t}
                  value={query}
                  placeholder={t('src.search')}
                  testId="wl-disc-search"
                  flush
                  onChange={setQuery}
                />
              )}
              <div className={css.entries}>
                <SourceEntries
                  t={t}
                  entries={entries}
                  busy={entryBusy}
                  empty={selected.entries.length === 0 ? t('disc.indexEmpty') : t('src.noMatch')}
                  onImport={(entry) => void startImport(selected, entry)}
                  onCancel={cancelImport}
                  onUpdate={props.onUpdate}
                  onShow={props.onShow}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

type SourceGroupKey = Exclude<SourceGroupBy, 'none'>

const GROUP: Record<SourceGroupBy, { label: LocaleKey; icon: IconName }> = {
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

/** 分组标题：按类型是自带 / 我添加的；不分组时没有标题。 */
function sourceGroupFace(t: T, group: ListGroup<SourceView, SourceGroupKey>): GroupFace {
  if (group.by === 'kind') {
    return { label: t(group.key === 'builtin' ? 'disc.bucket.builtin' : 'disc.bucket.added') }
  }
  return { label: '' }
}

/** 来源的图标块颜色：自带的蓝，读不到的珊瑚，别的青。 */
function sourceColor(source: SourceView): string {
  if (source.error !== undefined) return 'coral'
  return source.builtin === true ? 'blue' : 'teal'
}

/**
 * 左栏一行：图标块，名字（自带的后面「自带」），第二行几个工作流、几个有更新，读不到时换成一枚红签；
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
      mark={
        <span className={cx(ui.kind, rowMark)} data-color={sourceColor(source)}>
          <Icon name={source.builtin === true ? 'compass' : 'library'} size={14} />
        </span>
      }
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
      tip={`${name} · ${source.url}`}
      onPick={props.onPick}
    />
  )
}
