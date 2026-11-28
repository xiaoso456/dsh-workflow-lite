/**
 * dsh-workflow-lite — 左下角的缩放条：缩放、看全图、快捷键说明，加上线条图例
 * （放不下时收成一个「图例」按钮）。模板编辑与实例视图共用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/Dock
 */

import { useReactFlow, useStore } from '@xyflow/react'
import { useId, useState } from 'react'
import type { LocaleKey, T } from '../../i18n.ts'
import { oklchRamp } from '../../model/colorRamp.ts'
import type { ShowLegendKey } from '../../model/showLegend.ts'
import { SLATE_LINES } from '../../model/themes.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { LineFace, type LineFaceKind } from '../kit/LineFace.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { useGlide } from '../motion/exits.tsx'
import css from './dock.module.css'

/** 快捷键说明里的一行；没有按键组合的写 `text`（缺省「右键空白处」）。 */
interface KeyRow {
  key: LocaleKey
  combos: readonly string[]
  text?: LocaleKey
}

const SHORTCUTS: readonly KeyRow[] = [
  { key: 'keys.add', combos: [] },
  { key: 'keys.undo', combos: ['Ctrl', 'Z'] },
  { key: 'keys.redo', combos: ['Ctrl', 'Shift', 'Z'] },
  { key: 'keys.duplicate', combos: ['Ctrl', 'D'] },
  { key: 'keys.delete', combos: ['Delete'] },
  { key: 'keys.deselect', combos: ['Esc'] },
  { key: 'keys.fit', combos: ['F'] },
  { key: 'keys.tidy', combos: ['L'] },
]

/** 展示模式的快捷键：没有改图的那几个。 */
const SHOW_SHORTCUTS: readonly KeyRow[] = [
  { key: 'keys.showToggle', combos: ['E'] },
  { key: 'keys.showWalk', combos: ['←', '→'] },
  { key: 'keys.fit', combos: ['F'] },
  { key: 'keys.deselect', combos: ['Esc'] },
  { key: 'keys.showBack', combos: [], text: 'keys.showBackCombo' },
]

// ─────────────────────────────────────────────────────────────
// 左下角：缩放与快捷键
// ─────────────────────────────────────────────────────────────

