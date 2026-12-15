/**
 * dsh-workflow-lite — 导入导出清单里的一行：[勾选] 图标 名字 / 说明 [右端]，下面可以再挂一整条（skill 的处理方式）。
 *
 * 给了 `onCheck` 整行就是一个 `<label>`，点哪都切换勾选；挂了下面那一条（里面有按钮）就不要再给 `onCheck`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/PackRow
 */

import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { Checkbox } from '../motion/marks.tsx'
import { SwapText } from '../motion/swapText.tsx'
import hub from './hub.module.css'
import pack from './pack.module.css'
import css from './packRow.module.css'

export function PackRow(props: {
  /** 不给 = 紧凑的一行（导出清单：分类标题已经有图标，行里不再重复）。 */
  icon?: IconName
  tone?: 'accent' | 'warn' | 'ok'
  title: React.ReactNode
  /** 名字是路径（等宽字）。 */
  mono?: boolean
  /** 名字旁边的小标。 */
  badge?: React.ReactNode
  /** 下面一行的几段说明（空的会被略过）。 */
  meta?: readonly React.ReactNode[]
  metaTone?: 'warn'
  end?: React.ReactNode
  checked?: boolean
  onCheck?: (next: boolean) => void
  /** 可展开的勾选行：勾选框和展开按钮各自操作。 */
  disclosure?: { checkLabel: string; expanded: boolean; onToggle(): void }
  disabled?: boolean
  /** 没勾上：字淡一点。 */
  dim?: boolean
  /** 名字的悬停提示（完整路径之类放这里，行里只留一句）；和名字一样时只在名字被截断时弹。 */
  tip?: string
  /** 紧凑行里不能勾的那一格：状态图标，原因放它的悬停提示里。 */
  lead?: { icon: IconName; tone?: 'warn' | 'produce' | 'update'; tip: string }
  children?: React.ReactNode
  testId?: string
}): React.JSX.Element {
  const checkable = props.onCheck !== undefined
  const meta = (props.meta ?? []).filter(
    (part) => part !== null && part !== undefined && part !== false && part !== '',
  )
  const compact = props.icon === undefined
  const checkbox = checkable && (
    <Checkbox
      checked={props.checked === true}
      disabled={props.disabled}
      aria-label={props.disclosure?.checkLabel}
      onChange={(event) => props.onCheck?.(event.currentTarget.checked)}
    />
  )
  const lead = compact ? (
    <span
      className={css.rowLead}
      data-tone={checkable ? undefined : props.lead?.tone}
      data-wl-tip={checkable ? undefined : props.lead?.tip}
    >
      {checkable ? checkbox : <Icon name={props.lead?.icon ?? 'info'} size={15} />}
    </span>
  ) : (
    checkbox
  )
  const text = (
    <span className={pack.rowText}>
      <span className={css.rowTitle}>
        <span
          className={cx(css.rowName, props.mono === true && css.mono)}
          data-wl-tip={props.tip}
          data-wl-tip-overflow={props.tip === props.title || undefined}
        >
          {props.title}
        </span>
        {props.badge}
      </span>
      {meta.length > 0 && (
        <span className={pack.rowMeta} data-tone={props.metaTone}>
          {meta.map((part, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 说明段按位置排，不会重排
            <span key={index}>{part}</span>
          ))}
        </span>
      )}
    </span>
  )
  const end =
    props.end !== undefined ? (
      <span className={css.rowEnd} data-tone={props.metaTone}>
        {props.end}
      </span>
    ) : (
      <span />
    )
  if (props.disclosure !== undefined) {
    return (
      <div
        className={pack.row}
        data-check={checkable}
        data-compact={true}
        data-dim={props.dim === true}
        data-testid={props.testId}
      >
        {lead}
        <button
          type="button"
          className={css.rowDisclosure}
          aria-expanded={props.disclosure.expanded}
          data-testid={props.testId === undefined ? undefined : `${props.testId}-toggle`}
          onClick={props.disclosure.onToggle}
        >
          {text}
          {end}
          <span className={css.rowChevron} aria-hidden="true">
            <Icon name="chevronRight" size={12} />
          </span>
        </button>
      </div>
    )
  }
  const body = (
    <>
      {lead}
      {props.icon !== undefined && (
        <span className={css.rowIcon} data-tone={props.tone}>
          <Icon name={props.icon} size={15} />
        </span>
      )}
      {text}
      {end}
      {props.children !== undefined && <div className={pack.rowWide}>{props.children}</div>}
    </>
  )
  if (checkable) {
    return (
      // biome-ignore lint/a11y/noLabelWithoutControl: 勾选框就在 body 里（第一个子元素）
      <label
        className={pack.row}
        data-check="true"
        data-compact={compact}
        data-dim={props.dim === true}
        data-testid={props.testId}
      >
        {body}
      </label>
    )
  }
  return (
    <div
      className={pack.row}
      data-compact={compact}
      data-dim={props.dim === true}
      data-testid={props.testId}
    >
      {body}
    </div>
  )
}

