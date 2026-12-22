/**
 * dsh-workflow-lite — 随状态变色 / 变形的小标记：字、图标交叉淡（{@link FadeText} / {@link FadeMark}）、
 * 打勾（{@link CheckMark} / {@link Checkbox} / {@link CheckBox}）、开关轨道、是否小状态（{@link DotState}）、描边环（{@link FadeRing}）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/motion/marks
 */

import { useRef } from 'react'
import { cx } from '../kit/cx.ts'
import shared from '../kit/ui.module.css'
import css from './marks.module.css'

/**
 * 随选中态变色的字：本身透明（只占宽度、给读屏和测试读），上面叠两层同样的字——灰的和强调色的，
 * `on` 变了交叉淡过去（只动 opacity，不是颜色瞬切）。
 * 颜色由外面的自定义属性给：`--wl-off`（没选中，默认 text-2）、`--wl-on`（选中，默认 text）。
 * `pop`：选中时字弹一下（要在 PickThumb 所在的组里，见 `popIn`）。
 */
export function FadeText(props: {
  text: string
  on: boolean
  pop?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cx(css.fadeText, props.className)}
      data-text={props.text}
      data-on={props.on}
      data-pick-pop={props.pop === true ? '0.9' : undefined}
    >
      {props.text}
    </span>
  )
}

/**
 * 随选中态变色的图标 / 小标记：灰、强调色两枚叠在同一格，`on` 变了交叉淡过去；强调色那枚同时弹一下。
 * 颜色同 {@link FadeText}：没选中时继承外面的字色，选中时 `--wl-on`（默认 accent-text）。
 */
export function FadeMark(props: {
  on: boolean
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  /** 外面按它挑样式（比如分段选择里带颜色的图标）。 */
  tinted?: boolean
}): React.JSX.Element {
  return (
    <span
      className={cx(css.fadeMark, props.className)}
      style={props.style}
      data-on={props.on}
      data-tinted={props.tinted === true || undefined}
    >
      <span className={css.fadeMarkOff}>{props.children}</span>
      <span className={css.fadeMarkOn} data-pick-pop="">
        {props.children}
      </span>
    </span>
  )
}

/**
 * 勾选标记里的描边：先是一圈灰色圆环，选中时圆环收成 ✓（Uiverse 那种「描边变形」，路径和数字见 ui.module.css 的 `.checkDraw`）。
 * 放在 `ui.check` 元素里当**直接子元素**，跟着它的 `aria-checked` / `data-on` 走；字色就是 ✓ 的颜色。
 */
export function CheckMark(): React.JSX.Element {
  return (
    <svg className={shared.checkDraw} width="16" height="16" viewBox="0 0 64 64" aria-hidden="true">
      <path d="M3 32C3 10.16 10.16 3 32 3C53.84 3 61 10.16 61 32C61 53.84 53.84 61 32 61C10.16 61 3 53.84 3 32L18 33L28 43L47 22" />
    </svg>
  )
}

/**
 * 纯展示的开关（点击由外面的按钮管，比如整行都是开关）：样子和 `ui.switch` 按钮一样，
 * `on` 决定滑块在哪一头；全局只有这一份，见 ui.module.css 的 `.switch` / `.knob`。
 */
export function SwitchTrack(props: { on: boolean }): React.JSX.Element {
  return (
    <span className={shared.switch} data-on={props.on} aria-hidden="true">
      <span className={shared.knob} />
    </span>
  )
}

/**
 * 勾选框：原生 `<input type="checkbox">` 透明地叠在方框上（键盘、`<label>` 点击、`checked` 都照旧），
 * 看得见的是方框——先填底色，✓ 再画出来（{@link CheckMark}）。除 `type` 外的属性都给 input。
 * `radio`：只能选一个的那种（同一个 `name` 的互斥，方向键换），样子一样。
 */
export function Checkbox(
  props: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { radio?: boolean },
): React.JSX.Element {
  const { className, radio, ...rest } = props
  return (
    <span className={cx(shared.checkbox, className)}>
      <input type={radio === true ? 'radio' : 'checkbox'} className={shared.checkInput} {...rest} />
      <CheckBox />
    </span>
  )
}

/**
 * 纯展示的勾选方框（点击由外面的按钮 / 整行管）：`on` 决定画不画勾。
 * 样子全局一份，见 ui.module.css 的 `.check`。
 */
export function CheckBox(props: { on?: boolean; className?: string }): React.JSX.Element {
  return (
    <span className={cx(shared.check, props.className)} data-on={props.on} aria-hidden="true">
      <CheckMark />
    </span>
  )
}

/**
 * 「是 / 否」的小状态（经过没有、生成没有）：实心圆点 + 一段字，是时绿、否时灰，
 * 点和字都是两层交叉淡（FadeMark / FadeText），不是颜色瞬切。`dot` 是点本身的类（大小、描边）。
 */
export function DotState(props: {
  on: boolean
  text: string
  dot: string
  className?: string
  testId?: string
}): React.JSX.Element {
  return (
    <span
      className={cx(css.dotState, props.className)}
      data-on={props.on}
      data-testid={props.testId}
    >
      <FadeMark on={props.on}>
        <span className={props.dot} />
      </FadeMark>
      <FadeText text={props.text} on={props.on} />
    </span>
  )
}

/**
 * 随状态换色的描边（卡片的运行态边框、角色边框、执行位置的外圈）：
 * 始终保活同一个元素，显隐与换色只翻 `data-on` / `data-ring` 走 CSS 过渡（不插拔 DOM，
 * 避免悬停资源卡或运行态变化触发宿主 `:has()` 整页样式重算）。
 * 隐藏时保留上一次的 `data-ring`，让淡出保持原色不闪灰。
 */
export function FadeRing(props: {
  ring: string | undefined
  className: string
}): React.JSX.Element {
  const last = useRef<string | undefined>(props.ring)
  if (props.ring !== undefined) last.current = props.ring
  return (
    <span
      className={cx(props.className, css.ringSteady)}
      data-on={props.ring !== undefined}
      data-ring={props.ring ?? last.current}
      aria-hidden="true"
    />
  )
}
