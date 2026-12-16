/**
 * dsh-workflow-lite — 展示模式里点一条线（或线上的牌子）弹出的短卡：这条线连着谁、什么条件才走、交接什么。
 *
 * 和步骤的短卡同一副壳（{@link ShowCard} 的 `seat` / `card`，弹出收起的动效一样），内容短：
 * 标题行 = 线色小条 + 「起点 → 终点」，实例里右边是这条线走没走过；
 * 下面两区：流转条件（回头的线再注一句）、交接（附了说明写说明，只管先后写它的意思，其余是默认的交执行结果）。
 * 卡片只给看，不放编辑入口。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowLineCard
 */

import { useRef } from 'react'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isStep } from '../../../shared/model.ts'
import type { WorkflowDocument } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import { measurePath } from '../../model/pathSample.ts'
import { chipWidth } from '../../model/showLanes.ts'
import type { ShowLine } from '../../model/showLayout.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { lookOf } from '../kit/StepMark.tsx'
import ui from '../kit/ui.module.css'
import { linePaint } from './linePaint.ts'
import { CARD_TOP, CARD_W } from './ShowCard.tsx'
import css from './showCard.module.css'
import { nodeTitle } from './showText.ts'
import { type SeatOrigin, useSeatMotion } from './useSeatMotion.ts'

export interface ShowLineCardProps {
  t: T
  doc: WorkflowDocument
  line: ShowLine
  memories: readonly MemoryEntry[] | null | undefined
  /** 实例里这条线走没走过；模板里是 `undefined`（不写状态）。 */
  taken: boolean | undefined
  /** 卡片的位置（相对展示画布）和它在线的哪一边。 */
  at: LineCardPlace
  /** 从哪个点长出来、缩回哪个点（线的锚点，相对展示画布）。 */
  origin: SeatOrigin
  /** 卡片本身（和步骤的短卡共用同一个引用，点卡片内部不算点空白）。 */
  cardRef: React.RefObject<HTMLDivElement | null>
  /** 正在收起（退场动画放着）：不接指针。 */
  leaving: boolean
}

/** 线的短卡摆在线的哪一边。 */
export type LineCardSide = 'below' | 'above' | 'right' | 'left'

export interface LineCardPlace {
  left: number
  /** 摆在线下面、旁边时离画布顶的距离；摆在线上面时是 `undefined`。 */
  top: number | undefined
  /** 摆在线上面时离画布底的距离（贴着底边往上长，卡片高低随内容）。 */
  bottom: number | undefined
  side: LineCardSide
}

/** 卡片高度的估计（条件、交接各一两行）：只用来判断下面放不放得下。 */
const CARD_H_GUESS = 240

/**
 * 线的锚点：线上那一块小字的中心，没有小字的线取线的正中；`horizontal` 是线在这一处主要是横着走的，
 * `half` 是那一块小字的半宽（卡片摆在旁边时要让开它）。点线上哪一处都按同一个锚点摆，不跟着点的位置跑。
 */
export function lineAnchor(
  line: Pick<ShowLine, 'path' | 'chip' | 'back' | 'condition' | 'label' | 'orderOnly' | 'note'>,
): { x: number; y: number; horizontal: boolean; half: number } | null {
  const sampled = measurePath(line.path)?.sample(5)
  const mid = sampled?.[2]
  if (sampled === undefined || mid === undefined) return null
  const before = sampled[1] as { x: number; y: number }
  const after = sampled[3] as { x: number; y: number }
  const at = line.chip ?? mid
  return {
    x: at.x,
    y: at.y,
    horizontal: Math.abs(after.x - before.x) >= Math.abs(after.y - before.y),
    half: line.chip === null ? 0 : (chipWidth(line) ?? 0) / 2,
  }
}

/** 一块矩形（展示画布里的屏幕坐标）。 */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 卡片摆放要躲开的东西（都是展示画布里的屏幕坐标）。 */
export interface Around {
  /** 步骤、资料、看板的框：压住一点没关系，越少越好。 */
  boxes?: readonly Rect[]
  /** 线上的小字：尽量不压。 */
  marks?: readonly Rect[]
  /** 这条线本身，沿线取的点：压住线最不好。 */
  line?: readonly { x: number; y: number }[]
}

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/**
 * 卡片摆在线的锚点旁边、不压住线和线上的小字：线横着走先试下面、上面，竖着走先试右边、左边，
 * 四个方向里挑压住的步骤、资料最少的（同样多按这个先后）；都不出视图（让开顶栏和两侧的浮层）。
 * `anchor` 是锚点在展示画布里的位置，`wrap` 是画布的宽高，`around` 是要躲开的东西：这条线本身、线上的小字、步骤和资料的框（按这个先后越不能压）。
 */
