/**
 * dsh-workflow-lite — 顶栏左边的工作流名字与它的下拉：切换、改名、删除、新建。
 *
 * 改名和删除挂在列表的每一行上（见 {@link WorkflowRow}），哪张都能直接改，不用先切过去；
 * 底下只留跟「正开着的这张」有关的「从磁盘重新加载」和「新建」。
 *
 * 搜索框（和工作流中心同款的 {@link HubSearch}）只管搜，实例和工作流一起搜。视图选项和筛选小片挂在「工作流」那一段的标题上，
 * 只管工作流：分组、排序、筛选、行高和工作流中心是同一份选择（app/listView.ts、app/listDensity.ts），按标签筛只在这个下拉里、不记。
 * 行高两段都跟着变。搜到了、但被筛选藏起来的工作流，在那一段里写一行「筛选隐藏了 N 个」，旁边可以清除筛选。
 * 工作流按分组列出（{@link GroupHead}，可折叠，和工作流中心同款；一张打了几个标签就在几组里各出现一次），
 * 一行写什么和工作流中心的行一个规矩（见 switcherFace.tsx）。
 * 图标块和工作流中心同一套（chrome/KindMark.tsx）。
 * 有触发卡片开着的工作流，名字后面挂一个小闪电（{@link WorkflowTriggerMark}；开着几张、全部暂停、没看过的失败），打开下拉时重读。
 * 双击顶栏上的名字、或刚新建好时，名字就地变成输入框改正开着的这张。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/WorkflowSwitcher
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WorkflowEntry } from '../../../shared/types.ts'
import { useListDensity } from '../../app/listDensity.ts'
import { useListView } from '../../app/listView.ts'
import type { Runs } from '../../app/useRuns.ts'
import type { Workflow } from '../../app/useWorkflow.ts'
import type { WorkflowTriggerMarks } from '../../app/useWorkflowTriggerMarks.ts'
import type { T } from '../../i18n.ts'
import { groupId, type ListGroup } from '../../model/listView.ts'
import { shouldCloseOnLeave } from '../../model/popoverLeave.ts'
import { claimRowKey, forgetRowKey, type RowKeys, rowKey } from '../../model/rowKeys.ts'
import {
  currentFirst,
  filterRuns,
  filterWorkflows,
  holdTimes,
  normalizeNeedle,
  RUNS_SHOWN,
  visibleRuns,
} from '../../model/switcherSearch.ts'
import {
  type SwitchTarget,
  sameSwitchTarget,
  shouldSettleSwitch,
  shownSwitchTargets,
  switchDeferMs,
} from '../../model/switchTarget.ts'
import { WORKFLOW_SWITCHER_VIEW } from '../../model/workflowList.ts'
import type { WorkflowTriggerMark as TriggerMark } from '../../model/workflowTriggerMarks.ts'
import shared from '../chrome/topbar.module.css'
import { deleteDesc, WorkflowRow } from '../chrome/WorkflowRow.tsx'
import { WorkflowTriggerMark } from '../chrome/WorkflowTriggerMark.tsx'
import { FilterChip, HubSearch } from '../hub/HubSearch.tsx'
import { GroupHead } from '../hub/list/GroupedList.tsx'
import { ViewMenu } from '../hub/list/ViewMenu.tsx'
import {
  arrangeWorkflows,
  filterLabel,
  toggleTag,
  type WorkflowGroupKey,
  workflowGroupFace,
  workflowSections,
} from '../hub/workflows/workflowView.tsx'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { EditActions } from '../kit/EditActions.tsx'
import { Icon } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { useCanvasSwitching } from '../motion/canvasSession.tsx'
import { useLineExit } from '../motion/exits.tsx'
import { useResizeFlip } from '../motion/flip.ts'
import { SwapIcon, SwapText } from '../motion/swapText.tsx'
import { ListThumb, type ListThumbHandle } from '../motion/thumb.tsx'
import { RunMenuRow, runSearchTexts } from '../run/RunTopBar.tsx'
import run from '../run/run.module.css'
import { workflowFace } from './switcherFace.tsx'
import css from './workflowSwitcher.module.css'

export interface WorkflowSwitcherProps {
  t: T
  wf: Workflow
  /** 本会话的工作流实例（下拉里「本会话的实例」那一段）。 */
  runs: Runs
  /** 哪几张工作流有触发开着（名字后面的小闪电）。 */
  triggerMarks: WorkflowTriggerMarks
  onOpenRun(id: string): void
  /** 打开一张工作流：模板编辑里切图，实例视图里先回到模板编辑再切。 */
  onOpenWorkflow(name: string): void
  /** 新建一张工作流（并进入编辑）。 */
  onNewWorkflow(): void
  /** 实例视图里「从磁盘重新加载」：重读这个实例（模板编辑里重读正开着的这张，用 `wf.reload`）。 */
  onReloadRun(): void
  /** 在实例视图里用：正在看的实例，与触发器里的内容；不给 = 模板编辑（触发器是工作流名字）。 */
  run?: { id: string; trigger(open: boolean): React.ReactNode }
}

