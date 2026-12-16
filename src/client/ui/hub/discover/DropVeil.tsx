/**
 * dsh-workflow-lite — 拖着东西在页面上时盖一层「松开就导入」：常驻，平时透明、不挡点击，只换透明度。
 *
 * 挂在收东西的页面根上（根要带 {@link dropHost}，盖层按它定位，不占网格的格子）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/DropVeil
 */

import type { T } from '../../../i18n.ts'
import { Icon } from '../../kit/Icon.tsx'
import css from './dropVeil.module.css'

/** 收东西的页面根要带的类名。 */
export const dropHost = css.host

export function DropVeil(props: { t: T; show: boolean }): React.JSX.Element {
  const { t } = props
  return (
    <div className={css.veil} data-show={props.show} aria-hidden="true" data-testid="wl-imp-veil">
      <span className={css.icon}>
        <Icon name="upload" size={20} />
      </span>
      <span className={css.title}>{t('imp.dropVeil')}</span>
      <span className={css.desc}>{t('imp.dropVeilDesc')}</span>
    </div>
  )
}
