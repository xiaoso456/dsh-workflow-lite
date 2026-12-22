/**
 * dsh-workflow-lite — 工作流中心：放所有**跨工作流、跨会话**的东西。
 *
 * 标题栏和「工作流设置」同一种样子，几页的切换放在标题栏里：前五页是一组分段（按字宽排、带图标），
 * 「存储」「设置」用得少，是右边关闭旁的两个图标按钮（悬停有名字）：
 * 前四页左栏同一个样子（`list/`）：搜索框旁「视图选项」（分组、排序、筛选，记在本机浏览器里），
 * 分组标题可折叠、滚动时钉在顶上，一项可以出现在几组里。
 * - **运行实例**（`runs/HubRuns.tsx`）：所有会话的实例，左边按工作区 / 工作流 / 状态 / 会话分组，右边选中那个的全貌；
 *   查看、改整体状态、移到本会话、删除记录（状态文件另外问要不要一起删）；
 * - **工作流**（`workflows/HubWorkflows.tsx`）：全部工作流，按标签 / 触发 / 修改时间分组；每一行能打标签、就地改名、删除，
 *   标签的改名、删除在组标题上；选一张看它的标签和版本——存、切换、改说明、删除，不用先打开它；
 *   导出工作流包也在这一页；
 * - **触发**（`triggers/HubTriggers.tsx`）：所有工作流里的触发器——左栏分组、筛选和「全部暂停」，
 *   右栏选中那个的状态、概览、时间线、按触发方式的那一页和设置（铅笔打开和画布面板同一个对话框）；
 * - **记忆**（`HubMemories.tsx`）：记忆库里的每一条——按类型 / 使用 / 工作流分组；名称、描述、在用的工作流、文件和版本，删掉不用的；
 * - **发现**（`HubDiscover.tsx`）：加过的来源（源清单）和其中的工作流，导入、查看更新；「添加」是收来源和工作流的唯一入口
 *   （链接、本机文件、拖进来都行）；
 *   从来源更新的对话框（`UpdateDialog.tsx`）全中心一个，挂在这里，各页更新完照结果跟上；
 * - **存储**（`HubStorage.tsx`）：数据目录、各样东西的占用，清理已结束的实例与旧版本遗留文件；
 * - **设置**（`HubSettings.tsx`）：插件自己的几项设置（数据目录、步骤上限、自动保存等待……）。
 *
 * 换页时标题栏不动，内容区沿页签方向轻移交接。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/HubDialog
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { StepColor } from '../../../shared/appearance.ts'
import type { HostAccess } from '../../app/host.ts'
import type { SessionRow } from '../../app/sessions.ts'
import type { Runs } from '../../app/useRuns.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import {
  HUB_TRANSITION_MS,
  type HubPage,
  type HubTransition,
  hubSwitchDeferMs,
  isKeptHubPage,
  type KeptHubPage,
  pageActiveOf,
  recordVisitedPage,
  shouldMountSecondary,
  slotPhaseOf,
} from '../../model/hubSwitch.ts'
import type { PackScope } from '../../model/pack.ts'
import type { WorkflowLiteRpc } from '../../rpc.ts'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { Modal } from '../kit/Modal.tsx'
import overlay from '../kit/overlay.module.css'
import { Segmented } from '../kit/Segmented.tsx'
import ui from '../kit/ui.module.css'
import { FadeMark } from '../motion/marks.tsx'
import { tabDirection } from '../motion/paneTransition.ts'
import { REDUCED } from '../motion/shared.ts'
import { HubDiscover } from './discover/HubDiscover.tsx'
import { HubMemories } from './HubMemories.tsx'
import { HubSettings, type SettingsJump } from './HubSettings.tsx'
import { HubStorage } from './HubStorage.tsx'
import css from './hubDialog.module.css'
import { HubSlot } from './hubSlot.tsx'
import { UpdateDialog, type UpdateDone } from './remote/UpdateDialog.tsx'
import { HubRuns } from './runs/HubRuns.tsx'
import { HubTriggers } from './triggers/HubTriggers.tsx'
import { HubWorkflows } from './workflows/HubWorkflows.tsx'

const PAGES: readonly HubPage[] = [
  'runs',
  'workflows',
  'triggers',
  'memories',
  'discover',
  'storage',
  'settings',
]

/**
 * 分段里的五页（各带图标）、关闭旁边的两页（只有图标）。
 * 前五页各带一个颜色（页签上的图标一直是这个色，没选中时淡一些），扫一眼按颜色认页。
 * 实例绿（在跑、跑完），工作流是主色蓝，触发琥珀（各处的闪电同色），记忆青（和步骤库里的记忆卡同色），
 * 发现珊瑚；五色两两分得开。
 */