/**
 * 一节：标题、旁注、可选的右端链接，下面一个圆角框；`flat` 不画框，内容直接铺在面板上（导入预览）。
 * `quiet`：旁注和链接这会儿用不上（导出成 Skill 时的「已选几个」「全选」）——原地淡掉、不能点，但位置留着，
 * 来回切时标题行不跳；标题换字也是原地换。
 */
export function PackSection(props: {
  title: string
  note?: React.ReactNode
  hint?: string
  action?: { label: string; onClick(): void }
  /** 标题行最右边放的控件（比如一个小分段）。 */
  end?: React.ReactNode
  quiet?: boolean
  children: React.ReactNode
  box?: boolean
  /** 不画框、行间不画线：分节只靠标题和留白分开，能勾的行悬停铺一层淡底。 */
  flat?: boolean
  testId?: string
  className?: string
}): React.JSX.Element {
  const quiet = props.quiet === true
  return (
    <section className={cx(pack.section, props.className)} data-testid={props.testId}>
      <div className={css.sectionHead}>
        <p className={css.sectionTitle}>
          <SwapText text={props.title} />
        </p>
        {props.note !== undefined && (
          <span className={css.sectionNote} data-quiet={quiet} aria-hidden={quiet || undefined}>
            {props.note}
          </span>
        )}
        {props.action !== undefined && (
          <button
            type="button"
            className={pack.sectionLink}
            data-quiet={quiet}
            disabled={quiet}
            aria-hidden={quiet || undefined}
            tabIndex={quiet ? -1 : undefined}
            onClick={props.action.onClick}
          >
            <SwapText text={props.action.label} />
          </button>
        )}
        {props.end !== undefined && <span className={css.sectionEnd}>{props.end}</span>}
        <span className={css.sectionRule} aria-hidden="true" />
      </div>
      {props.hint !== undefined && <p className={pack.sectionHint}>{props.hint}</p>}
      {props.box === false ? (
        props.children
      ) : (
        <div className={props.flat === true ? pack.flat : hub.box}>{props.children}</div>
      )}
    </section>
  )
}

/** 一条提醒。 */
export function Callout(props: {
  tone?: 'warn' | 'error' | 'ok'
  icon?: IconName
  children: React.ReactNode
  testId?: string
  /** 文字后面一个按钮（如「在「工作流」里查看」），由调用方给好；在 ✕ 前面。 */
  action?: React.ReactNode
  /** 给了就在右边放一个 ✕，点一下收掉这条（`closeLabel` 是它的名字与悬浮提示）。 */
  onClose?: () => void
  closeLabel?: string
}): React.JSX.Element {
  return (
    <div className={css.callout} data-tone={props.tone} role="status" data-testid={props.testId}>
      <Icon
        name={props.icon ?? (props.tone === 'ok' ? 'check' : props.tone ? 'alert' : 'info')}
        size={14}
      />
      <span className={css.calloutText}>{props.children}</span>
      {props.action !== undefined && <span className={css.calloutAction}>{props.action}</span>}
      {props.onClose !== undefined && (
        <button
          type="button"
          className={css.calloutClose}
          data-testid={props.testId === undefined ? undefined : `${props.testId}-close`}
          aria-label={props.closeLabel}
          data-wl-tip={props.closeLabel}
          onClick={props.onClose}
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  )
}
