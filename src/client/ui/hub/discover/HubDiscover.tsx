/**
 * dsh-workflow-lite — 工作流中心「发现」页：左边加过的来源（{@link SourceList}），右边选中那个来源里的工作流（{@link SourcePane}）。
 *
 * - 左栏框外的「＋」在右栏打开「添加」（{@link DiscoverAdd}）：收来源和工作流的唯一入口，源清单加成来源、
 *   工作流包和本机文件原地导入；一个来源都没有时右栏就是它；把包或链接拖到、粘贴到这一页上也是交给它；
 * - 「添加」里可以「制作自己的来源」：左栏当场多出一个空的，标题等着改名；自己做的来源在右栏就地改，
 *   每处改动当场存下（{@link useMadeSources}）；
 * - 自带的官方来源也能移除。
 *
 * 每次打开工作流中心后第一次进这一页，联网把来源都读一遍（见 {@link useSources}）。
 * 「查看更新」交给外面打开更新对话框；更新完（`updated`）来源跟上，这一页正开着就顶上一句结果。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/HubDiscover
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { freeName } from '../../../../shared/pack.ts'
import type { SourceView } from '../../../../shared/wire/remote.ts'
import type { HostAccess } from '../../../app/host.ts'
import type { ImportPlace } from '../../../app/importApply.ts'
import { useListView } from '../../../app/listView.ts'
import { useMadeSources } from '../../../app/useMadeSources.ts'
import { useSources } from '../../../app/useSources.ts'
import type { T } from '../../../i18n.ts'
import type { PackScope } from '../../../model/pack.ts'
import {
  arrangeSources,
  SOURCE_VIEW,
  type SourceListView,
  shownSource,
} from '../../../model/sourceList.ts'
import { sourceTitle } from '../../../model/sources.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import hub from '../hub.module.css'
import { keepShown } from '../list/keepShown.ts'
import pack from '../pack.module.css'
import type { UpdateDone } from '../remote/UpdateDialog.tsx'
import { DiscoverAdd } from './DiscoverAdd.tsx'
import { DropVeil, dropHost } from './DropVeil.tsx'
import { SourceList } from './SourceList.tsx'
import { SourcePane } from './SourcePane.tsx'
import { useImportReceiver } from './useImportReceiver.ts'

/** 右栏：选中的来源、「添加」。 */
type Pane = 'source' | 'add'

export function HubDiscover(props: {
  t: T
  rpc: WorkflowLiteRpc
  host: HostAccess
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
  const place: ImportPlace = { scope: props.scope, current: props.current, flush: props.flush }
  const noticeRef = useRef(props.onNotice)
  noticeRef.current = props.onNotice
  const onError = (text: string): void => noticeRef.current(text, 'error')
  const sources = useSources(rpc, props.active, onError)
  const made = useMadeSources(sources, onError)
  const [picked, setPicked] = useState<string | null>(null)
  const [pane, setPane] = useState<Pane>('source')
  /** 刚新建的那个来源：标题直接在改名；离开它就清掉。 */
  const [naming, setNaming] = useState<string | null>(null)
  /** 左栏的搜索（右栏另有一个搜这个来源里的工作流）。 */
  const [sideQuery, setSideQuery] = useState('')
  const [view, changeView] = useListView(SOURCE_VIEW)
  /** 右栏顶上那句结果：加好了来源、导入完、更新完。 */
  const [notice, setNotice] = useState<string | null>(null)

  const list = sources.list
  const arranged = useMemo(
    () => arrangeSources(list ?? [], sideQuery, view, t('disc.unnamed')),
    [list, sideQuery, view, t],
  )
  const selected = list === null ? undefined : shownSource(list, picked, arranged)
  const showAdd = list !== null && (pane === 'add' || selected === undefined)
  const openAdd = (): void => {
    setPane('add')
    setNaming(null)
  }
  // 把包或链接拖到、粘贴到这一页上：打开「添加」交进去（宿主那层「拖动到此处即可添加」不弹，见 useImportReceiver）。
  const receiver = useImportReceiver(props.active, openAdd)

  const show = (url: string): void => {
    setPane('source')
    setNaming(null)
    if (url === selected?.url) return
    setPicked(url)
    setNotice(null)
  }

  /** 新建一个空的来源：左栏搜着别的也要看得见它。 */
  const make = async (): Promise<void> => {
    const names = (list ?? []).map((source) => source.name)
    const source = await made.create(freeName(t('mk.newName'), (name) => names.includes(name)))
    if (source === null) return
    receiver.clear()
    setSideQuery('')
    show(source.url)
    setNaming(source.url)
  }

  const onView = (change: Partial<SourceListView>): void => {
    keepShown(picked, selected?.url, setPicked)
    changeView(change)
  }

  const added = (source: SourceView): void => {
    show(source.url)
    setNotice(t('disc.added').replace('{name}', sourceTitle(source, t('disc.unnamed'))))
  }

  /** 导入完：编辑页正开着它就重新加载，「已导入」「有更新」跟上。 */
  const imported = (reload: boolean): void => {
    if (reload) props.onReload()
    sources.reload()
    props.onChanged()
  }

  // 从来源更新完：「已导入」「有更新」跟上；这一页正开着就顶上一句结果。
  const updated = props.updated
  useEffect(() => {
    if (updated === null) return
    sources.reload()
    if (props.active) setNotice(updated.text)
  }, [updated?.seq])

  return (
    <div
      className={cx(hub.wfPage, dropHost, receiver.dragging && pack.dropping)}
      data-wl-file-drop=""
      data-testid="wl-discover"
    >
      {/* 拖着东西在页面上、右栏还不是「添加」：盖一层「松开就导入」。 */}
      <DropVeil t={t} show={receiver.dragging && !showAdd} />
      <SourceList
        t={t}
        list={list}
        arranged={arranged}
        query={sideQuery}
        onQuery={setSideQuery}
        view={view}
        onView={onView}
        selected={showAdd ? null : (selected?.url ?? null)}
        adding={showAdd}
        onAdd={() => receiver.receive(null)}
        onPick={show}
      />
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
          place={place}
          incoming={receiver.received}
          over={receiver.dragging}
          addSource={sources.add}
          onBack={
            selected === undefined
              ? null
              : () => {
                  receiver.clear()
                  setPane('source')
                }
          }
          onMake={() => void make()}
          saveSource={(index) => sources.save(null, index)}
          onSourceAdded={(source) => {
            receiver.clear()
            added(source)
          }}
          onImported={imported}
          onShow={props.onShow}
        />
      ) : (
        <SourcePane
          key={selected.url}
          t={t}
          rpc={rpc}
          host={props.host}
          source={selected}
          place={place}
          refreshing={sources.refreshing}
          onRefresh={() => sources.refresh(selected.url)}
          onEdit={(change) => made.edit(selected.url, change)}
          naming={naming === selected.url}
          onError={onError}
          onRemove={() => {
            sources.remove(selected.url).catch((caught: unknown) => {
              props.onNotice(errorMessage(caught), 'error')
            })
          }}
          notice={notice}
          onNotice={setNotice}
          onImported={(text, reload) => {
            setNotice(text)
            imported(reload)
          }}
          onShow={props.onShow}
          onUpdate={props.onUpdate}
        />
      )}
    </div>
  )
}
