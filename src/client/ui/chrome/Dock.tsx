/**
 * dsh-workflow-lite — 左下角的缩放条：缩放、看全图、快捷键说明，加上线条图例
 * （放不下时收成一个「图例」按钮）。模板编辑与实例视图共用。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/Dock
 */

import { useId, useRef, useState } from 'react'
import type { LocaleKey, T } from '../../i18n.ts'
import { oklchRamp } from '../../model/colorRamp.ts'
import type { ShowLegendKey } from '../../model/showLegend.ts'
import { SLATE_LINES } from '../../model/themes.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { FaceEyes, LineFace, type LineFaceKind } from '../kit/LineFace.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { useCanvasSession, useLiveZoom, useZoomReadout } from '../motion/canvasSession.tsx'
import { useGlide } from '../motion/exits.tsx'
import css from './dock.module.css'
import { FLOW_HEAD, type FlowSampleKind } from './legendShapes.ts'
import { LEGEND_HOLD_MS, useLegendSwap } from './legendSwap.ts'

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

/** 实时缩放百分比（独立叶子组件）：滚轮缩放时每帧只有这一个 span 重渲染，不连带整个缩放条与图例。 */
function ZoomPercent(): React.JSX.Element {
  const live = useLiveZoom() ?? 1
  // 换图时新画布的头几帧还停在缺省视口：没摆好之前数字不跟着走，保持上一份的（见 motion/canvasSession.tsx）。
  const readout = useZoomReadout()
  const zoom = readout.settled || readout.zoom === null ? live : readout.zoom
  return <span className={css.zoom}>{Math.round(zoom * 100)}%</span>
}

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
  const legend = useLegendShown(props.show === true, props.legend)
  const slot = useLegendSwap(legend === null ? 'edit' : `show:${legend.join()}`)
  const session = useCanvasSession()
  const [legendOpen, setLegendOpen] = useState(false)
  // 两侧面板一开，整排图例收成「图例」按钮、缩放条变短；图例换一版时也变宽变窄：底面 scaleX 收放，不是一下子跳。
  // 变窄前等旧的那排淡得差不多，字不露在底面外面。
  const glide = useGlide(LEGEND_HOLD_MS)
  return (
    <div ref={glide} className={css.dock}>
      <span className={css.dockSurface} data-glide-surface="" aria-hidden="true" />
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small)}
        data-wl-tip={t('tool.zoomOut')}
        aria-label={t('tool.zoomOut')}
        onClick={() => session.zoomOut()}
      >
        <Icon name="minus" size={15} />
      </button>
      <ZoomPercent />
      <button
        type="button"
        className={cx(ui.btn, ui.icon, ui.small)}
        data-wl-tip={t('tool.zoomIn')}
        aria-label={t('tool.zoomIn')}
        onClick={() => session.zoomIn()}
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
      <span ref={slot} className={css.legendSlot} hidden={legend?.length === 0}>
        <span className={ui.divider} data-legend-id="lead" />
        <LegendRow t={t} legend={legend} />
        {/* 放不下整排图例时（左右两边的面板都开着、窗口又窄）收成一个按钮，点开看同一份图例。 */}
        <span className={css.legendCompact} data-legend-compact="">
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
            <LegendSheet t={t} show={legend !== null} legend={legend ?? []} />
          </Popover>
        </span>
      </span>
    </div>
  )
}

/**
 * 图例这会儿写哪一版：编辑画布的是 `null`，展示画布的是这张图上有的几种。刚切到展示、展示画布还没报上来（`undefined`）时
 * 先留着上一版，报上来了再一次换过去——不在中间闪一下空的或上一张图的。
 */
