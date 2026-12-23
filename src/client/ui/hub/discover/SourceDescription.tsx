/**
 * dsh-workflow-lite — 来源的说明那一行字。自己做的来源（给了 `onCommit`）点了直接改：回车、点别处就存下，Esc 撤回；
 * 没写过时是一句灰的提示。换了来源字原地换。
 *
 * 没存成（原因已经提示过）时留在输入框里，打的字不丢。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceDescription
 */

import { useLayoutEffect, useRef } from 'react'
import { useOwnState } from '../../../app/useOwnState.ts'
import type { T } from '../../../i18n.ts'
import { tipWhenCut } from '../../kit/cutTip.ts'
import { cx } from '../../kit/cx.ts'
import ui from '../../kit/ui.module.css'
import { SwapText } from '../../motion/swapText.tsx'
import css from './sourcePane.module.css'

export function SourceDescription(props: {
  t: T
  /** 哪个来源的：换了就收起改到一半的。 */
  owner: string
  value: string
  onCommit?: ((value: string) => Promise<boolean>) | undefined
}): React.JSX.Element {
  const { t, owner, value, onCommit } = props
  const [editing, setEditing] = useOwnState(owner, false)
  if (editing && onCommit !== undefined) {
    return (
      <DescriptionInput t={t} value={value} onCommit={onCommit} onDone={() => setEditing(false)} />
    )
  }
  const fixed = onCommit === undefined
  const text = value === '' && !fixed ? t('mk.descPlaceholder') : value
  return (
    <button
      type="button"
      className={css.desc}
      disabled={fixed}
      data-empty={value === ''}
      aria-label={fixed ? undefined : `${t('mk.descLabel')}：${text}`}
      data-testid="wl-disc-desc"
      onPointerOverCapture={(event) =>
        tipWhenCut(
          event.currentTarget,
          event.currentTarget.querySelector<HTMLElement>('[data-swap-now]'),
          text,
        )
      }
      onClick={() => setEditing(true)}
    >
      <SwapText text={text} />
    </button>
  )
}

function DescriptionInput(props: {
  t: T
  value: string
  onCommit(value: string): Promise<boolean>
  onDone(): void
}): React.JSX.Element {
  const { t } = props
  const ref = useRef<HTMLInputElement>(null)
  /** 提交、撤回之后输入框卸掉时补的那个 blur 不再提交。 */
  const settled = useRef(false)
  useLayoutEffect(() => {
    const field = ref.current
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(field.value.length, field.value.length)
  }, [])
  const commit = (raw: string): void => {
    if (settled.current) return
    settled.current = true
    const value = raw.trim()
    if (value === props.value) {
      props.onDone()
      return
    }
    void props.onCommit(value).then((ok) => {
      if (ok) props.onDone()
      else settled.current = false
    })
  }
  return (
    <span className={cx(ui.lineField, css.descField)}>
      <input
        ref={ref}
        className={ui.lineInput}
        defaultValue={props.value}
        maxLength={200}
        placeholder={t('mk.descPlaceholder')}
        aria-label={t('mk.descLabel')}
        spellCheck={false}
        data-testid="wl-mk-desc"
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          // 只收这一格，对话框留着；焦点交给对话框，Esc、Tab 接着能用。
          event.preventDefault()
          event.stopPropagation()
          const field = event.currentTarget
          const dialog = field.closest<HTMLElement>('[role="dialog"][tabindex]')
          if (event.key === 'Enter') commit(field.value)
          else {
            settled.current = true
            props.onDone()
          }
          dialog?.focus({ preventScroll: true })
        }}
      />
    </span>
  )
}
