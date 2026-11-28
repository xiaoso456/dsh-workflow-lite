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

import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isStep } from '../../../shared/model.ts'
import type { WorkflowDocument } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { ShowLine } from '../../model/showLayout.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { lookOf } from '../kit/StepMark.tsx'
import ui from '../kit/ui.module.css'
import { linePaint } from './linePaint.ts'
import { CARD_TOP, CARD_W } from './ShowCard.tsx'
import css from './showCard.module.css'
import { nodeTitle } from './showText.ts'

export interface ShowLineCardProps {
  t: T
  doc: WorkflowDocument
  line: ShowLine
  memories: readonly MemoryEntry[] | null | undefined
  /** 实例里这条线走没走过；模板里是 `undefined`（不写状态）。 */
  taken: boolean | undefined
  /** 卡片左上角（相对展示画布）。 */
  at: { left: number; top: number }
  /** 卡片在点的位置的哪一侧（决定从哪边长出来）。 */
  side: 'left' | 'right'
  /** 卡片本身（和步骤的短卡共用同一个引用，点卡片内部不算点空白）。 */
  cardRef: React.RefObject<HTMLDivElement>
  /** 正在收起（退场动画放着）：不接指针。 */
  leaving: boolean
}

/**
 * 卡片摆在点的位置旁边：右边放得下放右边，否则放左边；都不出视图（让开顶栏和两侧的浮层）。
 * `point` 是点在展示画布里的位置（`gap` 是离它多远，缺省 14；点的是牌子时是牌子的半宽加一点），`wrap` 是画布的宽高。
 */
export function placeLineCard(
  point: { x: number; y: number; gap?: number },
  wrap: { w: number; h: number },
  insets: { left: number; right: number },
): { left: number; top: number; side: 'left' | 'right'; room: number } {
  const min = insets.left + 12
  const limit = wrap.w - insets.right - 12
  const gap = point.gap ?? 14
  const right = point.x + gap
  const side = right + CARD_W <= limit ? 'right' : 'left'
  const raw = side === 'right' ? right : point.x - gap - CARD_W
  const top = Math.max(CARD_TOP, Math.min(point.y - 24, wrap.h - 240))
  return { left: Math.max(min, Math.min(raw, limit - CARD_W)), top, side, room: wrap.h - top - 12 }
}

/** 什么条件走：总是 / 通过 / 未通过 / 自定义（写的就是条件本身）各一句。 */
function whenLines(t: T, line: ShowLine): string[] {
  if (line.when === 'always') return [t('edge.hintAlways')]
  if (line.when === 'pass') return [t('legend.passTip')]
  if (line.when === 'fail') return [t('legend.failTip')]
  return [line.condition ?? '', t('edge.hintJudge')]
}

export function ShowLineCard(props: ShowLineCardProps): React.JSX.Element {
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
      className={css.seat}
      style={{ translate: `${props.at.left}px ${props.at.top}px` }}
      data-side={props.side}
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
