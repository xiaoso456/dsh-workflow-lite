/**
 * dsh-workflow-lite — 版本时间线的零件：左边日期与时刻，中间一条竖线串着每一版，右边版本号、说明、行尾一格。
 *
 * 看版本（`VersionList.tsx`：工作流的、记忆的，编辑页的版本框）和导出时挑版本（hub 的 `ExportVersions.tsx`）
 * 都用它拼。线上的记号缺省是一个圆点（现在用着的那版是实心绿的），导出那边换成勾选圈。
 *
 * - {@link TimelineList}：一列；
 * - {@link TimelineItem}：一行的底子：这一行的竖线、线上的记号、悬停底色（只铺竖线右边那一块）、行尾的按钮；
 * - {@link TimelineCells}：一行里的几格，放进按钮或 label 里；换了一版（列表换成另一张工作流的）时字原地换；
 * - {@link TimelineNow}：顶上「现在」那一行；
 * - {@link TimelineRest}：还没挂上的几行占的地方；
 * - {@link VersionNote}：说明那一格写什么。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/versions/VersionTimeline
 */

import type { VersionEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import { changeMarks, type TimelineWhen } from '../../model/versionTimeline.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { SwapText } from '../motion/swapText.tsx'
import css from './versionTimeline.module.css'

/** 竖线在一行里分两截：点上面、点下面。`none` 没有（一头一尾），`dash` 虚线（没存的改动和最新那版之间）。 */
export type LineEnd = 'solid' | 'dash' | 'none'

function Rail(props: { up: LineEnd; down: LineEnd }): React.JSX.Element {
  return (
    <>
      <span className={css.up} data-line={props.up} />
      <span className={css.down} data-line={props.down} />
    </>
  )
}

/** 末尾那一层空的装收回去的行的影子（motion/unroll.ts）：影子摆上、拿走不牵动旁边的行。 */
export function TimelineList(
  props: React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> },
): React.JSX.Element {
  const { className, children, ...rest } = props
  return (
    <div {...rest} className={cx(css.list, className)}>
      {children}
      <div className={css.ghosts} aria-hidden="true" data-no-flip data-unroll-ghosts />
    </div>
  )
}

export function TimelineItem(
  props: React.HTMLAttributes<HTMLElement> & {
    when: TimelineWhen
    /** 竖线的上半截、下半截，见 {@link lineEnds}。 */
    line: { up: LineEnd; down: LineEnd }
    /** 整行就是一个勾选框时用 `label`。 */
    as?: 'div' | 'label'
    /** 线上的记号；不给就是圆点。 */
    mark?: React.ReactNode
    /** 现在用着的那版：圆点实心。 */
    current?: boolean
    /** 行尾的按钮：平时藏着，悬停、键盘移进来、`held` 时换下行尾那一格。 */
    actions?: React.ReactNode
    /** 展开着、确认卡开着：底色和按钮一直亮着。 */
    held?: boolean
  },
): React.JSX.Element {
  const {
    when,
    line,
    as: Tag = 'div',
    mark,
    current,
    actions,
    held,
    className,
    children,
    ...rest
  } = props
  return (
    <Tag
      {...rest}
      className={cx(css.item, className)}
      data-day={when.date !== null}
      data-held={held === true}
      data-acts={actions !== undefined}
    >
      <Rail {...line} />
      {mark ?? <span className={css.dot} data-current={current === true} />}
      {children}
      {actions !== undefined && (
        <span className={css.actions} data-ghost-skip={held === true ? undefined : ''}>
          {actions}
        </span>
      )}
    </Tag>
  )
}

/** 第 `index` 行（一共 `count` 行）的竖线；`now` 是顶上「现在」那一行：没有，或者有没存的改动没有。 */
export function lineEnds(
  index: number,
  count: number,
  now: { unsaved: boolean } | null,
): { up: LineEnd; down: LineEnd } {
  const up = index > 0 ? 'solid' : now === null ? 'none' : now.unsaved ? 'dash' : 'solid'
  return { up, down: index < count - 1 ? 'solid' : 'none' }
}

