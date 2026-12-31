/**
 * dsh-workflow-lite — 工作流中心「设置」页的状态：读插件设置、在草稿上改、一次保存。
 *
 * - 输入框里的数字先按文字存（打字途中可以是空的），保存时才换成数；「读取上限」给人看 KB，存的是字节。
 * - 保存时只送改了的几项：改回默认值的发「恢复」（删掉 profile 里那一项），其余发「设成」。
 * - 别处先改过（修订号对不上）：重新读一遍，草稿留着，告诉人再保存一次。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/usePluginConfig
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { isMirrorSetting } from '../../shared/remoteLink.ts'
import { isListenHost } from '../../shared/triggerHttp.ts'
import {
  OUTPUT_LINES,
  PLUGIN_CONFIG_KEYS,
  type PluginConfigKey,
  type PluginConfigValues,
  type PluginConfigView,
  RESTART_CONFIG_KEYS,
} from '../../shared/wire/config.ts'
import type { LocaleKey, T } from '../i18n.ts'
import { errorCode, errorMessage, type WorkflowLiteRpc } from '../rpc.ts'

/** 草稿：文字框里的原样。 */
export interface ConfigDraft {
  dataDir: string
  maxNodes: string
  saveDebounceMs: string
  /** 以 KB 计。 */
  maxResultBytes: string
  installSkill: boolean
  sidebarEntry: boolean
  toolOnDemand: boolean
  triggerPort: string
  triggerHost: string
  /** 程序的完整路径；空串 = 系统默认。 */
  triggerShell: string
  triggerOutputLines: string
  /** 空 = 不用；`jsdelivr`；或地址前缀（自定义时是输入框里的原样）。 */
  downloadMirror: string
}

export type ConfigErrors = Partial<Record<PluginConfigKey, string>>

export interface PluginConfigState {
  view: PluginConfigView | null
  draft: ConfigDraft | null
  /** 读不出来时的原因。 */
  loadError: string | null
  errors: ConfigErrors
  /** 和已保存的值不一样的几项。 */
  dirty: PluginConfigKey[]
  busy: boolean
  notice: { tone: 'ok' | 'error'; text: string } | null
  edit<K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]): void
  /** 草稿里这一项换回默认值（保存后生效）。 */
  toDefault(key: PluginConfigKey): void
  discard(): void
  save(): Promise<void>
}

/** 开关类的几项。 */
export type BooleanKey = 'installSkill' | 'sidebarEntry' | 'toolOnDemand'

export type NumberKey =
  | 'maxNodes'
  | 'saveDebounceMs'
  | 'maxResultBytes'
  | 'triggerPort'
  | 'triggerOutputLines'

const MIN: Record<NumberKey, number> = {
  maxNodes: 1,
  saveDebounceMs: 0,
  maxResultBytes: 1,
  triggerPort: 1024,
  triggerOutputLines: OUTPUT_LINES.min,
}

const MAX: Partial<Record<NumberKey, number>> = {
  triggerPort: 65535,
  triggerOutputLines: OUTPUT_LINES.max,
}

/** 数字框能填的范围（给人看的提示用）。 */
export function numberRange(key: NumberKey): { min: number; max?: number } {
  const max = MAX[key]
  return max === undefined ? { min: MIN[key] } : { min: MIN[key], max }
}

/** − / +、↑↓、滚轮一步走多少（Shift 走十步）：毫秒按 50 走，读取上限按 64 KB 走。 */
const STEP: Record<NumberKey, number> = {
  maxNodes: 10,
  saveDebounceMs: 50,
  maxResultBytes: 64,
  triggerPort: 1,
  triggerOutputLines: 50,
}

/** 走一步到哪：不在整步上的先落到最近的整步（400 → 410，405 往上是 410、往下是 400）。 */
export function stepNumber(key: NumberKey, value: number, dir: 1 | -1, big: boolean): number {
  const step = STEP[key] * (big ? 10 : 1)
  return dir > 0 ? Math.floor(value / step) * step + step : Math.ceil(value / step) * step - step
}

export function toDraft(values: PluginConfigValues): ConfigDraft {
  return {
    dataDir: values.dataDir,
    maxNodes: String(values.maxNodes),
    saveDebounceMs: String(values.saveDebounceMs),
    maxResultBytes: String(Math.round(values.maxResultBytes / 1024)),
    installSkill: values.installSkill,
    sidebarEntry: values.sidebarEntry,
    toolOnDemand: values.toolOnDemand,
    triggerPort: String(values.triggerPort),
    triggerHost: values.triggerHost,
    triggerShell: values.triggerShell,
    triggerOutputLines: String(values.triggerOutputLines),
    downloadMirror: values.downloadMirror,
  }
}

/**
 * 草稿 → 值。`saved` 用来认「读取上限没动过」：KB 四舍五入回去和原来的字节数对不上时，原值照留。
 * @returns 有错的项给出原因；没错的项给出值。
 */
