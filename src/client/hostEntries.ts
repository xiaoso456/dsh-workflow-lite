/**
 * dsh-workflow-lite — 会话页之外的两个入口：DSH 左侧边栏的「工作流」页面，以及「插件」页里本插件详情下的设置。
 *
 * - 侧边栏页面挂在宿主的主区（`main`），就是会话页那张工作流视图，只是不绑会话（执行时选工作区）。
 *   侧边栏那一行跟着插件设置 `sidebarEntry` 挂上、摘下；页面本身一直挂着，正看着时关掉不会把页面抽走。
 * - 插件详情只放「在侧边栏显示入口」一项（`plugins.bundle.config`，按包名挂）。
 *
 * 每样都等宿主的那个槽位出现了才挂：精简的 profile 里没有侧边栏或插件页，就少这个入口，别的照常。
 *
 * @module @xiaoso/dsh-workflow-lite/client/hostEntries
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
// 只借类型：把侧边栏、插件页、设置表单服务的槽位与服务声明合并进来（运行时会被擦除）。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { Desktop } from './app/desktop.ts'
import type { SessionBridge } from './app/sessions.ts'
import { entryFromForm, type SidebarEntry } from './app/sidebarEntry.ts'
import { en, NS, zh } from './i18n.ts'
import type { WorkflowLiteRpc } from './rpc.ts'
import {
  type PluginDetailInjected,
  PluginDetailSettings,
} from './ui/hostEntry/PluginDetailSettings.tsx'
import { SidebarIcon } from './ui/hostEntry/SidebarIcon.tsx'
import { WorkflowView, type WorkflowViewInjected } from './ui/shell/WorkflowView.tsx'

/** 侧边栏那一行和它打开的主区页面共用的 id。 */
const PANEL_ID = 'workflow-lite' as MainPanelId

/** 插件页按包名找详情下的设置。 */
const PACKAGE = '@xiaoso/dsh-workflow-lite'

/** 插件设置在 profile 里那一行的 id（`cordis.patch.yml` 的 `insert.id`）。 */
const CONFIG_ROW = 'workflow-lite'

export interface HostEntryDeps {
  rpc: WorkflowLiteRpc
  sessions: SessionBridge
  desktop: Desktop
  entry: SidebarEntry
}

/** 当前界面语言下的一句（槽位的名字是 thunk，每次读取时重新求值，切语言不用重新注册）。 */
function label(ctx: ClientContext, key: keyof typeof zh): () => string {
  return () => (ctx.locale.getLocale().active.startsWith('zh') ? zh[key] : en[key])
}

export function registerHostEntries(ctx: ClientContext, deps: HostEntryDeps): void {
  const { rpc, sessions, desktop, entry } = deps

  // 侧边栏一行开不开：启动读一次插件设置；有设置表单服务时跟着它（哪里改的都当场跟上）。
  rpc
    .call('config/get', {})
    .then((view) => entry.set(view.values.sidebarEntry))
    .catch(() => {})
  ctx.inject(['configForms'], (sub) => {
    const form = sub.configForms.get<unknown>(CONFIG_ROW)
    const sync = (): void => {
      const value = entryFromForm(form.getSnapshot())
      if (value !== undefined) entry.set(value)
    }
    sub.effect(() => {
      sync()
      return form.subscribe(sync)
    }, 'workflow-lite: sidebar entry setting')
  })

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: (): WorkflowViewInjected => ({ rpc, sessions, desktop }),
      },
      WorkflowView,
    ),
  )

  ctx.slots.inject('sidebar.panellist', () => {
    let off: (() => void) | null = null
    const sync = (): void => {
      if (entry.get()) {
        off ??= ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            // 排在「自动化任务」（10）后面。
            order: 20,
            locale: NS,
            label: label(ctx, 'tab.label'),
          },
          SidebarIcon,
        )
      } else {
        off?.()
        off = null
      }
    }
    const stop = entry.subscribe(sync)
    sync()
    return () => {
      stop()
      off?.()
      off = null
    }
  })

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: PACKAGE,
        locale: NS,
        inject: (): PluginDetailInjected => ({ rpc, entry }),
      },
      PluginDetailSettings,
    ),
  )
}
