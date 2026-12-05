/**
 * dsh-workflow-lite — 展示画布上的一张步骤块：序号角片、标题行（外观、名字、运行状态）、可选的说明；
 * 记忆、文件没显示出来时，卡片上沿骑一朵记忆小云、下沿骑一只文件小猫；开了「微停」的右下角骑一只团子；
 * 由插件派出指定执行者的，上沿小云右边骑一只小机器人。
 *
 * 悬停、短卡开着、亮起都靠属性（`lit` / `peek` / `outLit`）：这几个没变的块不跟着重渲染，
 * 悬停一条线或一张卡时只有亮起、熄灭的那几块动。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowStep
 */

import { memo } from 'react'
import type { NodeStatus } from '../../../shared/runState.ts'
import type { StepNode } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { ShowStep as Step } from '../../model/showLayout.ts'
import type { RunNodeDecor } from '../canvas/Canvas.tsx'
import face from '../faces/card.module.css'
import { RunChip } from '../faces/RunChip.tsx'
import { RUN_TEXT } from '../faces/runFace.ts'
import { tintStyle } from '../faces/tint.ts'
import { cx } from '../kit/cx.ts'
import { LineFace } from '../kit/LineFace.tsx'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import { FadeRing } from '../motion/marks.tsx'
import { ShowFilesCat } from './ShowFilesCat.tsx'
import { ShowPauseDango } from './ShowPauseDango.tsx'
import css from './show.module.css'
import { type EnterOffset, NO_HOVER, placed, type ShowHover } from './showHover.ts'
import { descOf, labelOf } from './showText.ts'

/** 步骤卡的描边层：运行中 / 失败 / 等待用户各一色（和编辑画布的步骤卡一样）。 */
function ringOf(status: NodeStatus | undefined): string | undefined {
  return status === 'running' || status === 'failed' || status === 'waiting' ? status : undefined
}

export const ShowStep = memo(function ShowStep(props: {
  t: T
  step: Step
  node: StepNode
  state: RunNodeDecor | undefined
  desc: boolean
  lit: boolean
  /** 短卡开着的是它。 */
  peek: boolean
  /** 接出去的、跟着自己颜色的线描粗了：序号角片的底边跟着线的下沿往下挪。 */
  outLit: boolean
  /** 序号角片接线头的两块：有接出去的线时是「走没走到」，没有是 `undefined`。 */
  tail: boolean | undefined
  /** 上沿小机器人的提示（设了什么执行者）；`step.marks.executor` 为假时是 `null`。 */
  executor: string | null
  from: EnterOffset | undefined
  onHover(hover: ShowHover): void
  onStep(id: string, anchor: HTMLElement): void
  onStatus(id: string, anchor: Element): void
}): React.JSX.Element {
  const { t, step, node, state, tail } = props
  const marks = step.marks
  const look = lookOf(node.id, node.data)
  return (
    <div
      role="button"
      tabIndex={-1}
      className={cx(css.box, face.card, css.step)}
      style={{ ...placed(step, props.from), ...tintStyle(look.color) }}
      data-step={step.id}
      data-lit={props.lit}
      data-peek={props.peek}
      data-out-lit={props.outLit || undefined}
      data-run={state?.status}
      data-glide={props.from !== undefined ? '' : undefined}
      data-testid="wl-show-step"
      data-box={step.id}
      onPointerEnter={() => props.onHover({ ...NO_HOVER, step: step.id })}
      onPointerLeave={() => props.onHover(NO_HOVER)}
      onClick={(event) => {
        event.stopPropagation()
        props.onStep(step.id, event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        props.onStep(step.id, event.currentTarget)
      }}
    >
      {/* 运行态的描边和执行位置的外圈：和编辑画布的步骤卡同一套。 */}
      <FadeRing ring={ringOf(state?.status)} className={face.ring} />
      <FadeRing ring={state?.mark} className={face.markRing} />
      <span className={css.num} data-testid="wl-show-step-num">
        <svg className={css.numShape} aria-hidden="true">
          <path className={css.numFill} />
          <path className={css.numEdge} />
        </svg>
        {step.num}
      </span>
      {tail !== undefined && (
        <>
          <span className={css.numTail} data-walked={tail} aria-hidden="true" />
          <span className={css.numJoint} data-walked={tail} aria-hidden="true" />
        </>
      )}
      <div className={cx(face.head, css.stepHead)}>
        <StepMark look={look} />
        {/* 名字被省略时不另弹提示：悬停弹出的短卡里写全。 */}
        <span className={face.title}>{labelOf(node.id, node.data.label)}</span>
        {state !== undefined && (
          <RunChip
            status={state.status}
            label={t(RUN_TEXT[state.status])}
            round={state.round > 1 ? t('run.round').replace('{n}', String(state.round)) : undefined}
            rounds={state.round}
            edited={state.edited}
            place="dot"
            testId="wl-show-status"
            onOpen={(anchor) => props.onStatus(step.id, anchor)}
          />
        )}
      </div>
      {props.desc && <p className={cx(face.body, css.stepDesc)}>{descOf(node)}</p>}
      {/* 藏起来的类型骑在卡边上：记忆小云在上沿左边，文件小猫在下沿右边；短卡开着时跟着选中。 */}
      {marks.memory && (
        <span
          className={css.memoryMark}
          role="img"
          aria-label={t('show.mark.memory')}
          data-wl-tip={props.peek ? undefined : t('show.mark.memory')}
          data-testid="wl-show-memory-mark"
        >
          <LineFace kind="memory" hot={props.peek} />
        </span>
      )}
      {marks.executor && props.executor !== null && (
        <span
          className={css.executorMark}
          role="img"
          aria-label={props.executor}
          data-wl-tip={props.peek ? undefined : props.executor}
          data-testid="wl-show-executor-mark"
        >
          <LineFace kind="executor" selected={props.peek} />
        </span>
      )}
      {marks.files > 0 && (
        <ShowFilesCat
          count={marks.files}
          peek={props.peek}
          label={t('show.mark.files').replace('{n}', String(marks.files))}
        />
      )}
      {marks.pause && (
        <ShowPauseDango
          label={t('node.pauseTip')}
          peek={props.peek}
          waiting={state?.status === 'waiting'}
        />
      )}
    </div>
  )
})