export function ZoomDock(props: {
  t: T
  keysOpen: boolean
  setKeysOpen: (open: boolean) => void
  onFit: () => void
  /** 展示模式：快捷键换成展示的那几个，图例换成展示画布的。 */
  show?: boolean
  /** 展示模式：这张图上有的几种线、小脸（图例只写这些）；还没量出来是 `undefined`。 */
  legend?: readonly ShowLegendKey[] | undefined
}): React.JSX.Element {
  const { t } = props
  const flow = useReactFlow()
  // 只订缩放：平移时视口每帧都变，订整个视口的话这一排每帧都要重渲染。
  const zoom = useStore((state) => state.transform[2])
  const [legendOpen, setLegendOpen] = useState(false)
  // 两侧面板一开，整排图例收成「图例」按钮、缩放条变短：底面 scaleX 收过去，不是一下子跳。
  const glide = useGlide(0)
  return (
    <div ref={glide} className={css.dock}>
      <span className={css.dockSurface} data-glide-surface="" aria-hidden="true" />
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small)}
        data-wl-tip={t('tool.zoomOut')}
        aria-label={t('tool.zoomOut')}
        onClick={() => void flow.zoomOut({ duration: 200 })}
      >
        <Icon name="minus" size={15} />
      </button>
      <span className={css.zoom}>{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small)}
        data-wl-tip={t('tool.zoomIn')}
        aria-label={t('tool.zoomIn')}
        onClick={() => void flow.zoomIn({ duration: 200 })}
      >
        <Icon name="plus" size={15} />
      </button>
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small)}
        data-wl-tip={`${t('tool.fit')}  F`}
        aria-label={t('tool.fit')}
        data-testid="wl-fit"
        onClick={props.onFit}
      >
        <Icon name="fit" size={15} />
      </button>
      <span className={ui.divider} />
      <Popover
        open={props.keysOpen}
        onClose={() => props.setKeysOpen(false)}
        up
        label={t('keys.title')}
        className={css.keys}
        trigger={
          <button
            type="button"
            className={cx(ui.btn, ui.icon, ui.small)}
            data-wl-tip={t('tool.keys')}
            aria-label={t('tool.keys')}
            aria-expanded={props.keysOpen}
            onClick={() => props.setKeysOpen(!props.keysOpen)}
          >
            <Icon name="keyboard" size={15} />
          </button>
        }
      >
        <p className={css.keysTitle}>{t('keys.title')}</p>
        {(props.show === true ? SHOW_SHORTCUTS : SHORTCUTS).map((row) => (
          <div key={row.key} className={css.keysRow}>
            <span>{t(row.key)}</span>
            <span>
              {row.combos.length === 0 ? (
                <span className={ui.kbd}>{t(row.text ?? 'keys.addCombo')}</span>
              ) : (
                row.combos.map((combo) => (
                  <kbd key={combo} className={ui.kbd}>
                    {combo}
                  </kbd>
                ))
              )}
            </span>
          </div>
        ))}
      </Popover>
      {/* 展示模式下这张图一种都没有（没有线）就不画图例。 */}
      <span
        className={css.legendSlot}
        hidden={props.show === true && (props.legend?.length ?? 0) === 0}
      >
        <span className={ui.divider} />
        {props.show === true ? (
          <ShowLegend t={t} legend={props.legend ?? []} />
        ) : (
          <LineLegend t={t} />
        )}
        {/* 放不下整排图例时（左右两边的面板都开着、窗口又窄）收成一个按钮，点开看同一份图例。 */}
        <span className={css.legendCompact}>
          <Popover
            open={legendOpen}
            onClose={() => setLegendOpen(false)}
            up
            label={t('legend.title')}
            className={css.legendPop}
            trigger={
              <button
                type="button"
                className={cx(ui.btn, ui.small, css.legendToggle)}
                aria-expanded={legendOpen}
                data-testid="wl-legend-toggle"
                onClick={() => setLegendOpen(!legendOpen)}
              >
                <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
                  <line x1="1" y1="2" x2="13" y2="2" data-line="always" />
                  <line x1="1" y1="6" x2="13" y2="6" data-line="produce" />
                  <line x1="1" y1="10" x2="13" y2="10" data-line="read" />
                </svg>
                {t('legend.short')}
              </button>
            }
          >
            <LegendSheet t={t} show={props.show === true} legend={props.legend ?? []} />
          </Popover>
        </span>
      </span>
    </div>
  )
}

type LegendLine = 'always' | 'pass' | 'fail' | 'custom' | 'produce' | 'update' | 'read' | 'ask'

/** 展示画布图例里多出来的：跟着步骤颜色的线、只管先后的线，线上的小脸（三种条件、交接气泡）。 */
type ShowSample = LegendLine | 'tint' | 'order' | 'passFace' | 'failFace' | 'customFace' | 'bubble'

/** 图例里画成小脸的几种。 */
const FACE_SAMPLES: Partial<Record<ShowSample, LineFaceKind>> = {
  passFace: 'pass',
  failFace: 'fail',
  customFace: 'custom',
  bubble: 'note',
}

interface LegendItem<K extends string> {
  key: K
  label: LocaleKey
  tip: LocaleKey
}

/**
 * 图例里的八种线，按两组排：流程线的四种条件；读写线的三种加上交回答（输入 → 步骤）。
 * 样本的线型、颜色、箭头与画布上一致。
 */
const LEGEND: readonly (readonly LegendItem<LegendLine>[])[] = [
  [
    { key: 'always', label: 'edge.always', tip: 'legend.alwaysTip' },
    { key: 'pass', label: 'edge.pass', tip: 'legend.passTip' },
    { key: 'fail', label: 'edge.fail', tip: 'legend.failTip' },
    { key: 'custom', label: 'edge.custom', tip: 'legend.customTip' },
  ],
  [
    { key: 'produce', label: 'file.produce', tip: 'legend.produceTip' },
    { key: 'update', label: 'file.update', tip: 'legend.updateTip' },
    { key: 'read', label: 'file.read', tip: 'legend.readTip' },
    { key: 'ask', label: 'file.ask', tip: 'legend.askTip' },
  ],
]

