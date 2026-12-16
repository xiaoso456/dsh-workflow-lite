/**
 * dsh-workflow-lite — 导入预览里的横向小时间线：一张工作流导入后的版本。已有的灰圈、新加的蓝圈、
 * 导入后的内容实心蓝，点都一样大、不加光晕（和下面「包里的版本」竖线一个画法）。
 * 多了中间折起来：线在那里断开、画两道斜杠（图表里「省略一段」的记号，悬停说折了几版），实心那点总露着；
 * 每个点悬停看是哪一版；数目由旁边的字说，这里不写编号。
 *
 * 换选法（最新 / 全部）、并入前存了一版时，点不是一下子多出来、没了：每个点、每段连线、每处断开各是一小块，
 * 横着展开收起（{@link Presence} 的 `axis="x"`：点从线上中间长出来、缩回去，不被裁）。所以画的是这一段
 * **可能出现**的全部版本（`pool`），这会儿露着的展开，其余收着；时间线靠右，新长出来的把前面的往左推开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/import/VersionTrack
 */

import type { T } from '../../../i18n.ts'
import { foldTrack, type ImportTrack, type TrackVersion } from '../../../model/importPlan.ts'
import { Presence } from '../../motion/exits.tsx'
import { RollingNumber } from '../../motion/RollingNumber.tsx'
import css from './importPreview.module.css'

type Side = 'old' | 'added'

/** 已有的留最早 1 个、最近 3 个；新加的留第 1 个、最后 2 个。 */
const FOLD = {
  old: { max: 6, head: 1, tail: 3 },
  added: { max: 5, head: 1, tail: 2 },
} as const

function tipOf(t: T, side: Side, version: TrackVersion): string {
  const label = t(side === 'old' ? 'pack.track.local' : 'pack.track.pkg').replace(
    '{n}',
    String(version.n),
  )
  return version.note === '' ? label : `${label} · ${version.note}`
}

/** 一小块：露着时展开，收着时宽度收回 0、淡掉。 */
function Unit(props: { show: boolean; children: React.ReactNode }): React.JSX.Element {
  return (
    <Presence axis="x" show={props.show}>
      <span className={css.trackUnit}>{props.children}</span>
    </Presence>
  )
}

/**
 * 一段（已有的 / 新加的）：`pool` 里每一版前面可能有一处断开（折起来的一串从它开始），
 * 再是连到前面的一段线（前面有东西才有），再是它自己的点。
 */
function SideUnits(props: {
  t: T
  side: Side
  pool: readonly TrackVersion[]
  shown: readonly TrackVersion[]
  /** 实心那点的版本号（不在这一段是 `null`）。 */
  content: number | null
}): React.JSX.Element {
  const { t, side, pool, shown, content } = props
  const fold = FOLD[side]
  const keep = shown.findIndex((version) => version.n === content)
  const dots = new Set<number>()
  const gaps = new Map<number, number>()
  for (const entry of foldTrack(shown, fold.max, fold.head, fold.tail, keep)) {
    if ('gap' in entry) gaps.set(shown[entry.from]?.n ?? -1, entry.gap)
    else dots.add(entry.item.n)
  }
  let before = false
  const units: React.JSX.Element[] = []
  for (const version of pool) {
    const gap = gaps.get(version.n)
    units.push(
      <Unit key={`g${version.n}`} show={gap !== undefined}>
        <span className={css.trackSeg} data-side={side} />
        <span
          className={css.trackBreak}
          data-side={side}
          data-wl-tip={t('pack.track.gap').replace('{n}', String(gap ?? 0))}
        />
      </Unit>,
    )
    if (gap !== undefined) before = true
    const dot = dots.has(version.n)
    units.push(
      <Unit key={`s${version.n}`} show={dot && before}>
        <span className={css.trackSeg} data-side={side} />
      </Unit>,
      <Unit key={`d${version.n}`} show={dot}>
        <span
          className={css.trackDot}
          data-side={side}
          data-content={version.n === content || undefined}
          data-wl-tip={tipOf(t, side, version)}
        />
      </Unit>,
    )
    if (dot) before = true
  }
  return <>{units}</>
}

export function VersionTrack(props: {
  t: T
  track: ImportTrack
  /** 新加那一段可能出现的全部版本（包里的每一版，旧的在前）。 */
  pool: readonly TrackVersion[]
}): React.JSX.Element {
  const { t, track } = props
  const contentOf = (side: Side): number | null => {
    if (track.content?.side !== side) return null
    return (side === 'old' ? track.old : track.added)[track.content.index]?.n ?? null
  }
  return (
    <span className={css.track} data-testid="wl-pack-track">
      <SideUnits t={t} side="old" pool={track.old} shown={track.old} content={contentOf('old')} />
      {/* 两段之间一截灰线：两段都有点时才有。 */}
      <Unit show={track.old.length > 0 && track.added.length > 0}>
        <span className={css.trackSeg} data-cross="true" />
      </Unit>
      <SideUnits
        t={t}
        side="added"
        pool={props.pool}
        shown={track.added}
        content={contentOf('added')}
      />
    </span>
  )
}

/** 「{n} 版」这类一句：只有数字滚着换，前后的字不动。 */
function Counted(props: { text: string; n: number }): React.JSX.Element {
  const [before = '', after = ''] = props.text.split('{n}')
  return (
    <>
      {before}
      <RollingNumber value={props.n} />
      {after}
    </>
  )
}

/** 时间线旁边的数目：已有几版、新加几版（新加的用强调色）。 */
export function TrackCount(props: { t: T; track: ImportTrack }): React.JSX.Element {
  const { t, track } = props
  const old = track.old.length
  const added = track.added.length
  return (
    <span className={css.trackCount} data-testid="wl-pack-track-count">
      {added === 0 ? (
        <Counted key="old" text={t('pack.track.count')} n={old} />
      ) : (
        <>
          {old > 0 && <Counted key="has" text={t('pack.track.has')} n={old} />}
          <span className={css.trackAdded}>
            <Counted key="added" text={old > 0 ? '+{n}' : t('pack.track.count')} n={added} />
          </span>
        </>
      )}
    </span>
  )
}