export function WorkflowSwitcher(props: WorkflowSwitcherProps): React.JSX.Element {
  const { t, wf } = props
  const { state, catalog } = wf
  const inRun = props.run !== undefined
  /** 正开着的这张模板；在实例视图里没有「正开着的」。 */
  const current = inRun ? null : state.name
  const activeRun = props.run?.id ?? null
  /** 已落定的真实目标（工作流和实例互斥）。 */
  const committed: SwitchTarget | null =
    activeRun !== null
      ? { kind: 'run', id: activeRun }
      : current !== null
        ? { kind: 'workflow', name: current }
        : null
  /**
   * 刚点中、还没到的那一条（工作流与实例共用一个互斥目标）：行和底块先认它，不等图读完。
   * 读图要几百毫秒，这期间要是还停在旧的那行，看着就像没点中；到货、或者明确失败再交还给真状态。
   */
  const [pending, setPending] = useState<SwitchTarget | null>(null)
  const [open, setOpen] = useState(false)
  /** 用鼠标点过一行或指针进过下拉面板：移到列表外面就收（刚点开触发器还没进列表前不收，换图期间等换完再看）。 */
  const picked = useRef(false)
  const entered = useRef(false)
  /** 列表里那块选中底块：按下时直接把块挪过去，不等渲染（见 `motion/thumb.tsx` 的 `preview`）。 */
  const thumb = useRef<ListThumbHandle>(null)

  /** 画布正在换：这段时间里指针位置不作数（幕布见 motion/canvasSession.tsx）。 */
  const switching = useCanvasSwitching()
  /** 刚在按下时处理过的按钮：紧随其后的 click 不重复触发（键盘回车 / 程序化 click 的 detail 为 0，仍走 click）。 */
  const pressedTarget = useRef<EventTarget | null>(null)
  const consumePress = (event: React.MouseEvent): boolean => {
    const matched = event.detail > 0 && pressedTarget.current === event.currentTarget
    pressedTarget.current = null
    return matched
  }
  /** 排在帧队里的下一次切图：连点时立刻取消上一次，避免旧回调把底块拉回旧行或白读中间的大图。 */
  const queued = useRef<{ target: SwitchTarget; cancel: () => void } | null>(null)
  /** 上一次点选时间戳：判断是不是连点。 */
  const lastPickAt = useRef(0)
  /** 曾通过 `wf.cancelOpen()` 作废过当前在途读图：就算又点回同名工作流，也要重新发一次 `open`。 */
  const cancelledLoad = useRef(false)
  /** 当前 `pending` 工作流是否已进入过 `loading` 阶段（区分「还没开始读」和「读到 not_found 回到 idle」）。 */
  const sawLoading = useRef(false)
  /** 始终拿到最新的打开回调，避免延迟执行时读到旧闭包里的 `state.name`。 */
  const openCallbacks = useRef({
    workflow: props.onOpenWorkflow,
    run: props.onOpenRun,
  })
  openCallbacks.current = { workflow: props.onOpenWorkflow, run: props.onOpenRun }
  const cancelQueued = (): void => {
    queued.current?.cancel()
    queued.current = null
  }
  useEffect(() => () => cancelQueued(), [])

  /**
   * 选中一行：底块先挪过去（直接写样式），换图等两帧让底块先上合成器；
   * 连点或正加载大图时略多并一拍（{@link switchDeferMs}），并立刻作废在途读图，
   * 避免中间图把主线程卡死、把高亮条过渡吞掉或拉回旧行。
   */
  const selectTarget = (target: SwitchTarget): void => {
    const now = performance.now()
    const busy = pending !== null || switching || state.phase === 'loading'
    const delayMs = switchDeferMs({ now, lastPickAt: lastPickAt.current, busy })
    lastPickAt.current = now

    cancelQueued()
    if (
      state.phase === 'loading' &&
      !(target.kind === 'workflow' && target.name === state.name && !cancelledLoad.current)
    ) {
      wf.cancelOpen()
      cancelledLoad.current = true
    }

    const active = pending ?? committed
    if (sameSwitchTarget(target, active) && !cancelledLoad.current) {
      thumb.current?.settle()
      return
    }

    const cancel = scheduleDeferred(delayMs, () => {
      queued.current = null
      cancelledLoad.current = false
      sawLoading.current = false
      setPending(target)
      if (target.kind === 'workflow') openCallbacks.current.workflow(target.name)
      else openCallbacks.current.run(target.id)
    })
    queued.current = { target, cancel }
  }
  const openWorkflow = (name: string): void => selectTarget({ kind: 'workflow', name })
  const openRun = (id: string): void => selectTarget({ kind: 'run', id })
  /** 按下这一下：鼠标先把块挪过去；触屏收起下拉（默认行为还要用来滚列表）。 */
  const press = (event: React.PointerEvent): void => {
    if (event.pointerType === 'mouse') thumb.current?.preview(event.currentTarget)
    pressedTarget.current = event.currentTarget
    choose(event)
  }

  /** 顶栏上的名字正在改（只改正开着的这张）。 */
  const [renaming, setRenaming] = useState(false)
  /** 下拉里正有行内改名或删除确认卡开着：阻止失焦/移出收起。 */
  const [menuHold, setMenuHold] = useState(false)
  const menuHoldRef = useRef(false)
  menuHoldRef.current = menuHold
  /** 打开下拉那一刻各张的修改时间：开着时按它排（见 `holdTimes`），存盘、换图不让行在手底下挪。 */
  const [seenTimes, setSeenTimes] = useState<ReadonlyMap<string, number> | null>(null)
  /** 刚点过「从磁盘重新加载」：图标换成对勾、字换成「已重新加载」，一会儿换回来（同实例顶栏的「复制路径」）。 */
  const [reloaded, setReloaded] = useState(false)
  const reloadedTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(reloadedTimer.current), [])

  // 刚建好的工作流：直接进入改名，名字全选，敲字即覆盖。
  useEffect(() => {
    if (inRun || wf.fresh === null || wf.fresh !== state.name) return
    wf.clearFresh()
    setRenaming(true)
  }, [inRun, wf.fresh, state.name, wf.clearFresh])

  const close = useCallback((): void => {
    setOpen(false)
    picked.current = false
    entered.current = false
    setSeenTimes(null)
  }, [])
  const dismiss = close

  /**
   * 点中一行：用鼠标点的，下拉先留着，让人看到已经切过去，鼠标移出再收；键盘、触屏立刻收起。
   * 模板编辑和实例视图共用同一个顶栏，切过去下拉也还在。
   */
  const choose = useCallback(
    (event: React.MouseEvent): void => {
      const native = event.nativeEvent
      if ('pointerType' in native && native.pointerType === 'mouse') {
        /*
         * 只记在 ref 里：按下这一下要是改了状态，那次渲染（实例里右栏整块都可能跟着动）几十毫秒起步，
         * 底块的滑动排在它后面，就是"按下去没反应"。
         */
        picked.current = true
      } else close()
    },
    [close],
  )

  /**
   * 指针真的移出去了：鼠标进过下拉列表或点过其中一项才收。
   * 只在"指针确实不在触发器和浮层里"且不是原地缩框时调用（见 Popover 的 leaveTo）。
   */
  const leaveMaybe = (): void => {
    if (
      shouldCloseOnLeave({
        picked: picked.current,
        entered: entered.current,
        held: menuHoldRef.current,
      })
    ) {
      close()
    }
  }

  /** 选中底块认的目标：点下去就是它，工作流与实例互斥，不等真状态跟上来。 */
  const { workflow: shownWorkflow, run: shownRun } = shownSwitchTargets(pending, current, activeRun)
  useEffect(() => {
    if (pending?.kind === 'workflow' && state.phase === 'loading' && state.name === pending.name) {
      sawLoading.current = true
    }
    if (
      !shouldSettleSwitch({
        pending,
        hasQueued: queued.current !== null,
        inRun,
        activeRun,
        workflowName: state.name,
        workflowPhase: state.phase,
        sawLoading: sawLoading.current,
      })
    ) {
      return
    }
    // 按下时块已经挪过去了：换成了没换成，都让块按真选中落定（没换成就是摆回去）。
    thumb.current?.settle()
    setPending(null)
  }, [pending, inRun, activeRun, state.name, state.phase])

  return (
    <Popover
      keepMounted
      open={open}
      onClose={dismiss}
      hold={menuHold}
      onLeave={leaveMaybe}
      onFloatEnter={() => {
        entered.current = true
      }}
      onFloatLeave={leaveMaybe}
      frozen={switching}
      label={t('wf.pick')}
      className={shared.menu}
      trigger={
        renaming && !inRun && state.name !== null ? (
          <NameInput
            t={t}
            name={state.name}
            onCommit={(value) => wf.rename(state.name ?? '', value)}
            onDone={() => setRenaming(false)}
          />
        ) : (
          <button
            type="button"
            className={cx(css.switch, inRun && run.switchButton)}
            aria-expanded={open}
            aria-haspopup="dialog"
            data-testid={inRun ? 'wl-run-switcher' : 'wl-switcher'}
            onClick={() => {
              if (open) {
                close()
                return
              }
              picked.current = false
              entered.current = false
              setOpen(true)
              setSeenTimes(
                new Map((catalog?.workflows ?? []).map((entry) => [entry.name, entry.updatedAt])),
              )
              void wf.refreshCatalog()
              void props.runs.refresh()
              props.triggerMarks.refresh()
            }}
            onDoubleClick={() => {
              if (inRun || state.name === null) return
              close()
              setRenaming(true)
            }}
          >
            {props.run !== undefined ? (
              props.run.trigger(open)
            ) : (
              <>
                <span className={css.name}>
                  <SwapText text={state.name ?? t('wf.pick')} />
                </span>
                <span className={shared.chev} data-glide="">
                  <Icon name="chevronDown" size={14} />
                </span>
              </>
            )}
          </button>
        )
      }
    >
      <SwitcherMenu
        t={t}
        open={open}
        wf={wf}
        runs={props.runs}
        triggerMarks={props.triggerMarks}
        inRun={inRun}
        current={current}
        workflowName={state.name}
        seenTimes={seenTimes}
        shownWorkflow={shownWorkflow}
        shownRun={shownRun}
        thumbRef={thumb}
        press={press}
        consumePress={consumePress}
        choose={choose}
        openWorkflow={openWorkflow}
        openRun={openRun}
        reloaded={reloaded}
        onReload={(event) => {
          choose(event)
          if (inRun) props.onReloadRun()
          else wf.reload()
          setReloaded(true)
          window.clearTimeout(reloadedTimer.current)
          reloadedTimer.current = window.setTimeout(() => setReloaded(false), 1400)
        }}
        onNewWorkflow={(event) => {
          choose(event)
          props.onNewWorkflow()
        }}
        onHoldChange={setMenuHold}
      />
    </Popover>
  )
}

