/**
 * dsh-workflow-lite — 顶栏右端的「预览 / 执行」组。
 *
 * 左边是预览计划（只留图标）；右边是执行，样子和实例下拉的触发器一样（平时不着色，悬停才亮）：
 * 「▶ 执行」缺省在同一工作区**新建一个会话**执行；旁边的小箭头打开选择：第一项就是新建会话，
 * 下面可以搜同一工作区的会话、挑一个执行。
 * 执行 = 用模板现在的样子建一个实例，往那个会话发一句话，然后跳过去看它跑。
 * 工作流设了新建会话用的模型、预设时，「新建会话」下面一行写出来，搜索框下面说一句：挑现成的会话时不换它的。
 *
 * 在 DSH 左侧边栏打开的页面里没有会话：选择的最上面多一行「工作区」，新建会话建在那里、下面只列那里的会话；
 * 这张工作流还没选过工作区时，点「▶ 执行」先打开选择，不替人猜。「其他文件夹…」在主机上另选一个文件夹。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/Launch
 */

import { useMemo, useState } from 'react'
import { hasSessionChoice } from '../../../shared/sessionChoice.ts'
import type { SessionChoice } from '../../../shared/types.ts'
import type { HostAgentsResponse } from '../../../shared/wire/host.ts'
import { useAgentCatalog } from '../../app/agents.ts'
import type { HostAccess } from '../../app/host.ts'
import type { WorkspaceChoice } from '../../app/runWorkspace.ts'
import { pickable, type SessionRow, sameDir } from '../../app/sessions.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { folderName } from '../../model/hostPath.ts'
import { choiceSummary } from '../../model/sessionChoice.ts'
import { shortTime } from '../../model/time.ts'
import shared from '../chrome/topbar.module.css'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import { Select, type SelectOption } from '../kit/Select.tsx'
import ui from '../kit/ui.module.css'
import { SwapIcon } from '../motion/swapText.tsx'
import { HostPicker } from '../resources/HostPicker.tsx'
import css from './launch.module.css'

export interface LaunchProps {
  t: T
  /** 图是空的：预览、执行都不能点。 */
  empty: boolean
  /** 执行为什么不能点（`null` = 能点）。 */
  blocked: LocaleKey | null
  /** 正在建实例 / 发消息。 */
  starting: boolean
  /** 这个 tab 所在的会话。 */
  session: string | undefined
  rows: readonly SessionRow[]
  /** 能在同一工作区新建会话（缺省的执行方式）；不能时主按钮退回本会话。 */
  canCreate: boolean
  /** 新建会话时用的预设、模型（画布上这张工作流的设置）；没设是空的。 */
  newChoice: SessionChoice
  /** 读 DSH 里的预设、模型清单（写名字用；打开选择、又设了东西时才读）。 */
  agents(): Promise<HostAgentsResponse>
  onPreview(): void
  /** `null` = 新建会话执行。 */
  onRun(session: string | null): void
  /** 侧边栏页面：在哪个工作区执行由人选（会话里不给，就是本会话的工作区）。 */
  workspace?: LaunchWorkspace
}

export interface LaunchWorkspace {
  /** 选的工作区；这张工作流还没选过是 `undefined`。 */
  value: string | undefined
  choices: readonly WorkspaceChoice[]
  onChange(path: string): void
  /** 「其他文件夹…」翻主机目录用。 */
  host: HostAccess
}

/** 「其他文件夹…」那一项的值（路径不会以冒号开头）。 */
const PICK = ':pick'

