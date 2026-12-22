/**
 * dsh-workflow-lite — 「添加来源或工作流」那一栏下面的一行：自己做一个来源，点「开始制作」打开制作页。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MakeOffer
 */

import type { T } from '../../../../i18n.ts'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import ui from '../../../kit/ui.module.css'
import hub from '../../hub.module.css'
import css from './sourceMaker.module.css'

export function MakeOffer(props: { t: T; onStart(): void }): React.JSX.Element {
  const { t } = props
  return (
    <div className={css.offer}>
      <span className={cx(ui.kind, hub.wfMark)} data-color="teal">
        <Icon name="library" size={17} />
      </span>
      <div className={css.offerText}>
        <p className={css.offerTitle}>{t('mk.title')}</p>
        <p className={css.offerDesc}>{t('mk.offer')}</p>
      </div>
      <button
        type="button"
        className={cx(ui.btn, ui.small, ui.soft)}
        data-testid="wl-mk-start"
        onClick={props.onStart}
      >
        {t('mk.start')}
        <Icon name="chevronRight" size={14} />
      </button>
    </div>
  )
}
