/**
 * dsh-workflow-lite — 工作流中心一行里的整体状态：小标本身就是按钮，点开挑一个新状态，再二次确认。
 *
 * - 菜单列六种整体状态（和实例视图「整体」那一排同一套），每项一行名字、一行说明，当前的打勾；
 * - 挑了别的，菜单收起，确认卡挂在同一个小标上：「把实例状态改成『失败』？」，
 *   卡里一个「通知模型」开关（和实例视图草稿栏同一个）——这里**默认关**：在列表里顺手改状态，
 *   多半只是整理，不该打断正在跑的模型；打开时多一栏「给模型的说明」。
 * - 只改整体状态，不动各步骤；文件里的状态已经不是列表上看到的那个，保存会被拒（冲突），由调用方提示并刷新。
 *
 * 不记运行状态的实例、状态文件读不出来的实例不能在这里改（小标照旧，不是按钮）。
 * 实例视图顶栏也用它（`confirm={false}`）：挑好就改进草稿，不弹确认卡。
 * 工作流中心「运行实例」页右栏的状态条也用它，按钮里画状态条自己的样子（`children`，圆点 + 状态字），不画小标。
 *
 * 动效（都只动 transform / opacity）：菜单从小标那一角展开、各项依次浮出，收起时淡出；状态真的变了小标弹一下。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/HubRunStatus
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { RUN_STATUSES, type RunStatus } from '../../../shared/runState.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import ui from '../kit/ui.module.css'
import { FLOAT_EXIT_MS, useFloat } from '../kit/useFloat.tsx'
import { useRowSlide } from '../motion/exits.tsx'
import css from './hubRunStatus.module.css'
import { RUN_STATUS_TEXT, RunStatusBadge } from './RunStatusBadge.tsx'
import badge from './runStatus.module.css'

const MENU_W = 248

export function HubRunStatus(props: {
  t: T
  status: RunStatus
  /**
   * 默认挑好后二次确认才调用（工作流中心：直接存盘）。`false` = 挑好就调用、不弹确认卡
   * （实例视图顶栏：只是改进草稿，由底部草稿栏确认保存）。
   */
  confirm?: boolean
  /** 按钮里画什么；缺省是状态小标（状态变了弹一下）。给了就照画，换字的动效由调用方管。 */
  children?: React.ReactNode
  /** 按钮上再加的样式。 */
  className?: string
  onChange(to: RunStatus, options: { notify: boolean; note: string }): void
}): React.JSX.Element {
  const { t, status } = props
  const menu = useFloat<HTMLButtonElement>({
    openMs: 0,
    closeMs: 0,
    width: MENU_W,
    align: 'auto',
    exitMs: FLOAT_EXIT_MS,
    // 打开后焦点落在当前那一项上，上下键能接着挑。
    initialFocus: '[role="menuitemradio"][aria-checked="true"]',
  })
  const confirm = useConfirm<HTMLSpanElement>()
  const [target, setTarget] = useState<RunStatus | null>(null)
  const [notify, setNotify] = useState(false)
  const [note, setNote] = useState('')
  const notifyId = useId()
  const items = useRef<(HTMLButtonElement | null)[]>([])
  // 状态字换了长短：后面的小箭头滑过去，和外面被挤动的东西同一个节奏（不先跳到新位置压在别人身上）。
  const slide = useRowSlide()
  const anchorRef = menu.anchorRef
  const attach = useCallback(
    (button: HTMLButtonElement | null) => {
      anchorRef.current = button
      slide(button)
    },
    [anchorRef, slide],
  )
  const open = menu.state !== 'off'
  // 状态真的变了（改成功、或模型那边改了）小标弹一下；刚挂上时不弹。
  const [changes, setChanges] = useState(0)
  const shown = useRef(status)
  useEffect(() => {
    if (shown.current === status) return
    shown.current = status
    setChanges((n) => n + 1)
  }, [status])

  const pick = (to: RunStatus): void => {
    menu.setState('off')
    if (to === status) return
    if (props.confirm === false) {
      props.onChange(to, { notify: false, note: '' })
      return
    }
    setTarget(to)
    setNotify(false)
    setNote('')
    confirm.show()
  }

  return (
    <span ref={confirm.anchorRef} className={badge.state}>
      <button
        ref={attach}
        type="button"
        className={cx(css.statusButton, props.className)}
        aria-haspopup="menu"
        aria-expanded={open || confirm.open}
        aria-label={`${t('hub.setStatus')}：${t(RUN_STATUS_TEXT[status])}`}
        data-wl-tip={open || confirm.open ? undefined : t('hub.setStatus')}
        data-testid="wl-hub-status"
        onClick={() => {
          if (confirm.open) confirm.hide()
          menu.setState(open ? 'off' : 'pinned')
        }}
        onKeyDown={menu.onKeyDown}
      >
        {props.children ?? (
          <span key={changes} className={changes > 0 ? css.statusPop : undefined}>
            <RunStatusBadge t={t} status={status} />
          </span>
        )}
        <span className={css.statusCaret}>
          <Icon name="chevronDown" size={12} />
        </span>
      </button>
      {menu.render({
        className: cx(ui.confirmPop, css.statusMenu),
        role: 'menu',
        label: t('hub.setStatus'),
        testId: 'wl-hub-status-menu',
        children: RUN_STATUSES.map((value, index) => (
          <button
            key={value}
            ref={(element) => {
              items.current[index] = element
            }}
            type="button"
            role="menuitemradio"
            aria-checked={value === status}
            className={cx(ui.menuItem, css.statusItem)}
            data-run-status={value}
            data-value={value}
            data-testid="wl-hub-status-item"
            style={{ '--i': index } as React.CSSProperties}
            onClick={() => pick(value)}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
              if (step === 0) return
              event.preventDefault()
              const next = (index + step + RUN_STATUSES.length) % RUN_STATUSES.length
              items.current[next]?.focus()
            }}
          >
            <span className={badge.dot} />
            <span className={css.statusText}>
              <span className={css.statusName}>{t(RUN_STATUS_TEXT[value])}</span>
              <span className={css.statusHint}>{t(`run.hint.${value}` as LocaleKey)}</span>
            </span>
            {value === status && (
              <span className={css.statusCheck}>
                <Icon name="check" size={14} />
              </span>
            )}
          </button>
        )),
      })}
      {target !== null &&
        confirm.render({
          t,
          title: t('hub.setStatusTitle').replace('{to}', t(RUN_STATUS_TEXT[target])),
          desc: t('hub.setStatusDesc').replace('{from}', t(RUN_STATUS_TEXT[status])),
          confirmText: t('hub.setStatusConfirm'),
          danger: false,
          testId: 'wl-hub-status-confirm',
          onConfirm: () => props.onChange(target, { notify, note }),
          children: (
            <div className={css.statusOptions}>
              <label className={badge.notify} htmlFor={notifyId} data-wl-tip={t('run.notifyTip')}>
                <button
                  id={notifyId}
                  type="button"
                  role="switch"
                  aria-checked={notify}
                  className={ui.switch}
                  data-testid="wl-hub-status-notify"
                  onClick={() => setNotify((on) => !on)}
                >
                  <span className={ui.knob} />
                </button>
                {t('run.notify')}
              </label>
              {notify && (
                <input
                  className={cx(ui.input, css.statusNote)}
                  value={note}
                  placeholder={t('run.notePrompt')}
                  aria-label={t('run.notePrompt')}
                  data-testid="wl-hub-status-note"
                  onChange={(event) => setNote(event.currentTarget.value)}
                />
              )}
            </div>
          ),
        })}
    </span>
  )
}