interface SwitcherMenuProps {
  t: T
  open: boolean
  wf: Workflow
  runs: Runs
  triggerMarks: WorkflowTriggerMarks
  inRun: boolean
  current: string | null
  workflowName: string | null
  seenTimes: ReadonlyMap<string, number> | null
  shownWorkflow: string | null
  shownRun: string | null
  thumbRef: React.RefObject<ListThumbHandle | null>
  press(event: React.PointerEvent): void
  consumePress(event: React.MouseEvent): boolean
  choose(event: React.MouseEvent): void
  openWorkflow(name: string): void
  openRun(id: string): void
  reloaded: boolean
  onReload(event: React.MouseEvent): void
  onNewWorkflow(event: React.MouseEvent): void
  onHoldChange(holding: boolean): void
}

/**
 * 下拉内部列表：`keepMounted` 常驻 DOM，但关着期间跳过过滤、分组排序与所有行的重渲染，
 * 避免轮询、编辑保存时在后台做无用功。
 */
const SwitcherMenu = memo(
  function SwitcherMenu(props: SwitcherMenuProps): React.JSX.Element {
    const {
      t,
      open,
      wf,
      inRun,
      current,
      workflowName,
      seenTimes,
      shownWorkflow,
      shownRun,
      press,
      consumePress,
      choose,
      openWorkflow,
      openRun,
      reloaded,
      onHoldChange,
    } = props
    const { catalog } = wf
    const [query, setQuery] = useState('')
    /** 实例那一组展开到全部（默认只露最近几个）。 */
    const [runsExpanded, setRunsExpanded] = useState(false)
    /** 下拉里正在改名的那一行（行的键：一张在几组里出现时只改点的那一行）。 */
    const [editing, setEditing] = useState<string | null>(null)
    /**
     * 改过名的行沿用旧名字当 React 的键（新名字 → 旧键）：行是同一个元素，改完原地换回文字、顺着新排位滑过去，
     * 不会被当成新挂上的一项重放「依次浮出」（那是名字一闪的来源）。
     */
    const rowKeys = useRef(new Map<string, string>())
    /** 删除确认卡指着哪一张、挂在哪一行（行的键）的删除按钮上；下拉不收。 */
    const [doomed, setDoomed] = useState<{ name: string; key: string } | null>(null)
    /** 右侧视图选项浮层开着（靠 `beside` 挂在下拉外面）：移过去选视图时不收起下拉。 */
    const [viewOpen, setViewOpen] = useState(false)
    const remove = useConfirm<HTMLButtonElement>()
    const scrollFade = useScrollFade()

    useEffect(() => {
      if (open) return
      setQuery('')
      setRunsExpanded(false)
      setEditing(null)
      setDoomed(null)
      setViewOpen(false)
      if (remove.open) remove.hide()
    }, [open, remove.open, remove.hide])

    const holding = editing !== null || remove.open || viewOpen
    useEffect(() => {
      onHoldChange(holding)
    }, [holding, onHoldChange])

    const workflows = useMemo(
      () => holdTimes(catalog?.workflows ?? [], seenTimes),
      [catalog?.workflows, seenTimes],
    )
    const needle = normalizeNeedle(query)
    const searching = needle !== ''
    const [view, changeView] = useListView(WORKFLOW_SWITCHER_VIEW)
    /** 按标签筛（多选）：只在这个下拉里，不记。 */
    const [tagFilter, setTagFilter] = useState<string[]>([])
    /** 收起的分组。 */
    const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
    const standard = useListDensity() === 'standard'
    const tagColors = catalog?.tagColors ?? {}
    const matched = useMemo(() => filterWorkflows(workflows, needle), [workflows, needle])
    const {
      catalog: tagUses,
      tags,
      arranged,
    } = useMemo(
      () => arrangeWorkflows(workflows, matched, view, tagFilter),
      [workflows, matched, view, tagFilter],
    )
    const rows = switchRows(arranged.groups, folded, rowKeys.current)
    const fold = (id: string): void => {
      setFolded((prev) => {
        const next = new Set(prev)
        if (!next.delete(id)) next.add(id)
        return next
      })
    }
    const now = Date.now()
    const viewFiltered = view.show !== 'all' || tags.length > 0
    /** 搜到了、但被筛选藏起来的工作流有几张（只在搜着的时候说）。 */
    const hiddenByFilter = searching ? matched.length - arranged.shown : 0
    const clearFilter = (): void => {
      changeView({ show: 'all' })
      setTagFilter([])
    }
    const matchedRuns = useMemo(
      () =>
        filterRuns(currentFirst(props.runs.list, props.runs.current), needle, (item) =>
          runSearchTexts(t, item),
        ),
      [props.runs.list, props.runs.current, needle, t],
    )
    const { shown: shownRuns, hidden: hiddenRuns } = visibleRuns(matchedRuns, {
      expanded: runsExpanded || searching,
      active: shownRun,
    })
    /** 实例多到要折叠；搜索时全部摊开，不折。 */
    const foldable = !searching && matchedRuns.length > RUNS_SHOWN + 1
    /** 本会话有实例：两组各带一个标题；一个实例都没有就只有工作流，不加标题。 */
    const grouped = props.runs.list.length > 0
    const flip = useResizeFlip()
    // 选中的是哪一项不在这里：换选中只挪底块（用上次量好的格子，见 motion/thumb.tsx），
    // 不重量——量一次要逼整页重排，大图上一百多毫秒，底块的移动就排在那之后了。
    const thumbLayout = [
      shownRuns.map((item) => item.id).join(','),
      rows.map((row) => row.key).join(','),
      standard ? 'standard' : 'compact',
    ].join('|')
    const doomedEntry = workflows.find((entry) => entry.name === doomed?.name)

    return (
      <>
        <HubSearch
          t={t}
          value={query}
          placeholder={t('wf.search')}
          testId="wl-search"
          autoFocus={open}
          deferFocus={open}
          flush
          onChange={setQuery}
        />
        {/* 实例与工作流共用一个滚动区：直接子项是平铺的（选中底块、滑动、依次浮出都按直接子项算）。 */}
        <div
          ref={scrollFade}
          className={cx(css.scroll, ui.scrollFade)}
          /*
           * 按在这里时不让浏览器把 `:active` 往祖先上传：宿主页面的样式里有一条 `:active` 规则，祖先一旦变成
           * `:active`，整页（400 张卡时一万七千多个元素）都要重算样式——一次按下就是 100ms 以上，
           * 排在底块动画前面，手感就没了。只挡鼠标且放行表单控件（行内改名框需要定位光标和拖选）。
           */
          onPointerDownCapture={(event) => {
            if (
              event.pointerType === 'mouse' &&
              !(
                event.target instanceof Element &&
                event.target.closest('input, textarea, select') !== null
              )
            ) {
              event.preventDefault()
            }
          }}
        >
          <div
            ref={flip}
            className={cx(css.listBody, ui.stagger)}
            data-density={standard ? 'standard' : 'compact'}
            data-testid="wl-switch-list"
          >
            <ListThumb
              ref={props.thumbRef}
              active={open}
              layout={thumbLayout}
              pick={`${shownWorkflow ?? ''}|${shownRun ?? ''}`}
              carry="switcher"
            />
            {grouped && shownRuns.length > 0 && (
              <p className={cx(ui.menuTitle, css.groupTitle)} data-testid="wl-run-head">
                {t(props.runs.scope === 'all' ? 'run.allSessions' : 'run.thisSession')}
                <span className={css.groupCount}>{matchedRuns.length}</span>
              </p>
            )}
            {shownRuns.map((item) => (
              <RunMenuRow
                key={item.id}
                t={t}
                item={item}
                active={item.id === shownRun}
                current={item.id === props.runs.current}
                needle={needle}
                standard={standard}
                onPress={(event) => {
                  if (event.button !== 0) return
                  press(event)
                  openRun(item.id)
                }}
                onOpen={(event) => {
                  if (consumePress(event)) return
                  choose(event)
                  openRun(item.id)
                }}
                {...(props.runs.scope === 'session'
                  ? { onBind: () => void props.runs.bind(item.id) }
                  : {})}
              />
            ))}
            {foldable && (
              <RunsMore
                t={t}
                hidden={hiddenRuns}
                expanded={runsExpanded}
                onToggle={() => setRunsExpanded(!runsExpanded)}
              />
            )}
            {workflows.length > 0 && (arranged.shown > 0 || viewFiltered) && (
              <div
                className={cx(ui.menuTitle, css.groupTitle, css.wfHead)}
                data-later={shownRuns.length > 0}
                data-testid="wl-wf-head"
              >
                {t('run.workflows')}
                <span className={css.groupCount}>{arranged.shown}</span>
                <span className={css.headTools}>
                  {viewFiltered && (
                    <FilterChip
                      t={t}
                      filter={{
                        label: filterLabel(t, view.show, tags),
                        count: arranged.shown,
                        testId: 'wl-switch-showing',
                        onClear: clearFilter,
                      }}
                    />
                  )}
                  <ViewMenu
                    t={t}
                    beside
                    onOpenChange={setViewOpen}
                    sections={workflowSections(t, view, arranged.counts, tagUses, tagColors, tags, {
                      onView: changeView,
                      onTag: (tag) => setTagFilter((list) => toggleTag(list, tag)),
                    })}
                    testId="wl-switch-view"
                  />
                </span>
              </div>
            )}
            {hiddenByFilter > 0 && (
              <p className={css.hiddenNote} data-testid="wl-switch-hidden">
                {t('wf.filterHidden').replace('{n}', String(hiddenByFilter))}
                <button type="button" className={css.hiddenClear} onClick={clearFilter}>
                  {t('hub.clearShow')}
                </button>
              </p>
            )}
            {arranged.shown === 0 &&
              hiddenByFilter === 0 &&
              shownRuns.length === 0 &&
              (workflows.length > 0 || grouped) && <p className={ui.menuEmpty}>{t('wf.none')}</p>}
            {rows.map((row) => {
              if (row.kind === 'head') {
                const id = groupId(row.group)
                return (
                  <GroupHead
                    key={row.key}
                    id={id}
                    face={workflowGroupFace(t, row.group, tagColors)}
                    count={row.group.entries.length}
                    closed={row.closed}
                    pinned={false}
                    testId="wl-switch-group"
                    onFold={() => fold(id)}
                  />
                )
              }
              const { entry } = row
              const face = workflowFace(t, entry, {
                sort: view.sort,
                standard,
                colors: tagColors,
                now,
              })
              return (
                <WorkflowRow
                  key={row.key}
                  t={t}
                  entry={entry}
                  active={row.first && entry.name === shownWorkflow}
                  editing={editing === row.key}
                  needle={needle}
                  sub={face.sub}
                  end={face.end}
                  mark={triggerMark(t, props.triggerMarks.marks.get(entry.name))}
                  busy={remove.open && doomed?.key === row.key}
                  deleteRef={doomed?.key === row.key ? remove.anchorRef : undefined}
                  onPress={(event) => {
                    if (event.button !== 0) return
                    press(event)
                    openWorkflow(entry.name)
                  }}
                  onOpen={(event) => {
                    if (consumePress(event)) return
                    choose(event)
                    openWorkflow(entry.name)
                  }}
                  onEdit={() => {
                    if (remove.open) remove.hide()
                    setEditing(row.key)
                  }}
                  onRename={async (value) => {
                    // 先记下再等：目录一更新这一行就要拿新名字渲染，那时键已经得是旧的。
                    const claimed = claimRowKey(
                      rowKeys.current,
                      workflows.map((w) => w.name),
                      entry.name,
                      value,
                    )
                    const ok = await wf.rename(entry.name, value)
                    if (!ok && claimed) forgetRowKey(rowKeys.current, value)
                    if (ok) setEditing(null)
                    return ok
                  }}
                  onCancelEdit={() => setEditing(null)}
                  onDelete={() => {
                    if (remove.open && doomed?.key === row.key) {
                      remove.hide()
                      return
                    }
                    setDoomed({ name: entry.name, key: row.key })
                    remove.show()
                  }}
                />
              )
            })}
          </div>
        </div>
        {doomedEntry !== undefined &&
          remove.render({
            t,
            title: t('wf.deleteTitle').replace('{name}', doomedEntry.name),
            desc: deleteDesc(t, doomedEntry, doomedEntry.name === current),
            confirmText: t('common.delete'),
            testId: 'wl-delete-confirm',
            onConfirm: () => void wf.remove(doomedEntry.name),
          })}

        <div className={ui.menuSep} />
        {(inRun || workflowName !== null) && (
          <button
            type="button"
            className={ui.menuItem}
            data-testid="wl-reload"
            onClick={props.onReload}
          >
            <SwapIcon name={reloaded ? 'check' : 'reload'} size={15} />
            <span className={ui.menuLabel}>
              <SwapText
                text={reloaded ? t('wf.reloaded') : t('wf.reload')}
                reserve={[t('wf.reloaded'), t('wf.reload')]}
              />
            </span>
          </button>
        )}
        <button
          type="button"
          className={ui.menuItem}
          data-testid="wl-new"
          onClick={props.onNewWorkflow}
        >
          <Icon name="plus" size={15} />
          <span className={ui.menuLabel}>{t('wf.new')}</span>
        </button>
      </>
    )
  },
  (prev, next) => !prev.open && !next.open,
)

