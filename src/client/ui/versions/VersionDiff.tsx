/**
 * dsh-workflow-lite — 工作流版本展开的那一块：切到这一版会有哪些变化（和磁盘上现在的内容比）。
 *
 * 结果由外面给（`app/useVersionDiff.ts`）：多半在点下去之前就比好了，一展开就是整高、内容当下就在。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionDiff
 */

import type { GraphChange } from '../../../shared/graphDiff.ts'
import type { VersionEntry } from '../../../shared/types.ts'
import type { VersionDiffResult } from '../../app/useVersionDiff.ts'
import type { VersionDiff as Diff } from '../../app/useVersions.ts'
import type { T } from '../../i18n.ts'
import { graphLine } from '../kit/graphLine.tsx'
import { Icon } from '../kit/Icon.tsx'
import { Presence } from '../motion/exits.tsx'
import v from './versions.module.css'

/** 最多列几处变化，再多只说个数。 */
const MAX_LINES = 12

const KIND_ICON = { added: 'plus', changed: 'pencil', removed: 'minus' } as const

function Line(props: { kind: GraphChange['kind']; children: React.ReactNode }): React.JSX.Element {
  return (
    <li className={v.diffLine} data-kind={props.kind}>
      <span className={v.diffMark}>
        <Icon name={KIND_ICON[props.kind]} size={9} />
      </span>
      <span className={v.diffText}>{props.children}</span>
    </li>
  )
}

export function VersionDiff(props: {
  t: T
  entry: Pick<VersionEntry, 'n' | 'invalid'>
  diff: VersionDiffResult
}): React.JSX.Element | null {
  const { t, entry, diff } = props
  if (entry.invalid === true) return <div className={v.diff}>{t('ver.invalid')}</div>
  if (diff !== undefined && 'error' in diff) {
    return (
      <div className={v.diff} data-error="true">
        {diff.error}
      </div>
    )
  }
  const total = diff === undefined ? 0 : diff.changes.length + (diff.settings ? 1 : 0)
  const title =
    diff === undefined ? 'ver.diffLoading' : total === 0 ? 'ver.diffNone' : 'ver.diffTitle'
  return (
    <div className={v.diff} data-testid={diff === undefined ? undefined : `wl-ver-${entry.n}-diff`}>
      <p className={v.diffTitle}>{t(title)}</p>
      {/* 比得慢、先开出一行「正在比对」的：结果到了清单自己长出来，不是一帧里撑开。 */}
      <Presence show={total > 0}>{diff !== undefined && <DiffLines t={t} diff={diff} />}</Presence>
    </div>
  )
}

function DiffLines(props: { t: T; diff: Diff }): React.JSX.Element {
  const { t, diff } = props
  const shown = diff.changes.slice(0, MAX_LINES)
  return (
    <>
      <ul className={v.diffList}>
        {shown.map((change) => (
          <Line key={`${change.object}:${change.kind}:${change.id}`} kind={change.kind}>
            {graphLine(t, change, diff.base, diff.next)}
          </Line>
        ))}
        {diff.settings && <Line kind="changed">{t('ver.diffSettings')}</Line>}
      </ul>
      {diff.changes.length > MAX_LINES && (
        <p className={v.diffMore}>+{diff.changes.length - MAX_LINES}</p>
      )}
    </>
  )
}
