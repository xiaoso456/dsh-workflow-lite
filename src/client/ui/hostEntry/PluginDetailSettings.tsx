/**
 * dsh-workflow-lite — DSH「插件」页里本插件详情下的设置：只有「在侧边栏显示入口」一项，其余在工作流中心「设置」里。
 *
 * 长在宿主的页面里，所以用宿主的开关和配色（`--dsw-*`），不套本插件的主题。
 * 一项开关不设「保存」：拨一下就存，存不下开关弹回去、标题旁说原因。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hostEntry/PluginDetailSettings
 */

import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { PluginConfigView } from '../../../shared/wire/config.ts'
import { type SidebarEntry, saveSidebarEntry } from '../../app/sidebarEntry.ts'
import type { T } from '../../i18n.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../rpc.ts'
import css from './pluginDetail.module.css'

/** 客户端入口注入的那几样。 */
export interface PluginDetailInjected {
  rpc: WorkflowLiteRpc
  entry: SidebarEntry
}

export function PluginDetailSettings(
  props: PluginDetailInjected & {
    /** 宿主给的：`summary` 是卡片上的一行，`page` 才是详情页里的设置。 */
    view: 'summary' | 'page'
    t: unknown
  },
): React.JSX.Element | null {
  const t = props.t as T
  const { rpc, entry } = props
  const descId = useId()
  const on = useSyncExternalStore(entry.subscribe, entry.get, entry.get)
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
        entry.set(view.values.sidebarEntry)
      })
      .catch((caught: unknown) => {
        if (live) setError(errorMessage(caught))
      })
    return () => {
      live = false
    }
  }, [rpc, entry])

  if (props.view !== 'page') return null
  const locked = config !== null && !config.writable
  const toggle = (next: boolean): void => {
    setSaving(true)
    setError(null)
    saveSidebarEntry(rpc, next)
      .then((view) => {
        setConfig(view)
        entry.set(view.values.sidebarEntry)
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setSaving(false))
  }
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
      <div className={css.row}>
        <div className={css.text}>
          <span className={css.label}>{t('cfg.sidebarEntry')}</span>
          <span id={descId} className={css.desc}>
            {t('cfg.sidebarEntryDesc')}
          </span>
        </div>
        <span className={css.control} data-testid="wl-plugin-detail-sidebarEntry">
          <Switch
            checked={on}
            onChange={toggle}
            label={t('cfg.sidebarEntry')}
            disabled={saving || locked}
            describedBy={descId}
          />
        </span>
      </div>
      <p className={css.more}>{t('cfg.detailMore')}</p>
    </div>
  )
}
