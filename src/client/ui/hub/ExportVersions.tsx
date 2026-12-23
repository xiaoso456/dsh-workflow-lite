/**
 * dsh-workflow-lite — 导出第一步：在版本时间线上挑要导出的版本（和版本页同一条线，圆点换成勾选圈）。
 *
 * - 整行就是勾选，挨着的几版都选上时，中间那段线连成强调色；没选的行照常显示，挑的时候要读它们；
 * - `single`（导出成 Skill）：只能选一版，点哪个就是哪个；
 * - 现在的内容没存成版本：线顶上多一行，说没存的改动不会导出，「去存一版」回版本页。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/ExportVersions
 */

import { useMemo } from 'react'
import type { VersionEntry } from '../../../shared/types.ts'
import { useGrowingRows } from '../../app/useGrowingRows.ts'
import type { T } from '../../i18n.ts'
import { type TimelineWhen, timelineWhens } from '../../model/versionTimeline.ts'
import { cx } from '../kit/cx.ts'
import { Checkbox } from '../motion/marks.tsx'
import {
  lineEnds,
  TimelineCells,
  TimelineItem,
  TimelineList,
  TimelineNow,
  TimelineRest,
  VersionNote,
} from '../versions/VersionTimeline.tsx'
import css from './exportVersions.module.css'
import pack from './pack.module.css'

export function ExportVersions(props: {
  t: T
  /** 读得出来的版本，新的在前。 */
  entries: readonly VersionEntry[]
  picked: ReadonlySet<number>
  onPick(next: ReadonlySet<number>): void
  single: boolean
  unsaved: boolean
  /** 「去存一版」。 */
  onSave(): void
}): React.JSX.Element {
  const { t, entries, picked, single } = props
  // 版本很多时只挂看得见的，滚到哪接到哪。
  const { shown, rest } = useGrowingRows('', entries.length)
  const whens = useMemo(() => timelineWhens(entries), [entries])
  /** 第 `index` 行和它下面那一行都选上了。 */
  const joined = (index: number): boolean => {
    const [upper, lower] = [entries[index], entries[index + 1]]
    return upper !== undefined && lower !== undefined && picked.has(upper.n) && picked.has(lower.n)
  }
  const toggle = (n: number, on: boolean): void => {
    if (single) {
      if (on) props.onPick(new Set([n]))
      return
    }
    const next = new Set(picked)
    if (on) next.add(n)
    else next.delete(n)
    props.onPick(next)
  }
  return (
    <>
      <TimelineList
        role={single ? 'radiogroup' : 'group'}
        aria-label={t(single ? 'pack.stepVersion' : 'pack.stepVersions')}
      >
        {props.unsaved && (
          <TimelineNow
            label={t('ver.now')}
            unsaved
            hollow
            last={entries.length === 0}
            testId="wl-pack-unsaved"
          >
            <span className={css.unsaved}>
              {t('pack.unsaved')}
              <button
                type="button"
                className={cx(pack.sectionLink, css.save)}
                data-testid="wl-pack-unsaved-save"
                onClick={props.onSave}
              >
                {t('pack.saveOne')}
              </button>
            </span>
          </TimelineNow>
        )}
        {entries.slice(0, shown).map((entry, index) => {
          const when = whens[index] as TimelineWhen
          return (
            <TimelineItem
              key={entry.n}
              as="label"
              when={when}
              line={lineEnds(index, entries.length, props.unsaved ? { unsaved: true } : null)}
              className={css.pick}
              mark={
                <>
                  <span className={css.joinUp} data-on={joined(index - 1)} />
                  <span className={css.joinDown} data-on={joined(index)} />
                  <Checkbox
                    className={css.ring}
                    radio={single}
                    name={single ? 'wl-pack-version' : undefined}
                    checked={picked.has(entry.n)}
                    onChange={(event) => toggle(entry.n, event.currentTarget.checked)}
                  />
                </>
              }
              data-picked={picked.has(entry.n)}
              data-testid={`wl-pack-ver-${entry.n}`}
            >
              <TimelineCells
                when={when}
                n={entry.n}
                end={t('ver.stepsShort').replace('{n}', String(entry.nodeCount))}
              >
                <VersionNote t={t} entry={entry} />
              </TimelineCells>
            </TimelineItem>
          )
        })}
      </TimelineList>
      {shown < entries.length && <TimelineRest ref={rest} rows={entries.length - shown} />}
    </>
  )
}