const MAIN: readonly { page: HubPage; label: LocaleKey; icon: IconName; tint: StepColor }[] = [
  { page: 'runs', label: 'hub.runs', icon: 'runs', tint: 'green' },
  { page: 'workflows', label: 'hub.wfPage', icon: 'hub', tint: 'blue' },
  { page: 'triggers', label: 'hub.trgPage', icon: 'bolt', tint: 'amber' },
  { page: 'memories', label: 'hub.memories', icon: 'memory', tint: 'teal' },
  { page: 'discover', label: 'hub.discover', icon: 'compass', tint: 'coral' },
]
const SIDE: readonly { page: HubPage; label: LocaleKey; icon: IconName }[] = [
  { page: 'storage', label: 'hub.storage', icon: 'storage' },
  { page: 'settings', label: 'hub.settings', icon: 'gear' },
]

/** 打开时停在哪一页：没给 `focus` 是「运行实例」。 */
const FOCUS_PAGE: Record<HubFocus['kind'] | 'none', HubPage> = {
  run: 'runs',
  workflow: 'workflows',
  export: 'workflows',
  trigger: 'triggers',
  settings: 'settings',
  none: 'runs',
}

/** 工作流中心打开时停在哪。 */
export type HubFocus =
  | { kind: 'run'; id: string }
  | { kind: 'workflow'; name: string }
  | { kind: 'export' }
  | { kind: 'trigger'; workflow: string; node: string }
  | { kind: 'settings'; jump?: SettingsJump }

