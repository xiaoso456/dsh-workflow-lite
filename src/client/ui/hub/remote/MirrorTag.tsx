/**
 * dsh-workflow-lite — 跟在地址后面的一枚签，写上一次是怎么取到的：经镜像取到是青色「经 gh-proxy.org」，
 * 镜像没取到、改从原地址取到是琥珀色「镜像没取到」；鼠标停上去看实际请求的地址或镜像那边的原因。
 * 没经镜像不画。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/remote/MirrorTag
 */

import type { MirrorUse } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import hub from '../hub.module.css'
import css from './mirrorTag.module.css'

export function MirrorTag(props: {
  t: T
  mirror: MirrorUse | undefined
  className?: string
  testId?: string
}): React.JSX.Element | null {
  const { t, mirror } = props
  if (mirror === undefined) return null
  const via = 'url' in mirror
  return (
    <span
      className={cx(hub.tag, css.tag, props.className)}
      data-tone={via ? 'teal' : 'warn'}
      data-wl-tip={
        via
          ? t('mir.tag.viaTip').replace('{url}', mirror.url)
          : t('mir.tag.fellTip')
              .replace('{mirror}', mirror.mirror)
              .replace('{reason}', mirror.fellBack)
      }
      data-wl-tip-hold
      data-testid={props.testId}
      data-mirror={via ? 'via' : 'fellBack'}
    >
      <Icon name={via ? 'route' : 'alert'} size={11} />
      {via ? t('mir.tag.via').replace('{mirror}', mirror.mirror) : t('mir.tag.fellBack')}
    </span>
  )
}
