/**
 * dsh-workflow-lite — 自己做的来源的说明：平时看着就是那行字，点了直接改，回车、点别处就存下，Esc 撤回。
 *
 * 没存成（原因已经提示过）时打的字留着。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/DescriptionEdit
 */

import { useRef, useState } from 'react'
import type { T } from '../../../../i18n.ts'
import { cx } from '../../../kit/cx.ts'
import ui from '../../../kit/ui.module.css'
import css from './made.module.css'

export function DescriptionEdit(props: {
  t: T
  value: string
  onCommit(value: string): Promise<boolean>
}): React.JSX.Element {
  const { t, value } = props
  /** 打了还没存下的；`null` = 没在改。失焦时要读到刚撤回的结果，所以另记一份在 ref 里。 */
  const [typed, setTyped] = useState<string | null>(null)
  const latest = useRef<string | null>(null)
  const type = (text: string | null): void => {
    latest.current = text
    setTyped(text)
  }
  const commit = (): void => {
    const text = latest.current
    if (text === null) return
    if (text.trim() === value) {
      type(null)
      return
    }
    void props.onCommit(text.trim()).then((ok) => {
      // 存的时候又打了字：留着，等下一次存。
      if (ok && latest.current === text) type(null)
    })
  }
  return (
    <span className={cx(ui.lineField, css.description)}>
      <input
        className={ui.lineInput}
        value={typed ?? value}
        maxLength={200}
        placeholder={t('mk.descPlaceholder')}
        aria-label={t('mk.descLabel')}
        spellCheck={false}
        data-wl-tip={typed ?? value}
        data-wl-tip-overflow
        data-testid="wl-mk-desc"
        onChange={(event) => type(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          // 只收这一格，对话框留着；焦点交给对话框，Esc、Tab 接着能用。
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') type(null)
          const field = event.currentTarget
          const dialog = field.closest<HTMLElement>('[role="dialog"][tabindex]')
          if (dialog === null) field.blur()
          else dialog.focus({ preventScroll: true })
        }}
      />
    </span>
  )
}
