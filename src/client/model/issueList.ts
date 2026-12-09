/**
 * dsh-workflow-lite — 「检查」列表的算账：几级问题怎么叫、怎么排、算几个，以及「交给模型修」发进会话的那段话。
 * 纯函数。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/issueList
 */

import type { ValidationLevel, ValidationProblem } from '../../shared/types.ts'
import type { LocaleKey, T } from '../i18n.ts'

export const LEVEL_TEXT: Record<ValidationLevel, LocaleKey> = {
  save: 'issues.level.save',
  compile: 'issues.level.compile',
  warning: 'issues.level.warning',
  hint: 'issues.level.hint',
}

const LEVEL_ORDER: Record<ValidationLevel, number> = { save: 0, compile: 1, warning: 2, hint: 3 }

/** 按级别排：挡得越多越靠前。 */
export function sortedIssues(problems: readonly ValidationProblem[]): ValidationProblem[] {
  return [...problems].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
}

/** 算进徽标的问题：建议（hint）不挡任何事，只是顺手一提，不算。 */
export function countedIssues(problems: readonly ValidationProblem[]): ValidationProblem[] {
  return problems.filter((problem) => problem.level !== 'hint')
}

/** 「交给模型修」发的话：图名 + 算进徽标的每一条（级别 · 原文），让模型改完自己再查一遍。 */
export function fixPrompt(t: T, workflow: string, problems: readonly ValidationProblem[]): string {
  const lines = sortedIssues(countedIssues(problems)).map(
    (problem) => `- ${t(LEVEL_TEXT[problem.level])} · ${problem.message}`,
  )
  return [t('issues.fixPrompt').replace('{name}', workflow), ...lines].join('\n')
}