/** 下拉里工作流那一段的一项：分组标题，或一行工作流。 */
type SwitchRow =
  | {
      kind: 'head'
      key: string
      group: ListGroup<WorkflowEntry, WorkflowGroupKey>
      closed: boolean
    }
  | { kind: 'row'; key: string; entry: WorkflowEntry; first: boolean }

/**
 * 按分组摊平成一项一项（选中底块、行的滑动都按列表的直接子项算，不能一组包一块）：收起的组只留标题。
 * 行的键沿用改名前的（`keys`，见 model/rowKeys.ts）；同一张第二次出现时键前面带上组，
 * `first` 只给第一次出现的那一行（选中底块落在它上面）。
 */
function switchRows(
  groups: readonly ListGroup<WorkflowEntry, WorkflowGroupKey>[],
  folded: ReadonlySet<string>,
  keys: RowKeys,
): SwitchRow[] {
  const names = [...new Set(groups.flatMap((group) => group.entries.map((entry) => entry.name)))]
  const seen = new Set<string>()
  const rows: SwitchRow[] = []
  for (const group of groups) {
    const id = groupId(group)
    const closed = group.by !== 'none' && folded.has(id)
    if (group.by !== 'none') rows.push({ kind: 'head', key: `group\n${id}`, group, closed })
    if (closed) continue
    for (const entry of group.entries) {
      const first = !seen.has(entry.name)
      seen.add(entry.name)
      const own = rowKey(keys, names, names.indexOf(entry.name))
      rows.push({ kind: 'row', key: first ? own : `${id}\n${own}`, entry, first })
    }
  }
  return rows
}

