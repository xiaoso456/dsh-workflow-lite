/**
 * dsh-workflow-lite — 工作流版本展开的那一块：切到这一版会有哪些变化（和磁盘上现在的内容比）。
 *
 * 列表每次重读（存了、切了）都重新比一次；比完之前还显示上一次的结果。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionDiff
 */

import { useEffect, useState } from 'react'
import type { GraphChange } from '../../../shared/graphDiff.ts'
import type { VersionEntry } from '../../../shared/types.ts'
import type { VersionDiff as Diff, Versions } from '../../app/useVersions.ts'
import type { T } from '../../i18n.ts'
import { graphLine } from '../kit/graphLine.tsx'
import { Icon } from '../kit/Icon.tsx'
import v from './versions.module.css'

/** 最多列几处变化，再多只说个数。 */
const MAX_LINES = 12
/** 比了这么久还没比完，才显示「正在比较」。 */
const SLOW_MS = 180

const KIND_ICON = { added: 'plus', changed: 'pencil', removed: 'minus' } as const

function Line(props: {
  kind: GraphChange['kind']
  /** 第几条（依次浮出）。 */
  index: number
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <li
      className={v.diffLine}
      style={{ '--i': props.index } as React.CSSProperties}
      data-kind={props.kind}
    >
      <span className={v.diffMark}>
        <Icon name={KIND_ICON[props.kind]} size={9} />
      </span>
      <span className={v.diffText}>{props.children}</span>
    </li>
  )
}

export function VersionDiff(props: {
  t: T
  entry: VersionEntry
  versions: Versions
}): React.JSX.Element | null {
  const { t, entry, versions } = props
  const [diff, setDiff] = useState<Diff | null | 'loading'>('loading')
  /** 比了一会儿还没比完：这时才放「正在比较」。 */
  const [slow, setSlow] = useState(false)
  const { list, diff: load } = versions

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [])

  // list 变了（存了、切了）就重新比一次；比完之前还显示上一次的结果，块的高度不先缩回去再撑开。
  useEffect(() => {
    if (entry.invalid === true) return
    let alive = true
    void load(entry.n).then((result) => {
      if (alive) setDiff(result)
    })
    return () => {
      alive = false
    }
  }, [entry.n, entry.invalid, list])

  if (entry.invalid === true) return <div className={v.diff}>{t('ver.invalid')}</div>
  // 一般很快就比完：这之前整块先不占位置，比完一次撑开到位，不先撑出一行「正在比较」再撑一次。
  if (diff === 'loading') {
    if (!slow) return null
    return (
      <div className={v.diff}>
        <span className={v.diffLoading}>{t('ver.diffLoading')}</span>
      </div>
    )
  }
  if (diff === null) return <div className={v.diff} />
  const total = diff.changes.length + (diff.settings ? 1 : 0)
  if (total === 0) {
    return (
      <div className={v.diff} data-testid={`wl-ver-${entry.n}-diff`}>
        <p className={v.diffTitle}>{t('ver.diffNone')}</p>
      </div>
    )
  }
  const shown = diff.changes.slice(0, MAX_LINES)
  return (
    <div className={v.diff} data-testid={`wl-ver-${entry.n}-diff`}>
      <p className={v.diffTitle}>{t('ver.diffTitle')}</p>
      <ul className={v.diffList}>
        {shown.map((change, index) => (
          <Line
            key={`${change.object}:${change.kind}:${change.id}`}
            kind={change.kind}
            index={index}
          >
            {graphLine(t, change, diff.base, diff.next)}
          </Line>
        ))}
        {diff.settings && (
          <Line kind="changed" index={shown.length}>
            {t('ver.diffSettings')}
          </Line>
        )}
      </ul>
      {diff.changes.length > MAX_LINES && (
        <p className={v.diffMore}>+{diff.changes.length - MAX_LINES}</p>
      )}
    </div>
  )
}