export function TimelineCells(props: {
  when: TimelineWhen
  n: number
  /** 说明那一格。 */
  children: React.ReactNode
  /** 行尾那一格；不给，说明那一格就占到行尾（原地改说明）。 */
  end?: string
}): React.JSX.Element {
  const { when } = props
  return (
    <span className={css.cells}>
      <span className={css.when}>
        <span className={css.date}>
          <SwapText text={when.date ?? ''} />
        </span>
        <SwapText text={when.time} />
      </span>
      <span className={css.n}>
        <SwapText text={`v${props.n}`} />
      </span>
      <span className={css.text} data-wide={props.end === undefined}>
        {props.children}
      </span>
      {props.end !== undefined && (
        <span className={css.end}>
          <SwapText text={props.end} />
        </span>
      )}
    </span>
  )
}

/** 顶上「现在」那一行：现在的内容还没存成版本（琥珀色的点，虚线连到最新那版），或者只是还能再存一次。 */
export function TimelineNow(props: {
  label: string
  /** 有没存的改动。 */
  unsaved: boolean
  /** 下面有没有版本。 */
  last: boolean
  /** 点画成虚线圈：这些改动不在下面的清单里（导出）。 */
  hollow?: boolean
  testId?: string
  /** 左边那几个字的测试钩子。 */
  labelTestId?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cx(css.item, css.now)}
      data-unsaved={props.unsaved}
      data-hollow={props.hollow === true}
      data-testid={props.testId}
    >
      <Rail up="none" down={props.last ? 'none' : props.unsaved ? 'dash' : 'solid'} />
      <span className={css.dot} />
      <span className={css.when} data-testid={props.labelTestId}>
        {props.label}
      </span>
      <div className={css.nowBody}>{props.children}</div>
    </div>
  )
}

/** 列表末尾还没挂上的 `rows` 行：先占住高度，滚动条不跟着变。 */
export function TimelineRest(props: {
  rows: number
  ref?: React.Ref<HTMLDivElement>
}): React.JSX.Element {
  return (
    <div
      ref={props.ref}
      className={css.rest}
      style={{ '--tl-rest': props.rows } as React.CSSProperties}
    />
  )
}

const MARK_ICON = { added: 'plus', changed: 'pencil', removed: 'minus' } as const

/**
 * 说明那一格：写了说明就是说明；切换前自动存的说来历；都没有就列这一版改了哪几张卡片。
 * 后面跟「当前」和来源那边的第几版。
 */
export function VersionNote(props: {
  t: T
  entry: Pick<VersionEntry, 'note' | 'autoBefore' | 'current' | 'changes' | 'invalid' | 'upstream'>
  /** 「来源 vN」的测试钩子。 */
  upstreamTestId?: string
}): React.JSX.Element {
  const { t, entry } = props
  return (
    <>
      <NoteText t={t} entry={entry} />
      {entry.current && (
        <span className={css.tag} data-tone="ok">
          {t('ver.current')}
        </span>
      )}
      {entry.upstream !== undefined && (
        <span className={css.tag} data-testid={props.upstreamTestId}>
          {t('ver.upstream').replace('{n}', String(entry.upstream))}
        </span>
      )}
    </>
  )
}

function NoteText(props: {
  t: T
  entry: Pick<VersionEntry, 'note' | 'autoBefore' | 'changes' | 'invalid'>
}): React.JSX.Element {
  const { t, entry } = props
  if (entry.invalid !== true && entry.note === '' && entry.autoBefore === undefined) {
    const marks = entry.changes === undefined ? [] : changeMarks(t, entry.changes)
    if (marks.length > 0) {
      const full = marks
        .map(({ kind, text }) => `${t(`ver.mark.${kind}`)} ${text}`)
        .join(t('ver.count.join'))
      return (
        <span className={css.note} data-quiet="true" data-wl-tip={full} data-wl-tip-overflow>
          {marks.map(({ kind, text }) => (
            <span key={kind} className={css.mark} data-kind={kind}>
              <span className={css.markIcon} role="img" aria-label={t(`ver.mark.${kind}`)}>
                <Icon name={MARK_ICON[kind]} size={11} />
              </span>
              {text}
            </span>
          ))}
        </span>
      )
    }
  }
  const text =
    entry.invalid === true
      ? t('ver.invalid')
      : entry.note !== ''
        ? entry.note
        : entry.autoBefore !== undefined
          ? t('ver.autoNote').replace('{n}', String(entry.autoBefore))
          : t('ver.noNote')
  return (
    <span
      className={css.note}
      data-quiet={entry.invalid === true || entry.note === ''}
      data-wl-tip={text}
      data-wl-tip-overflow
    >
      {text}
    </span>
  )
}