/** 实例那一组的尾巴：折叠时「显示全部 N 个」，展开后「收起」；箭头转个向（只动 transform）。 */
function RunsMore(props: {
  t: T
  hidden: number
  expanded: boolean
  onToggle(): void
}): React.JSX.Element {
  const { t } = props
  return (
    <button
      type="button"
      className={cx(ui.menuItem, css.more)}
      aria-expanded={props.expanded}
      data-testid="wl-run-more"
      onClick={props.onToggle}
    >
      <span>
        {props.expanded ? t('run.showLess') : t('run.showAll').replace('{n}', String(props.hidden))}
      </span>
      <span className={css.moreChev} data-opened={props.expanded}>
        <Icon name="chevronDown" size={13} />
      </span>
    </button>
  )
}

/** 顶栏上就地改正开着的这张的名字：回车或点开确认，Esc 取消。 */
function NameInput(props: {
  t: T
  name: string
  onCommit(value: string): Promise<boolean>
  onDone(): void
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const lineRef = useLineExit()
  /** Esc 之后输入框被卸掉时可能还会补一个 blur：那一下不算提交。 */
  const cancelled = useRef(false)

  useEffect(() => {
    ref.current?.select()
  }, [])

  const commit = (value: string): void => {
    if (cancelled.current) return
    void props.onCommit(value).then((ok) => {
      if (ok) props.onDone()
      else ref.current?.focus()
    })
  }

  const cancel = (): void => {
    cancelled.current = true
    props.onDone()
  }

  return (
    <span className={cx(ui.editRow, css.renameField)}>
      <span ref={lineRef} className={ui.lineField}>
        <input
          ref={ref}
          className={cx(ui.lineInput, css.rename)}
          defaultValue={props.name}
          aria-label={props.t('wf.rename')}
          data-testid="wl-rename"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing)
              commit(event.currentTarget.value)
            if (event.key === 'Escape') {
              event.stopPropagation()
              cancel()
            }
          }}
          onBlur={(event) => commit(event.currentTarget.value)}
        />
      </span>
      <EditActions
        t={props.t}
        onConfirm={() => commit(ref.current?.value ?? '')}
        onCancel={cancel}
      />
    </span>
  )
}