export function Launch(props: LaunchProps): React.JSX.Element {
  const { t } = props
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const close = (): void => {
    setOpen(false)
    setQuery('')
  }
  /** 正在主机上挑「其他文件夹」。 */
  const [picking, setPicking] = useState(false)
  const where = props.workspace
  /** 侧边栏页面里这张工作流还没选过工作区。 */
  const needWorkspace = where !== undefined && where.value === undefined
  const choices = useMemo(
    () => (needWorkspace ? [] : pickable(props.rows, props.session, where?.value)),
    [needWorkspace, props.rows, props.session, where?.value],
  )
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle === ''
      ? choices
      : choices.filter((row) => row.title.toLowerCase().includes(needle))
  }, [choices, query])
  const runTip =
    props.blocked !== null
      ? t(props.blocked)
      : where !== undefined
        ? where.value === undefined
          ? t('launch.pickWorkspace')
          : t('launch.runIn').replace('{name}', folderName(where.value))
        : props.canCreate
          ? t('launch.runNew')
          : t('launch.runHere')
  const runDisabled = props.empty || props.blocked !== null || props.starting
  const chosen = hasSessionChoice(props.newChoice)
  const catalog = useAgentCatalog(open && chosen ? props.agents : undefined)
  const summary = chosen ? choiceSummary(t, catalog, props.newChoice) : ''
  const run = (target: string | null): void => {
    close()
    props.onRun(target)
  }

  return (
    <div className={cx(ui.panel, shared.pill)} data-testid="wl-launch">
      <button
        type="button"
        className={cx(ui.btn, ui.icon)}
        data-wl-tip={t('tool.preview')}
        aria-label={t('tool.preview')}
        data-testid="wl-preview"
        disabled={props.empty}
        onClick={props.onPreview}
      >
        <Icon name="eye" size={16} />
      </button>
      <span className={ui.divider} />
      <Popover
        open={open}
        onClose={close}
        align="end"
        label={t('launch.pick')}
        className={css.picker}
        trigger={
          <div className={css.run} data-disabled={runDisabled} data-opened={open}>
            <button
              type="button"
              className={css.runMain}
              data-wl-tip={runTip}
              aria-label={runTip}
              data-testid="wl-run-start"
              data-busy={props.starting}
              // 不能点时也要看得到原因：灰掉但保留悬停提示。
              aria-disabled={runDisabled}
              onClick={() => {
                if (runDisabled) return
                if (needWorkspace) setOpen(true)
                else if (props.canCreate) run(null)
                else if (props.session !== undefined) run(props.session)
              }}
            >
              <SwapIcon name={props.starting ? 'reload' : 'play'} size={13} />
              <span className={css.runText}>{t('launch.run')}</span>
            </button>
            <button
              type="button"
              className={css.runMore}
              data-wl-tip={t('launch.pick')}
              aria-label={t('launch.pick')}
              aria-expanded={open}
              aria-haspopup="dialog"
              data-testid="wl-run-more"
              aria-disabled={runDisabled}
              onClick={() => {
                if (runDisabled) return
                if (open) close()
                else setOpen(true)
              }}
            >
              <Icon name="chevronDown" size={14} />
            </button>
          </div>
        }
      >
        {where !== undefined && (
          <div className={css.where}>
            <span className={css.whereLabel}>{t('launch.workspace')}</span>
            <Select<string>
              t={t}
              search
              className={css.whereSelect}
              label={t('launch.workspace')}
              value={where.value ?? ''}
              placeholder={t('launch.workspaceNone')}
              options={workspaceOptions(t, where)}
              testId="wl-run-workspace"
              onChange={(value) => {
                if (value !== PICK) {
                  where.onChange(value)
                  return
                }
                close()
                setPicking(true)
              }}
            />
          </div>
        )}
        {props.canCreate && (
          <button
            type="button"
            className={cx(ui.menuItem, css.newSession)}
            data-testid="wl-run-new"
            disabled={needWorkspace}
            onClick={() => run(null)}
          >
            <Icon name="plus" size={15} />
            <span className={css.newText}>
              <span className={ui.menuLabel}>{t('launch.newSession')}</span>
              {summary !== '' && (
                <span className={css.newChoice} data-testid="wl-run-new-choice">
                  {summary}
                </span>
              )}
            </span>
            <span className={ui.menuMeta}>{t('launch.default')}</span>
          </button>
        )}
        <div className={ui.menuSearch}>
          <Icon name="search" size={14} />
          <input
            className={ui.menuSearchInput}
            value={query}
            placeholder={t(where === undefined ? 'launch.search' : 'launch.searchIn')}
            aria-label={t(where === undefined ? 'launch.search' : 'launch.searchIn')}
            disabled={needWorkspace}
            data-testid="wl-run-search"
            // biome-ignore lint/a11y/noAutofocus: 打开就是为了找一个会话
            autoFocus
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        {chosen && <p className={css.keepNote}>{t('session.launchNote')}</p>}
        <div className={css.list} role="listbox" aria-label={t('launch.pick')}>
          {filtered.length === 0 && (
            <p className={ui.menuEmpty}>
              {t(
                needWorkspace
                  ? 'launch.workspaceFirst'
                  : where === undefined
                    ? 'launch.none'
                    : 'launch.noneIn',
              )}
            </p>
          )}
          {filtered.map((row) => (
            <button
              key={row.id}
              type="button"
              role="option"
              aria-selected={row.id === props.session}
              className={ui.menuItem}
              data-value={row.id}
              data-testid="wl-run-session"
              onClick={() => run(row.id)}
            >
              <span className={css.sessionDot} data-running={row.running} />
              <span className={ui.menuLabel}>{row.title}</span>
              <span className={ui.menuMeta}>
                {row.id === props.session
                  ? t('launch.here')
                  : row.running
                    ? t('launch.running')
                    : shortTime(row.updatedAt)}
              </span>
            </button>
          ))}
        </div>
      </Popover>
      {picking && where !== undefined && (
        <HostPicker
          t={t}
          host={where.host}
          mode="folder"
          single
          {...(where.value === undefined ? {} : { start: where.value })}
          onPick={(paths) => {
            setPicking(false)
            const path = paths[0]
            if (path === undefined) return
            where.onChange(path)
            setOpen(true)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

/** 「工作区」下拉的项：最近有动静的工作区（名字 + 路径 + 时间）；另选过的文件夹不在其中时排最前；末尾是「其他文件夹…」。 */
function workspaceOptions(t: T, where: LaunchWorkspace): SelectOption<string>[] {
  const value = where.value
  // 记着的路径和会话里的写法（大小写、斜杠）可能不一样：认作同一个文件夹时用记着的那个写法，选中项才对得上。
  const options: SelectOption<string>[] = where.choices.map((choice) => ({
    value: sameDir(choice.path, value) && value !== undefined ? value : choice.path,
    label: choice.name,
    desc: choice.path,
    meta: shortTime(choice.updatedAt),
  }))
  if (value !== undefined && !options.some((option) => option.value === value)) {
    options.unshift({ value, label: folderName(value), desc: value })
  }
  options.push({ value: PICK, label: t('launch.workspaceOther') })
  return options
}