export function fromDraft(
  draft: ConfigDraft,
  saved: PluginConfigValues,
  t: T,
): { values: PluginConfigValues; errors: ConfigErrors } {
  const errors: ConfigErrors = {}
  // 默认 shell 是从下拉里选的（自己挑的程序宿主认过），不用再查。
  const values: PluginConfigValues = {
    ...saved,
    installSkill: draft.installSkill,
    sidebarEntry: draft.sidebarEntry,
    toolOnDemand: draft.toolOnDemand,
    triggerShell: draft.triggerShell,
  }
  const dataDir = draft.dataDir.trim()
  if (dataDir === '') errors.dataDir = t('cfg.required')
  else values.dataDir = dataDir
  if (isListenHost(draft.triggerHost)) values.triggerHost = draft.triggerHost
  else errors.triggerHost = t('cfg.host.invalid')
  const mirror = draft.downloadMirror.trim()
  if (isMirrorSetting(mirror)) values.downloadMirror = mirror
  else errors.downloadMirror = t('cfg.mirrorInvalid')
  for (const key of [
    'maxNodes',
    'saveDebounceMs',
    'maxResultBytes',
    'triggerPort',
    'triggerOutputLines',
  ] as const) {
    const text = draft[key].trim()
    if (text === '') {
      errors[key] = t('cfg.required')
      continue
    }
    if (!/^\d+$/u.test(text)) {
      errors[key] = t('cfg.int')
      continue
    }
    const number = Number(text)
    if (number < MIN[key]) {
      errors[key] = t('cfg.min').replace('{n}', String(MIN[key]))
      continue
    }
    const max = MAX[key]
    if (max !== undefined && number > max) {
      errors[key] = t('cfg.max').replace('{n}', String(max))
      continue
    }
    if (key !== 'maxResultBytes') values[key] = number
    else if (text !== toDraft(saved).maxResultBytes) values.maxResultBytes = number * 1024
  }
  return { values, errors }
}

export function usePluginConfig(
  rpc: WorkflowLiteRpc,
  t: T,
  onSaved: () => void,
): PluginConfigState {
  const [view, setView] = useState<PluginConfigView | null>(null)
  const [draft, setDraft] = useState<ConfigDraft | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<PluginConfigState['notice']>(null)
  const outer = useRef({ t, onSaved })
  outer.current = { t, onSaved }

  useEffect(() => {
    let live = true
    rpc
      .call('config/get', {})
      .then((loaded) => {
        if (!live) return
        setView(loaded)
        setDraft(toDraft(loaded.values))
      })
      .catch((caught: unknown) => {
        if (live) setLoadError(errorMessage(caught))
      })
    return () => {
      live = false
    }
  }, [rpc])

  // 成功的提示 4 秒后收起；错误留着，直到下一次动作。
  useEffect(() => {
    if (notice?.tone !== 'ok') return
    const timer = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const parsed = view !== null && draft !== null ? fromDraft(draft, view.values, t) : null
  const dirty =
    parsed === null || view === null
      ? []
      : PLUGIN_CONFIG_KEYS.filter(
          (key) => parsed.errors[key] !== undefined || parsed.values[key] !== view.values[key],
        )

  const edit = useCallback(<K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]): void => {
    setDraft((current) => (current === null ? current : { ...current, [key]: value }))
  }, [])

  const toDefault = useCallback(
    (key: PluginConfigKey): void => {
      if (view === null) return
      const defaults = toDraft(view.defaults)
      setDraft((current) => (current === null ? current : { ...current, [key]: defaults[key] }))
    },
    [view],
  )

  const discard = useCallback((): void => {
    if (view !== null) setDraft(toDraft(view.values))
  }, [view])

  const save = useCallback(async (): Promise<void> => {
    if (view === null || draft === null) return
    const { t: tr, onSaved: saved } = outer.current
    const next = fromDraft(draft, view.values, tr)
    if (Object.keys(next.errors).length > 0) return
    const changed = PLUGIN_CONFIG_KEYS.filter((key) => next.values[key] !== view.values[key])
    if (changed.length === 0) return
    const set: Partial<PluginConfigValues> = {}
    const reset: PluginConfigKey[] = []
    for (const key of changed) {
      if (next.values[key] === view.defaults[key] && view.overridden.includes(key)) reset.push(key)
      else Object.assign(set, { [key]: next.values[key] })
    }
    setBusy(true)
    try {
      const result = await rpc.call('config/set', { revision: view.revision, set, reset })
      setView(result)
      setDraft(toDraft(result.values))
      const restart = changed.filter((key) => RESTART_CONFIG_KEYS.includes(key))
      setNotice({
        tone: 'ok',
        text:
          restart.length === 0
            ? tr('cfg.saved')
            : tr('cfg.savedRestart').replace(
                '{keys}',
                restart.map((key) => tr(LABEL[key])).join('、'),
              ),
      })
      saved()
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught) })
      if (errorCode(caught) === 'conflict') {
        // 别处先改过：换上最新的修订号与已保存的值，草稿不动，人再点一次保存就行。
        await rpc
          .call('config/get', {})
          .then(setView)
          .catch(() => {})
      }
    } finally {
      setBusy(false)
    }
  }, [rpc, view, draft])

  return {
    view,
    draft,
    loadError,
    errors: parsed?.errors ?? {},
    dirty,
    busy,
    notice,
    edit,
    toDefault,
    discard,
    save,
  }
}

/** 各项的名字（提示里拼「数据目录、给模型的使用指南要重启」用）。 */
export const LABEL = {
  dataDir: 'cfg.dataDir',
  maxNodes: 'cfg.maxNodes',
  saveDebounceMs: 'cfg.saveDebounce',
  maxResultBytes: 'cfg.maxResult',
  installSkill: 'cfg.skill',
  triggerPort: 'cfg.triggerPort',
  triggerHost: 'cfg.triggerHost',
  triggerShell: 'cfg.triggerShell',
  triggerOutputLines: 'cfg.triggerOutputLines',
  downloadMirror: 'cfg.downloadMirror',
  sidebarEntry: 'cfg.sidebarEntry',
  toolOnDemand: 'cfg.toolOnDemand',
} as const satisfies Record<PluginConfigKey, LocaleKey>
