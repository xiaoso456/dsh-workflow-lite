/**
 * dsh-workflow-lite — 搜索命中的那几个字：加粗、换成强调色，不加底色（行的悬停 / 选中底色已经够多了）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/Highlight
 */

import { Fragment } from 'react'
import { matchRange, matchRanges } from '../../model/switcherSearch.ts'
import ui from './ui.module.css'

/** `needle` 是已归一的搜索词或词组（见 `normalizeNeedle` / `searchWords`）；空 = 原样输出。 */
export function Highlight(props: {
  text: string
  needle: string | readonly string[]
}): React.JSX.Element {
  const { text, needle } = props
  const ranges =
    typeof needle === 'string'
      ? (() => {
          const hit = matchRange(text, needle)
          return hit === null ? [] : [hit]
        })()
      : matchRanges(text, needle)
  if (ranges.length === 0) return <>{text}</>
  const parts: React.JSX.Element[] = []
  let cursor = 0
  for (const [from, to] of ranges) {
    if (from > cursor) {
      parts.push(<Fragment key={`t:${cursor}`}>{text.slice(cursor, from)}</Fragment>)
    }
    parts.push(
      <mark key={`m:${from}`} className={ui.hit}>
        {text.slice(from, to)}
      </mark>,
    )
    cursor = to
  }
  if (cursor < text.length) {
    parts.push(<Fragment key={`t:${cursor}`}>{text.slice(cursor)}</Fragment>)
  }
  return <>{parts}</>
}
