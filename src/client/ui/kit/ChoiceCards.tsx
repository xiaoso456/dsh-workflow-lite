/**
 * dsh-workflow-lite — 单选卡片组：几张带名字和一句话的卡（可带图标块）排成网格，选中的是一块在卡片之间滑动的
 * 选中框（{@link PickThumb}），右上角出一个勾。「工作流设置」的执行方式、顶栏「显示」弹层里的常用组合共用这一套。
 *
 * 一个都没选中（`value` 为 `null`，比如「自定义」）时选中框原地淡掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/ChoiceCards
 */

import { CheckBox, FadeMark } from '../motion/marks.tsx'
import { PickThumb } from '../motion/thumb.tsx'
import css from './choiceCards.module.css'
import { cx } from './cx.ts'
import { Icon, type IconName } from './Icon.tsx'

/** 一张卡：名字、一句话，可选一枚图标。 */
export interface ChoiceCard<V extends string> {
  value: V
  title: string
  desc: string
  icon?: IconName
  /** 名字后面的一枚小签（如「推荐」），由调用方给好样式。 */
  badge?: React.ReactNode
  testId?: string
}

/**
 * 列数默认 2；容器窄时想改成一列，在外面给 `className` 里设 `--wl-choice-cols: 1`。
 * 每张卡自己的 `testId` 照传，选中状态读 `aria-checked`。
 */
export function ChoiceCards<V extends string>(props: {
  label: string
  value: V | null
  options: readonly ChoiceCard<V>[]
  onChange(value: V): void
  className?: string
}): React.JSX.Element {
  return (
    <div className={cx(css.grid, props.className)} role="radiogroup" aria-label={props.label}>
      <PickThumb layout={props.value ?? ''} className={css.thumb} />
      {props.options.map((option) => {
        const on = props.value === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={css.card}
            data-icon={option.icon !== undefined}
            data-testid={option.testId}
            onClick={() => props.onChange(option.value)}
          >
            {option.icon !== undefined && (
              <span className={css.icon}>
                <FadeMark on={on}>
                  <Icon name={option.icon} size={16} />
                </FadeMark>
              </span>
            )}
            <span className={css.title}>
              {option.title}
              {option.badge}
            </span>
            <span className={css.desc}>{option.desc}</span>
            <CheckBox className={css.check} on={on} />
          </button>
        )
      })}
    </div>
  )
}