/**
 * 展示画布的图例：流程线（无条件的线颜色跟着出发的步骤；条件是线上的小脸，颜色就是条件色；虚线是只管先后；气泡是交接说明）、
 * 悬停步骤时亮出的几种虚线（读取、产出、更新照编辑画布的颜色，提问是提问卡的珊瑚色）。
 */
const SHOW_LEGEND: readonly {
  head: LocaleKey
  items: readonly LegendItem<ShowSample>[]
}[] = [
  {
    head: 'legend.showFlow',
    items: [
      { key: 'tint', label: 'edge.always', tip: 'legend.showAlwaysTip' },
      { key: 'passFace', label: 'edge.pass', tip: 'legend.passTip' },
      { key: 'failFace', label: 'edge.fail', tip: 'legend.failTip' },
      { key: 'customFace', label: 'edge.custom', tip: 'legend.customTip' },
      { key: 'order', label: 'hand.flowOnly', tip: 'hand.flowOnlyHint' },
      { key: 'bubble', label: 'hand.title', tip: 'legend.bubbleTip' },
    ],
  },
  {
    head: 'legend.showLinks',
    items: [
      { key: 'read', label: 'file.read', tip: 'legend.readTip' },
      { key: 'produce', label: 'file.produce', tip: 'legend.produceTip' },
      { key: 'update', label: 'file.update', tip: 'legend.updateTip' },
      { key: 'ask', label: 'file.ask', tip: 'legend.askTip' },
    ],
  },
]

/**
 * 步骤色的彩虹：蓝 → 青 → 绿 → 琥珀 → 珊瑚 → 粉，在 OKLCH 里沿色相环走弧线（见 model/colorRamp）。
 * 亮色、暗色主题都用石板上这一组亮的颜色：样本是示意，不必随主题换，换暗了反而发闷。
 */
const RAINBOW = oklchRamp([
  SLATE_LINES.cBlue,
  SLATE_LINES.cTeal,
  SLATE_LINES.cGreen,
  SLATE_LINES.cAmber,
  SLATE_LINES.cCoral,
  SLATE_LINES.cPink,
])

/** 「总是」：线和箭头头是同一道渐变——颜色跟着出发的那一步，哪一步都可能。 */
function RainbowSample(): React.JSX.Element {
  const id = useId()
  const paint = `url(#${id})`
  return (
    <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="1" y1="0" x2="19" y2="0">
          {RAINBOW.map((stop) => (
            <stop key={stop.at} offset={stop.at} stopColor={stop.color} />
          ))}
        </linearGradient>
      </defs>
      <line x1="1" y1="5" x2="14" y2="5" style={{ stroke: paint }} />
      <path d="M13 1.8 L19 5 L13 8.2 Z" style={{ fill: paint }} />
    </svg>
  )
}

/** 一种线的小样本：线型、颜色、箭头与画布上一致（颜色和虚线由外层的 `data-line` 给）。 */
function LineSample(props: { line: ShowSample }): React.JSX.Element {
  const face = FACE_SAMPLES[props.line]
  if (face !== undefined) return <LineFace kind={face} size={16} />
  if (props.line === 'tint') return <RainbowSample />
  return (
    <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
      <line x1="1" y1="5" x2="14" y2="5" />
      <path d="M13 1.8 L19 5 L13 8.2 Z" />
      {props.line === 'update' && <path d="M7 1.8 L1 5 L7 8.2 Z" />}
    </svg>
  )
}