export function HubDialog(props: {
  t: T
  rpc: WorkflowLiteRpc
  /** 记忆库、桌面能力（「记忆」页看文件用）。 */
  host: HostAccess
  session: string | undefined
  /** 宿主的会话列表（拿会话标题、本会话的工作区）；会话服务没接上时是空的。 */
  sessionRows: readonly SessionRow[]
  /** 会话服务接上了没有（没接上就不说"会话已不在"，只说"其他会话"）。 */
  sessionsReady: boolean
  runs: Runs
  /** 打开实例；给了 `node` 就选中那一步。 */
  onOpenRun(id: string, node?: string): void
  /** 跳到一个会话；跳不了回 `false`。 */
  onOpenSession(id: string): boolean
  /** 打开一个工作流、选中里面的一张卡片（「触发」页的「在画布上打开」）。 */
  onOpenCard(workflow: string, node: string): void
  /** 一句结果提示（改完实例状态之后）。 */
  onNotice(text: string, tone?: 'info' | 'error'): void
  /** 「工作流」页要的：编辑页正开着哪张、怎么把它的改动写下去 / 重新加载、怎么打开别的一张。 */
  workflows: {
    current: string | null
    /** 导入导出盘点 skill 时站在哪个会话、哪个工作区。 */
    scope: PackScope
    flush(): Promise<boolean>
    onReload(): void
    onOpen(name: string): void
    rename(from: string, to: string): Promise<boolean>
    remove(name: string): Promise<boolean>
    onChanged(): void
  }
  /** 打开时的页面和选中项。 */
  focus?: HubFocus
  onClose(): void
}): React.JSX.Element {
  const { t, runs } = props
  const initialPage = FOCUS_PAGE[props.focus?.kind ?? 'none']
  /** 顶栏分段与右侧图标按钮的即时选中页：点下去当帧就更新，滑块立刻上合成器。 */
  const [activePage, setActivePage] = useState<HubPage>(initialPage)
  /** 下方内容区正在展示的页：落后顶栏一帧（连切冷页签时短暂合并），绝不堵住按下响应。 */
  const [shownPage, setShownPage] = useState<HubPage>(initialPage)
  /** 已经访问过的主页签：首次挂载后留在隐藏槽位里，再切回来零重建、保留筛选与滚动位置。 */
  const [visited, setVisited] = useState<ReadonlySet<KeptHubPage>>(() =>
    isKeptHubPage(initialPage) ? new Set<KeptHubPage>([initialPage]) : new Set<KeptHubPage>(),
  )
  /** 「设置」页打开后滚到哪一组：从链接进来时给，自己点顶栏的齿轮不给。 */
  const [jump, setJump] = useState<SettingsJump | undefined>(
    props.focus?.kind === 'settings' ? props.focus.jump : undefined,
  )
  /** 「发现」页点了「已导入」：到「工作流」页选中它（`seq` 每次加一）。 */
  const [reveal, setReveal] = useState<{ name: string; seq: number } | null>(null)
  /** 正开着更新对话框的那张（各页都从这里打开，全中心只有一个对话框）。 */
  const [updating, setUpdating] = useState<string | null>(null)
  /** 最近一次从来源更新的结果：各页据此刷新。 */
  const [updated, setUpdated] = useState<UpdateDone | null>(null)
  /** 正在进行中的两层交接（旧页退场 + 新页进场）；结束后清空，旧页切回隐藏态。 */
  const [transition, setTransition] = useState<HubTransition | null>(null)
  const shownPageRef = useRef(shownPage)
  shownPageRef.current = shownPage
  const visitedRef = useRef(visited)
  visitedRef.current = visited
  const lastPickAt = useRef(0)
  const transitionSeq = useRef(0)
  const settleTimer = useRef(0)
  const queued = useRef<(() => void) | null>(null)
  const cancelQueued = (): void => {
    queued.current?.()
    queued.current = null
  }
  const clearSettle = (): void => {
    if (settleTimer.current !== 0) {
      window.clearTimeout(settleTimer.current)
      settleTimer.current = 0
    }
  }
  useEffect(
    () => () => {
      cancelQueued()
      clearSettle()
    },
    [],
  )

  const turnRef = useRef<(next: HubPage, to?: SettingsJump) => void>(() => {})
  const turn = useCallback((next: HubPage, to?: SettingsJump): void => {
    const now = performance.now()
    const delayMs = hubSwitchDeferMs({
      now,
      lastPickAt: lastPickAt.current,
      visited: isKeptHubPage(next) && visitedRef.current.has(next),
    })
    lastPickAt.current = now
    cancelQueued()
    setActivePage(next)
    if (next === shownPageRef.current && to === undefined) return
    queued.current = scheduleTabCommit(delayMs, () => {
      queued.current = null
      const from = shownPageRef.current
      if (from === next && to === undefined) return
      const step = tabDirection(PAGES, from, next)
      clearSettle()
      if (step !== null && step !== 0 && REDUCED?.matches !== true) {
        const seq = ++transitionSeq.current
        const dir = step > 0 ? 'forward' : 'backward'
        const cold = !isKeptHubPage(next) || !visitedRef.current.has(next)
        setTransition({ from, to: next, dir, seq, cold })
        settleTimer.current = window.setTimeout(() => {
          settleTimer.current = 0
          setTransition((current) => (current?.seq === seq ? null : current))
        }, HUB_TRANSITION_MS + 20)
      } else {
        setTransition(null)
      }
      setShownPage(next)
      setJump(to)
      setVisited((prev) => recordVisitedPage(prev, next))
    })
  }, [])
  turnRef.current = turn

  // 稳定传给各主页面的回调，避免顶栏切页（activePage）或过渡收尾（setTransition(null)）触发整页重绘。
  const propsRef = useRef(props)
  propsRef.current = props
  const openRunAndClose = useCallback((id: string, node?: string): void => {
    propsRef.current.onOpenRun(id, node)
    propsRef.current.onClose()
  }, [])
  const openWorkflowAndClose = useCallback((name: string): void => {
    propsRef.current.workflows.onOpen(name)
    propsRef.current.onClose()
  }, [])
  const openCardAndClose = useCallback((workflow: string, node: string): void => {
    propsRef.current.onOpenCard(workflow, node)
    propsRef.current.onClose()
  }, [])
  const openSessionAndClose = useCallback((id: string): boolean => {
    if (!propsRef.current.onOpenSession(id)) return false
    propsRef.current.onClose()
    return true
  }, [])
  const openTriggerSettings = useCallback((): void => {
    turnRef.current('settings', 'trigger')
  }, [])
  const openUpdate = useCallback((name: string): void => setUpdating(name), [])
  const openDiscover = useCallback((): void => {
    turnRef.current('discover')
  }, [])
  const showWorkflow = useCallback((name: string): void => {
    setReveal((previous) => ({ name, seq: (previous?.seq ?? 0) + 1 }))
    turnRef.current('workflows')
  }, [])

  const runsActive = pageActiveOf('runs', shownPage, transition)
  const workflowsActive = pageActiveOf('workflows', shownPage, transition)
  const triggersActive = pageActiveOf('triggers', shownPage, transition)
  const memoriesActive = pageActiveOf('memories', shownPage, transition)
  const discoverActive = pageActiveOf('discover', shownPage, transition)

  const runsNode = useMemo(
    () => (
      <HubRuns
        t={t}
        rpc={props.rpc}
        session={props.session}
        sessionRows={props.sessionRows}
        sessionsReady={props.sessionsReady}
        runs={runs}
        active={runsActive}
        start={props.focus?.kind === 'run' ? props.focus.id : undefined}
        onNotice={props.onNotice}
        onOpenRun={openRunAndClose}
      />
    ),
    [
      t,
      props.rpc,
      props.session,
      props.sessionRows,
      props.sessionsReady,
      runs,
      runsActive,
      props.focus,
      props.onNotice,
      openRunAndClose,
    ],
  )
  const workflowsNode = useMemo(
    () => (
      <HubWorkflows
        t={t}
        rpc={props.rpc}
        {...props.workflows}
        active={workflowsActive}
        start={props.focus?.kind === 'workflow' ? props.focus.name : undefined}
        startExport={props.focus?.kind === 'export'}
        reveal={reveal}
        onUpdate={openUpdate}
        onDiscover={openDiscover}
        updated={updated}
        onNotice={props.onNotice}
        onOpen={openWorkflowAndClose}
      />
    ),
    [
      t,
      props.rpc,
      props.workflows,
      props.host,
      workflowsActive,
      props.focus,
      reveal,
      openUpdate,
      openDiscover,
      updated,
      props.onNotice,
      openWorkflowAndClose,
    ],
  )
  const triggersNode = useMemo(
    () => (
      <HubTriggers
        t={t}
        rpc={props.rpc}
        active={triggersActive}
        {...(props.focus?.kind === 'trigger'
          ? { start: { workflow: props.focus.workflow, node: props.focus.node } }
          : {})}
        flush={props.workflows.flush}
        current={props.workflows.current}
        onReload={props.workflows.onReload}
        onChanged={props.workflows.onChanged}
        session={props.session}
        cwd={props.workflows.scope.cwd}
        sessionRows={props.sessionRows}
        onNotice={props.onNotice}
        onOpenWorkflow={openWorkflowAndClose}
        onSettings={openTriggerSettings}
        onOpenCard={openCardAndClose}
        onOpenRun={openRunAndClose}
        onOpenSession={openSessionAndClose}
      />
    ),
    [
      t,
      props.rpc,
      triggersActive,
      props.focus,
      props.workflows.flush,
      props.workflows.current,
      props.workflows.onReload,
      props.workflows.onChanged,
      props.workflows.scope.cwd,
      props.session,
      props.sessionRows,
      props.onNotice,
      openWorkflowAndClose,
      openTriggerSettings,
      openCardAndClose,
      openRunAndClose,
      openSessionAndClose,
    ],
  )
  const memoriesNode = useMemo(
    () => (
      <HubMemories
        t={t}
        rpc={props.rpc}
        store={props.host.memories}
        desktop={props.host.desktop}
        active={memoriesActive}
        onNotice={props.onNotice}
        onOpen={openWorkflowAndClose}
      />
    ),
    [
      t,
      props.rpc,
      props.host.memories,
      props.host.desktop,
      memoriesActive,
      props.onNotice,
      openWorkflowAndClose,
    ],
  )
  const discoverNode = useMemo(
    () => (
      <HubDiscover
        t={t}
        rpc={props.rpc}
        host={props.host}
        active={discoverActive}
        scope={props.workflows.scope}
        current={props.workflows.current}
        flush={props.workflows.flush}
        onReload={props.workflows.onReload}
        onChanged={props.workflows.onChanged}
        onShow={showWorkflow}
        onUpdate={openUpdate}
        updated={updated}
        onNotice={props.onNotice}
      />
    ),
    [
      t,
      props.rpc,
      props.host,
      discoverActive,
      props.workflows.scope,
      props.workflows.current,
      props.workflows.flush,
      props.workflows.onReload,
      props.workflows.onChanged,
      showWorkflow,
      openUpdate,
      updated,
      props.onNotice,
    ],
  )

  const dir = transition?.dir
  const phaseOf = (page: HubPage) => slotPhaseOf(page, shownPage, transition)
  return (
    <Modal label={t('hub.title')} onDismiss={props.onClose} className={css.dialog} testId="wl-hub">
      <header
        className={css.head}
        /* 挡住顶栏按钮鼠标按下时 `:active` 沿祖先上传到宿主页面，避免触发整页样式重算。 */
        onPointerDownCapture={(event) => {
          if (event.pointerType === 'mouse') event.preventDefault()
        }}
      >
        <span className={overlay.sheetIcon}>
          <Icon name="hub" size={16} />
        </span>
        <div className={overlay.sheetTitles}>
          <p className={overlay.sheetTitle}>{t('hub.title')}</p>
          <p className={overlay.sheetSub}>{t('hub.sub')}</p>
        </div>
        <div className={css.tabs}>
          {/* 在「存储」「设置」页时分段里没有选中的，滑块原地淡掉。 */}
          <Segmented<HubPage>
            label={t('hub.title')}
            value={activePage}
            onChange={turn}
            testId="wl-hub"
            fit
            options={MAIN.map((item) => ({
              value: item.page,
              label: t(item.label),
              icon: item.icon,
              tint: `var(--wl-c-${item.tint})`,
            }))}
          />
        </div>
        <span className={css.divider} aria-hidden="true" />
        <div className={css.tools}>
          {SIDE.map((item) => (
            <button
              key={item.page}
              type="button"
              className={cx(ui.btn, ui.icon, ui.small, css.sidePage)}
              aria-pressed={activePage === item.page}
              aria-label={t(item.label)}
              data-wl-tip={t(item.label)}
              data-testid={`wl-hub-${item.page}`}
              onClick={() => turn(item.page)}
            >
              <FadeMark on={activePage === item.page}>
                <Icon name={item.icon} size={15} />
              </FadeMark>
            </button>
          ))}
          <button
            type="button"
            className={cx(ui.btn, ui.icon, ui.small)}
            aria-label={t('common.close')}
            onClick={props.onClose}
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      </header>
      <div className={css.pane}>
        {visited.has('runs') && (
          <HubSlot page="runs" phase={phaseOf('runs')} dir={dir}>
            {runsNode}
          </HubSlot>
        )}
        {visited.has('workflows') && (
          <HubSlot page="workflows" phase={phaseOf('workflows')} dir={dir}>
            {workflowsNode}
          </HubSlot>
        )}
        {visited.has('triggers') && (
          <HubSlot page="triggers" phase={phaseOf('triggers')} dir={dir}>
            {triggersNode}
          </HubSlot>
        )}
        {visited.has('memories') && (
          <HubSlot page="memories" phase={phaseOf('memories')} dir={dir}>
            {memoriesNode}
          </HubSlot>
        )}
        {visited.has('discover') && (
          <HubSlot page="discover" phase={phaseOf('discover')} dir={dir}>
            {discoverNode}
          </HubSlot>
        )}
        {shouldMountSecondary('storage', shownPage, transition) && (
          <HubSlot page="storage" phase={phaseOf('storage')} dir={dir}>
            <HubStorage t={t} rpc={props.rpc} onChanged={runs.refresh} />
          </HubSlot>
        )}
        {shouldMountSecondary('settings', shownPage, transition) && (
          <HubSlot page="settings" phase={phaseOf('settings')} dir={dir}>
            <HubSettings
              t={t}
              rpc={props.rpc}
              {...(jump === undefined ? {} : { jump })}
              onSaved={props.workflows.onChanged}
            />
          </HubSlot>
        )}
      </div>
      {updating !== null && (
        <UpdateDialog
          t={t}
          rpc={props.rpc}
          workflow={updating}
          scope={props.workflows.scope}
          current={props.workflows.current}
          flush={props.workflows.flush}
          onClose={() => setUpdating(null)}
          onDone={(name, text, reload) => {
            setUpdating(null)
            setUpdated((previous) => ({ workflow: name, text, seq: (previous?.seq ?? 0) + 1 }))
            if (reload) props.workflows.onReload()
            props.workflows.onChanged()
          }}
        />
      )}
    </Modal>
  )
}

/** 先让顶栏滑块画出一帧（连切冷页签时再并一小段），随后切换下方内容区。 */
function scheduleTabCommit(delayMs: number, run: () => void): () => void {
  let frame = 0
  let timer = 0
  const commit = (): void => {
    frame = requestAnimationFrame(() => {
      frame = 0
      run()
    })
  }
  if (delayMs > 0) {
    timer = window.setTimeout(() => {
      timer = 0
      commit()
    }, delayMs)
  } else {
    commit()
  }
  return () => {
    if (timer !== 0) window.clearTimeout(timer)
    if (frame !== 0) cancelAnimationFrame(frame)
  }
}