/**
 * 可取消的延迟执行：先可选等待 `delayMs`（连点合并窗口），再等两帧让底块提交给合成器后执行 `run`。
 * 返回取消函数，连点或卸载时立即清理所有计时器与帧回调。
 */
function scheduleDeferred(delayMs: number, run: () => void): () => void {
  let delayTimer = 0
  let frame1 = 0
  let frame2 = 0
  let taskTimer = 0
  let dead = false
  const afterFrames = (): void => {
    if (dead) return
    /*
     * 等两帧：一帧是「底块挪过去的那次提交」画出来，再一帧才轮到换图。
     * 只等一帧时，换图那次提交会和底块的提交挤进同一帧，底块的滑动要等整页重算完才开始动。
     */
    frame1 = window.requestAnimationFrame(() => {
      if (dead) return
      frame2 = window.requestAnimationFrame(() => {
        if (dead) return
        taskTimer = window.setTimeout(() => {
          if (!dead) run()
        }, 0)
      })
    })
  }
  if (delayMs > 0) delayTimer = window.setTimeout(afterFrames, delayMs)
  else afterFrames()
  return () => {
    dead = true
    window.clearTimeout(delayTimer)
    window.cancelAnimationFrame(frame1)
    window.cancelAnimationFrame(frame2)
    window.clearTimeout(taskTimer)
  }
}

/** 名字后面的小闪电；不用标是 `undefined`。 */
function triggerMark(t: T, mark: TriggerMark | undefined): React.ReactNode {
  return mark === undefined ? undefined : <WorkflowTriggerMark t={t} mark={mark} />
}
