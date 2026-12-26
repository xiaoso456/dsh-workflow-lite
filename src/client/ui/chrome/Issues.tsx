/**
 * dsh-workflow-lite — 顶栏的检查结果：一个小牌子（没有问题 / x 个问题），点开列出每一条，点一条定位到那个节点。
 * 模板编辑和实例视图共用（两边是同一套规则，见 `shared/validate.ts`）。
 * 模板编辑时清单顶上多一行：问题数 + 「交给模型修」（在本工作区新建一个会话，把这些问题发过去，让模型改图）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/Issues
 */

import { useMemo, useState } from 'react'
import type { ValidationProblem } from '../../../shared/types.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { countedIssues, LEVEL_TEXT, sortedIssues } from '../../model/issueList.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { SwapIcon, SwapText } from '../motion/swapText.tsx'
import css from './issues.module.css'

/** 「交给模型修」：能不能点、正在发、点了做什么。 */
export interface IssueFix {
  /** 为什么不能点（`null` = 能点）。 */
  blocked: LocaleKey | null
  busy: boolean
  onFix(): void
}

export function Issues(props: {
  t: T
  problems: readonly ValidationProblem[]
  /** 没有问题时那句说明。 */
  noneBody?: LocaleKey
  /** 给了就在清单顶上放「交给模型修」（有算进徽标的问题时）。 */
  fix?: IssueFix
  onLocate(nodeId: string): void
}): React.JSX.Element {
  const { t, problems, fix } = props
  const [open, setOpen] = useState(false)
  const sorted = useMemo(() => sortedIssues(problems), [problems])
  const errors = problems.filter((p) => p.level === 'save' || p.level === 'compile').length
  const counted = countedIssues(problems).length
  const warnings = counted - errors
  const countText = `${counted} ${t('issues.unit')}`
  const fixOff = fix !== undefined && (fix.blocked !== null || fix.busy)
  const tone = errors > 0 ? 'error' : warnings > 0 ? 'warn' : 'ok'
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      align="end"
      label={t('issues.title')}
      className={css.issues}
      trigger={
        <button
          type="button"
          className={cx(ui.btn, css.issueChip)}
          data-tone={tone}
          data-testid="wl-issues"
          data-wl-tip={counted === 0 ? t('issues.none') : undefined}
          aria-label={counted === 0 ? t('issues.none') : countText}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <SwapIcon name={tone === 'ok' ? 'check' : 'alert'} size={15} />
          <span className={css.chipText}>
            <SwapText text={counted === 0 ? t('issues.none') : countText} />
          </span>
        </button>
      }
    >
      {sorted.length === 0 ? (
        <div className={css.allGood}>
          <span className={css.allGoodIcon}>
            <Icon name="check" size={18} />
          </span>
          <p className={css.allGoodTitle}>{t('issues.none')}</p>
          <p className={css.allGoodBody}>{t(props.noneBody ?? 'issues.noneBody')}</p>
        </div>
      ) : (
        <>
          {fix !== undefined && counted > 0 && (
            <div className={css.head}>
              <span className={css.headCount}>{countText}</span>
              <button
                type="button"
                className={cx(ui.btn, ui.small, css.fix)}
                data-wl-tip={fix.blocked === null ? t('issues.fixTip') : t(fix.blocked)}
                data-testid="wl-issues-fix"
                data-busy={fix.busy || undefined}
                // 不能点时也要看得到原因：灰掉但保留悬停提示。
                aria-disabled={fixOff}
                onClick={() => {
                  if (fixOff) return
                  setOpen(false)
                  fix.onFix()
                }}
              >
                <SwapIcon name={fix.busy ? 'reload' : 'bot'} size={14} />
                {t('issues.fix')}
              </button>
            </div>
          )}
          <div className={css.issueList} data-testid="wl-issue-list">
            {sorted.map((problem) => {
              const node = problem.node
              return (
                <button
                  // 级别 + 归属 + 原文：同一条问题不会在同一个位置报两遍。
                  key={`${problem.code}:${node ?? ''}:${problem.edge ?? ''}:${problem.message}`}
                  type="button"
                  className={css.issue}
                  disabled={node === undefined}
                  onClick={() => {
                    if (node === undefined) return
                    setOpen(false)
                    props.onLocate(node)
                  }}
                >
                  <span className={css.issueLevel} data-level={problem.level}>
                    {t(LEVEL_TEXT[problem.level])}
                  </span>
                  <span className={css.issueText}>{problem.message}</span>
                </button>
              )
            })}
          </div>
        </>
      )}
    </Popover>
  )
}