function useLegendShown(
  show: boolean,
  legend: readonly ShowLegendKey[] | undefined,
): readonly ShowLegendKey[] | null {
  const last = useRef<readonly ShowLegendKey[] | null>(null)
  if (!show) last.current = null
  else if (legend !== undefined) last.current = legend
  return last.current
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
    // 和编辑画布的图例同一个先后：切换时这几项原地不动。
    items: [
      { key: 'produce', label: 'file.produce', tip: 'legend.produceTip' },
      { key: 'update', label: 'file.update', tip: 'legend.updateTip' },
      { key: 'read', label: 'file.read', tip: 'legend.readTip' },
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

/** 整排图例里的一项：一种线（编辑、展示两边都有的按同一个 id，切换时是同一个元素）、分隔线或连接点。 */
type RowItem =
  | { kind: 'flow'; id: FlowSampleKind; tip: LocaleKey }
  | { kind: 'line'; id: LegendLine | 'order' | 'bubble'; tip: LocaleKey }
  | { kind: 'sep'; id: string }
  | { kind: 'port'; id: 'in' | 'out' }

const FLOW_LABEL: Record<FlowSampleKind, LocaleKey> = {
  always: 'edge.always',
  pass: 'edge.pass',
  fail: 'edge.fail',
  custom: 'edge.custom',
}

/** 展示画布的几种在整排图例里对应哪一项（流程线的三种条件和「总是」与编辑画布的是同一项，换个样子）。 */
const SHOW_ITEM: Partial<Record<ShowSample, FlowSampleKind>> = {
  tint: 'always',
  passFace: 'pass',
  failFace: 'fail',
  customFace: 'custom',
}

/**
 * 整排图例写哪几项：编辑画布（`legend` 是 `null`）是八种线加连接点，展示画布是这张图上有的几种。
 * 两边都有的（流程线、读写线）用同一个 id、同一个先后，切换时原地不动、只换样子；只有一边有的收起、长出来。
 */
function rowItems(legend: readonly ShowLegendKey[] | null): RowItem[] {
  if (legend === null) {
    const [flowLines = [], fileLines = []] = LEGEND
    return [
      ...flowLines.map((item) => ({
        kind: 'flow' as const,
        id: item.key as FlowSampleKind,
        tip: item.tip,
      })),
      { kind: 'sep', id: 'sep-flow' },
      ...fileLines.map((item) => ({ kind: 'line' as const, id: item.key, tip: item.tip })),
      { kind: 'sep', id: 'sep-file' },
      { kind: 'port', id: 'in' },
      { kind: 'port', id: 'out' },
    ]
  }
  return presentGroups(legend).flatMap((group, index) => [
    ...(index === 0 ? [] : [{ kind: 'sep' as const, id: 'sep-flow' }]),
    ...group.items.map((item): RowItem => {
      const flow = SHOW_ITEM[item.key]
      return flow === undefined
        ? { kind: 'line', id: item.key as LegendLine | 'order' | 'bubble', tip: item.tip }
        : { kind: 'flow', id: flow, tip: item.tip }
    }),
  ])
}

/**
 * 缩放条右半截的整排图例：每种线一个小样本加名字，悬停看一句解释（放不下时收成「图例」按钮，点开写全）。
 * 编辑、展示画布共用这一排：切换时两边都有的那几项原地换样子——箭头形变成线上的小脸、「总是」换成彩虹、
 * 读写线变成虚线；只有一边有的收起或长出来，其余的滑过去让位（legendSwap.ts）。
 */
function LegendRow(props: { t: T; legend: readonly ShowLegendKey[] | null }): React.JSX.Element {
  const { t } = props
  const show = props.legend !== null
  return (
    <ul
      className={css.legend}
      aria-label={t('legend.title')}
      data-testid="wl-legend"
      data-mode={show ? 'show' : undefined}
    >
      {rowItems(props.legend).map((item) => {
        if (item.kind === 'sep') {
          return (
            <li
              key={item.id}
              className={css.legendSep}
              data-legend-id={item.id}
              aria-hidden="true"
            />
          )
        }
        if (item.kind === 'port') {
          return (
            <li
              key={item.id}
              className={css.legendItem}
              data-legend-id={item.id}
              data-port={item.id}
              data-wl-tip={t(item.id === 'in' ? 'legend.inTip' : 'legend.outTip')}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <circle cx="5" cy="5" r="3.6" />
              </svg>
              <span>{t(item.id === 'in' ? 'legend.in' : 'legend.out')}</span>
            </li>
          )
        }
        if (item.kind === 'flow') {
          return (
            <li
              key={item.id}
              className={css.legendItem}
              data-legend-id={item.id}
              data-flow={item.id}
              data-wl-tip={t(item.tip)}
            >
              <FlowSample kind={item.id} show={show} />
              <span>{t(FLOW_LABEL[item.id])}</span>
            </li>
          )
        }
        const face = FACE_SAMPLES[item.id]
        const label = SHOW_LEGEND.flatMap((group) => group.items).find((one) => one.key === item.id)
        return (
          // 小脸用 `data-face` 上色：`data-line` 下面的 path 会被线样本的规则涂成线色。
          <li
            key={item.id}
            className={css.legendItem}
            data-legend-id={item.id}
            data-line={face === undefined ? item.id : undefined}
            data-face={face}
            data-wl-tip={t(item.tip)}
          >
            <LineSample line={item.id} />
            <span>{t(label?.label ?? 'legend.title')}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 流程线的样本，编辑、展示两种样子在同一个图形里：一道横线加一个头。编辑画布上头是箭头；
 * 展示画布上「通过」「未通过」「自定义」的头形变成线上的小脸（横线缩进去、眼睛冒出来），「总是」换上彩虹渐变。
 */
function FlowSample(props: { kind: FlowSampleKind; show: boolean }): React.JSX.Element {
  const id = useId()
  const head = FLOW_HEAD[props.kind][props.show ? 'show' : 'edit']
  const face = FLOW_FACE[props.kind]
  return (
    <svg
      className={css.morph}
      width="20"
      height="16"
      viewBox="0 0 20 16"
      aria-hidden="true"
      data-face={face}
    >
      <line className={css.stem} x1="1" y1="8" x2="14" y2="8" />
      <path className={css.head} d={head} />
      {props.kind === 'always' && (
        <g className={css.rainbow}>
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="1" y1="0" x2="19" y2="0">
              {RAINBOW.map((stop) => (
                <stop key={stop.at} offset={stop.at} stopColor={stop.color} />
              ))}
            </linearGradient>
          </defs>
          <line x1="1" y1="8" x2="14" y2="8" strokeWidth="1.8" style={{ stroke: `url(#${id})` }} />
          <path d={head} style={{ fill: `url(#${id})` }} />
        </g>
      )}
      {face !== undefined && (
        <g className={css.faceEyes}>
          {/* 眼睛按 LineFace 的 24 见方画，缩到 16 像素的小脸上（中心对到 (12, 8)）。 */}
          <g transform="translate(4 0) scale(0.6667)">
            <FaceEyes kind={face} />
          </g>
        </g>
      )}
    </svg>
  )
}

/** 流程线在展示画布上变成哪张小脸（「总是」不变脸）。 */
const FLOW_FACE: Partial<Record<FlowSampleKind, LineFaceKind>> = {
  pass: 'pass',
  fail: 'fail',
  custom: 'custom',
}
