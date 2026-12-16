/**
 * dsh-workflow-lite — 设置页「下载镜像」：不用、几个预设、自定义；选了自定义下面多一个地址前缀的输入框。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/remote/MirrorSelect
 */

import { JSDELIVR, MIRROR_PRESETS } from '../../../../shared/remoteLink.ts'
import type { T } from '../../../i18n.ts'
import { type MirrorPick, mirrorPick, mirrorValue } from '../../../model/mirror.ts'
import { cx } from '../../kit/cx.ts'
import { Select } from '../../kit/Select.tsx'
import ui from '../../kit/ui.module.css'
import css from '../hubSettings.module.css'

export function mirrorOptions(t: T): { value: MirrorPick; label: string; desc?: string }[] {
  return [
    { value: 'off', label: t('cfg.mirrorOff') },
    ...MIRROR_PRESETS.map((preset) => ({
      value: preset.value,
      label: preset.label,
      desc: t(preset.value === JSDELIVR ? 'cfg.mirrorJsdelivrDesc' : 'cfg.mirrorPrefixDesc'),
    })),
    { value: 'custom', label: t('cfg.mirrorCustom'), desc: t('cfg.mirrorCustomDesc') },
  ]
}

export function MirrorSelect(props: {
  t: T
  value: string
  locked: boolean
  error: string | undefined
  onChange(value: string): void
}): React.JSX.Element {
  const { t } = props
  const pick = mirrorPick(props.value)
  const options = mirrorOptions(t)
  return (
    <span className={css.mirror}>
      {props.locked ? (
        <span className={css.hostLocked}>
          {pick === 'custom'
            ? props.value
            : (options.find((option) => option.value === pick)?.label ?? props.value)}
        </span>
      ) : (
        <Select<MirrorPick>
          t={t}
          label={t('cfg.downloadMirror')}
          value={pick}
          options={options}
          proseDesc
          testId="wl-cfg-downloadMirror"
          onChange={(next) => props.onChange(mirrorValue(next, props.value))}
        />
      )}
      {pick === 'custom' && !props.locked && (
        <input
          className={cx(ui.input, ui.mono, css.mirrorInput)}
          value={props.value}
          spellCheck={false}
          autoComplete="off"
          placeholder="https://"
          aria-label={t('cfg.mirrorCustomDesc')}
          aria-invalid={props.error !== undefined}
          data-wl-tip={props.error}
          data-testid="wl-cfg-downloadMirror-custom"
          onChange={(event) => props.onChange(event.currentTarget.value)}
        />
      )}
    </span>
  )
}
