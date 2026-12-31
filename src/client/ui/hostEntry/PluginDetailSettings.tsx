/**
 * dsh-workflow-lite — DSH「插件」页里本插件详情下的设置：只放几项开关（见 `app/pluginSwitches.ts`），其余在工作流中心「设置」里。
 *
 * 长在宿主的页面里，所以用宿主的开关和配色（`--dsw-*`），不套本插件的主题。
 * 开关不设「保存」：拨一下就存，存不下开关弹回去、标题旁说原因。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hostEntry/PluginDetailSettings
 */

import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { PluginConfigView } from '../../../shared/wire/config.ts'
import {
  type PluginSwitches,
  SWITCH_KEYS,
  type SwitchKey,
  savePluginSwitch,
} from '../../app/pluginSwitches.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../rpc.ts'
import css from './pluginDetail.module.css'

/** 客户端入口注入的那几样。 */
export interface PluginDetailInjected {
  rpc: WorkflowLiteRpc
  switches: PluginSwitches
  /** 去工作流中心「设置」。 */
  openSettings(): void
}

const TEXT: Record<SwitchKey, { label: LocaleKey; desc: LocaleKey }> = {
  sidebarEntry: { label: 'cfg.sidebarEntry', desc: 'cfg.sidebarEntryDesc' },
  toolOnDemand: { label: 'cfg.toolOnDemand', desc: 'cfg.toolOnDemandDesc' },
}

export function PluginDetailSettings(
  props: PluginDetailInjected & {
    /** 宿主给的：`summary` 是卡片上的一行，`page` 才是详情页里的设置。 */
    view: 'summary' | 'page'
    t: unknown
  },
): React.JSX.Element | null {
  const t = props.t as T
  const { rpc, switches } = props
  const values = useSyncExternalStore(switches.subscribe, switches.get, switches.get)
  /** 改不改得了（读回来之前先当能改）。 */
  const [config, setConfig] = useState<PluginConfigView | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    rpc
      .call('config/get', {})
      .then((view) => {
        if (!live) return
        setConfig(view)
        switches.set(view.values)
      })
      .catch((caught: unknown) => {
        if (live) setError(errorMessage(caught))
      })
    return () => {
      live = false
    }
  }, [rpc, switches])

  if (props.view !== 'page') return null
  const locked = config !== null && !config.writable
  const toggle = (key: SwitchKey, next: boolean): void => {
    setSaving(true)
    setError(null)
    savePluginSwitch(rpc, key, next)
      .then((view) => {
        setConfig(view)
        switches.set(view.values)
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setSaving(false))
  }
  const [before = '', after = ''] = t('cfg.detailMore').split('{settings}')
  const status = saving
    ? t('cfg.detailSaving')
    : error !== null
      ? error
      : locked
        ? t(config.available ? 'cfg.readonly' : 'cfg.unavailable')
        : ''
  return (
    <div className={css.root} data-testid="wl-plugin-detail">
      <header className={css.head}>
        <h2 className={css.title}>{t('cfg.detailTitle')}</h2>
        <span
          className={css.status}
          data-tone={error !== null && !saving ? 'error' : undefined}
          role="status"
        >
          {status}
        </span>
      </header>
      <div className={css.rows}>
        {SWITCH_KEYS.map((key) => (
          <SwitchRow
            key={key}
            name={key}
            label={t(TEXT[key].label)}
            desc={t(TEXT[key].desc)}
            checked={values[key]}
            disabled={saving || locked}
            onChange={(next) => toggle(key, next)}
          />
        ))}
      </div>
      <p className={css.more}>
        {before}
        <button
          type="button"
          className={css.link}
          data-testid="wl-plugin-detail-more"
          onClick={props.openSettings}
        >
          {t('cfg.detailMoreLink')}
        </button>
        {after}
      </p>
    </div>
  )
}

function SwitchRow(props: {
  name: SwitchKey
  label: string
  desc: string
  checked: boolean
  disabled: boolean
  onChange(next: boolean): void
}): React.JSX.Element {
  const descId = useId()
  return (
    <div className={css.row}>
      <div className={css.text}>
        <span className={css.label}>{props.label}</span>
        <span id={descId} className={css.desc}>
          {props.desc}
        </span>
      </div>
      <span className={css.control} data-testid={`wl-plugin-detail-${props.name}`}>
        <Switch
          checked={props.checked}
          onChange={props.onChange}
          label={props.label}
          disabled={props.disabled}
          describedBy={descId}
        />
      </span>
    </div>
  )
}