export function placeLineCard(
  anchor: { x: number; y: number; horizontal: boolean; half: number },
  wrap: { w: number; h: number },
  insets: { left: number; right: number },
  around: Around = {},
): LineCardPlace {
  const min = insets.left + 12
  const limit = wrap.w - insets.right - 12
  const clampX = (x: number): number => Math.max(min, Math.min(x, limit - CARD_W))
  const clampY = (y: number): number => Math.max(CARD_TOP, Math.min(y, wrap.h - 12 - CARD_H_GUESS))
  // 小字高 22：它的下沿再空 10。
  const gapY = 21
  const gapX = anchor.half + 12
  const spots: Record<LineCardSide, LineCardPlace> = {
    below: {
      left: clampX(anchor.x - CARD_W / 2),
      top: Math.min(anchor.y + gapY, wrap.h - 12 - 120),
      bottom: undefined,
      side: 'below',
    },
    above: {
      left: clampX(anchor.x - CARD_W / 2),
      top: undefined,
      bottom: wrap.h - (anchor.y - gapY),
      side: 'above',
    },
    right: {
      left: clampX(anchor.x + gapX),
      top: clampY(anchor.y - 24),
      bottom: undefined,
      side: 'right',
    },
    left: {
      left: clampX(anchor.x - gapX - CARD_W),
      top: clampY(anchor.y - 24),
      bottom: undefined,
      side: 'left',
    },
  }
  const order: LineCardSide[] = anchor.horizontal
    ? ['below', 'above', 'right', 'left']
    : ['right', 'left', 'below', 'above']
  // 锚点那一块（小字）和线本身不能被压住：压住它的算得很重。
  const self: Rect = {
    x: anchor.x - Math.max(anchor.half, 12),
    y: anchor.y - 11,
    w: Math.max(anchor.half, 12) * 2,
    h: 22,
  }
  let best: LineCardPlace = spots.below
  let bestScore = Number.POSITIVE_INFINITY
  for (const side of order) {
    const spot = spots[side]
    const rect: Rect = {
      x: spot.left,
      y: spot.top ?? wrap.h - (spot.bottom ?? 0) - CARD_H_GUESS,
      w: CARD_W,
      h: CARD_H_GUESS,
    }
    // 摆不进视图（上下放不下）也算重：宁可压几张卡，不让卡片跑出画布。
    const outside = rect.y < CARD_TOP || rect.y + rect.h > wrap.h - 12 ? 1e6 : 0
    const inside = (point: { x: number; y: number }): boolean =>
      point.x >= rect.x &&
      point.x <= rect.x + rect.w &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.h
    const score =
      (around.boxes ?? []).reduce((sum, box) => sum + overlap(rect, box), 0) +
      (around.marks ?? []).reduce((sum, mark) => sum + overlap(rect, mark) * 20, 0) +
      (around.line ?? []).filter(inside).length * 4000 +
      overlap(rect, self) * 100 +
      outside
    if (score < bestScore) {
      best = spot
      bestScore = score
    }
  }
  return best
}

/** 什么条件走：总是 / 通过 / 未通过 / 自定义（写的就是条件本身）各一句。 */
function whenLines(t: T, line: ShowLine): string[] {
  if (line.when === 'always') return [t('edge.hintAlways')]
  if (line.when === 'pass') return [t('legend.passTip')]
  if (line.when === 'fail') return [t('legend.failTip')]
  return [line.condition ?? '', t('edge.hintJudge')]
}

export function ShowLineCard(props: ShowLineCardProps): React.JSX.Element {
  const seat = useRef<HTMLDivElement>(null)
  useSeatMotion(seat, props.origin, props.leaving)
  const { t, doc, line } = props
  const source = doc.nodes.find((node) => node.id === line.source)
  const target = doc.nodes.find((node) => node.id === line.target)
  const color = linePaint(
    line,
    source !== undefined && isStep(source) ? lookOf(source.id, source.data).color : undefined,
  ).color
  const from = source === undefined ? line.source : nodeTitle(source, props.memories)
  const to = target === undefined ? line.target : nodeTitle(target, props.memories)
  const title = `${from} → ${to}`
  const hand = line.orderOnly ? t('hand.flowOnlyHint') : (line.note ?? `${t('hand.result')}。`)
  return (
    <div
      ref={seat}
      className={css.seat}
      // 摆在线上面的贴着画布底边往上长：卡片高低随内容，底边不动。
      style={{
        top: props.at.top ?? 'auto',
        bottom: props.at.bottom,
        translate: `${props.at.left}px 0`,
      }}
      data-side={props.at.side}
      data-leaving={props.leaving || undefined}
      aria-hidden={props.leaving || undefined}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        ref={props.cardRef}
        className={cx(ui.panel, css.card)}
        style={{ width: CARD_W }}
        role="dialog"
        aria-label={title}
        data-testid="wl-show-line-card"
      >
        <div className={css.main}>
          <div className={css.head}>
            <span className={css.swatch} style={{ '--wl-chip': color } as React.CSSProperties} />
            <span className={css.title}>{title}</span>
            {props.taken !== undefined && (
              <span className={css.status} data-status={props.taken ? 'done' : undefined}>
                <Icon name={props.taken ? 'check' : 'loop'} size={11} />
                {t(props.taken ? 'run.edgeTaken' : 'run.edgeNotTaken')}
              </span>
            )}
          </div>
          <div className={css.section}>
            <span className={css.key}>{t('edge.when')}</span>
            {whenLines(t, line).map((text) => (
              <p key={text} className={css.lineText}>
                {text}
              </p>
            ))}
            {line.back && <p className={css.lineText}>{t('edge.loop')}</p>}
          </div>
          <div className={css.section}>
            <span className={css.key}>{t('hand.title')}</span>
            <p className={css.lineText}>{hand}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
