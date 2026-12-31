/**
 * dsh-workflow-lite — 会话页之外的两个入口：DSH 左侧边栏的「工作流」页面，以及「插件」页里本插件详情下的设置。
 *
 * - 侧边栏页面挂在宿主的主区（`main`），就是会话页那张工作流视图，只是不绑会话（执行时选工作区）。
 *   侧边栏那一行跟着插件设置 `sidebarEntry` 挂上、摘下；页面本身一直挂着，正看着时关掉不会把页面抽走。
 * - 插件详情只放几项开关和去工作流中心「设置」的链接（见 `app/pluginSwitches.ts`；`plugins.bundle.config`，按包名挂）。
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
import { CONFIG_ROW_ID, PACKAGE_NAME } from '../shared/identity.ts'
import type { Desktop } from './app/desktop.ts'
import { createHubRequest } from './app/hubRequest.ts'
import { type PluginSwitches, switchesFromForm } from './app/pluginSwitches.ts'
import type { SessionBridge } from './app/sessions.ts'
import { PAGE_PLACE } from './app/viewPlace.ts'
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

export interface HostEntryDeps {
  rpc: WorkflowLiteRpc
  sessions: SessionBridge
  desktop: Desktop
  switches: PluginSwitches
}

/** 当前界面语言下的一句（槽位的名字是 thunk，每次读取时重新求值，切语言不用重新注册）。 */
function label(ctx: ClientContext, key: keyof typeof zh): () => string {
  return () => (ctx.locale.getLocale().active.startsWith('zh') ? zh[key] : en[key])
}

export function registerHostEntries(ctx: ClientContext, deps: HostEntryDeps): void {
  const { rpc, sessions, desktop, switches } = deps
  const hubRequest = createHubRequest()

  // 那几项开关（侧边栏那一行看其中一项）：启动读一次插件设置；有设置表单服务时跟着它（哪里改的都当场跟上）。
  rpc
    .call('config/get', {})
    .then((view) => switches.set(view.values))
    .catch(() => {})
  ctx.inject(['configForms'], (sub) => {
    const form = sub.configForms.get<unknown>(CONFIG_ROW_ID)
    const sync = (): void => switches.set(switchesFromForm(form.getSnapshot()))
    sub.effect(() => {
      sync()
      return form.subscribe(sync)
    }, 'workflow-lite: plugin switches')
  })

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: (): WorkflowViewInjected => ({
          rpc,
          place: PAGE_PLACE,
          sessions,
          desktop,
          hubRequest,
        }),
      },
      WorkflowView,
    ),
  )

  ctx.slots.inject('sidebar.panellist', () => {
    let off: (() => void) | null = null
    const sync = (): void => {
      if (switches.get().sidebarEntry) {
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
    const stop = switches.subscribe(sync)
    sync()
    return () => {
      stop()
      off?.()
      off = null
    }
  })

  ctx.inject(['layout'], (sub) => {
    /** 切到侧边栏页面，直接停在工作流中心「设置」（侧边栏那一行关着也能去）。 */
    const openSettings = (): void => {
      sub.layout.selectPanel(PANEL_ID)
      hubRequest.settings()
    }
    sub.slots.inject('plugins.bundle.config', () =>
      sub.slots.register(
        {
          name: 'plugins.bundle.config',
          key: PACKAGE_NAME,
          locale: NS,
          inject: (): PluginDetailInjected => ({ rpc, switches, openSettings }),
        },
        PluginDetailSettings,
      ),
    )
  })
}