/** 点开的图例：两组线各一个小标题，每种线一行，解释直接写出来（不用再悬停）。展示模式放展示画布上的几种。 */
function LegendSheet(props: {
  t: T
  show: boolean
  legend: readonly ShowLegendKey[]
}): React.JSX.Element {
  const { t } = props
  if (props.show) {
    return (
      <div data-testid="wl-legend-sheet" data-mode="show">
        {presentGroups(props.legend).map((group) => (
          <section key={group.head} className={css.legendGroup}>
            <p className={css.legendHead}>{t(group.head)}</p>
            {group.items.map((item) => (
              // 小脸用 `data-face` 上色：`data-line` 下面的 path 会被线样本的规则涂成线色。
              <div
                key={item.key}
                className={css.legendRow}
                data-line={FACE_SAMPLES[item.key] === undefined ? item.key : undefined}
                data-face={FACE_SAMPLES[item.key]}
              >
                <LineSample line={item.key} />
                <span className={css.legendName}>{t(item.label)}</span>
                <span className={css.legendTip}>{t(item.tip)}</span>
              </div>
            ))}
          </section>
        ))}
        <p className={css.legendFoot}>{t('legend.showFoot')}</p>
      </div>
    )
  }
  const heads: readonly LocaleKey[] = ['legend.groupFlow', 'legend.groupFile']
  return (
    <div data-testid="wl-legend-sheet">
      {LEGEND.map((group, index) => (
        <section key={heads[index]} className={css.legendGroup}>
          <p className={css.legendHead}>{t(heads[index] ?? 'legend.title')}</p>
          {group.map((item) => (
            <div key={item.key} className={css.legendRow} data-line={item.key}>
              <LineSample line={item.key} />
              <span className={css.legendName}>{t(item.label)}</span>
              <span className={css.legendTip}>{t(item.tip)}</span>
            </div>
          ))}
        </section>
      ))}
      <p className={css.legendFoot}>{t('legend.portsTip')}</p>
    </div>
  )
}

/** 展示画布的图例里这张图上有的那几组（一种都没有的组不写）。 */
function presentGroups(legend: readonly ShowLegendKey[]): typeof SHOW_LEGEND {
  return SHOW_LEGEND.map((group) => ({
    ...group,
    items: group.items.filter((item) => legend.includes(item.key as ShowLegendKey)),
  })).filter((group) => group.items.length > 0)
}

/** 展示画布左下角的图例：这张图上有的几种线、小脸各一个样本加名字，悬停看一句解释（放不下时收成「图例」按钮，点开写全）。 */
function ShowLegend(props: { t: T; legend: readonly ShowLegendKey[] }): React.JSX.Element {
  const { t } = props
  return (
    <ul
      className={css.legend}
      aria-label={t('legend.title')}
      data-testid="wl-legend"
      data-mode="show"
    >
      {presentGroups(props.legend).flatMap((group, index) => [
        ...(index === 0
          ? []
          : [<li key={`${group.head}-sep`} className={css.legendSep} aria-hidden="true" />]),
        ...group.items.map((item) => (
          <li
            key={item.key}
            className={css.legendItem}
            data-line={FACE_SAMPLES[item.key] === undefined ? item.key : undefined}
            data-face={FACE_SAMPLES[item.key]}
            data-wl-tip={t(item.tip)}
          >
            <LineSample line={item.key} />
            <span>{t(item.label)}</span>
          </li>
        )),
      ])}
    </ul>
  )
}

/** 左下角常驻的线条图例：八种线各一个小样本，悬停看一句解释；最后是入口 / 出口两种连接点。 */
function LineLegend(props: { t: T }): React.JSX.Element {
  const { t } = props
  return (
    <ul className={css.legend} aria-label={t('legend.title')} data-testid="wl-legend">
      {LEGEND.map((group) => [
        ...group.map((item) => (
          <li
            key={item.key}
            className={css.legendItem}
            data-line={item.key}
            data-wl-tip={t(item.tip)}
          >
            <LineSample line={item.key} />
            <span>{t(item.label)}</span>
          </li>
        )),
        <li key={`${group[0]?.key}-sep`} className={css.legendSep} aria-hidden="true" />,
      ])}
      <li className={css.legendItem} data-port="in" data-wl-tip={t('legend.inTip')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <circle cx="5" cy="5" r="3.6" />
        </svg>
        <span>{t('legend.in')}</span>
      </li>
      <li className={css.legendItem} data-port="out" data-wl-tip={t('legend.outTip')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <circle cx="5" cy="5" r="3.6" />
        </svg>
        <span>{t('legend.out')}</span>
      </li>
    </ul>
  )
}
