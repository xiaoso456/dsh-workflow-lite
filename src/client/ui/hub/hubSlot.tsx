/**
 * dsh-workflow-lite — 工作流中心常驻页签槽位：把激活态广播给子树，隐藏期间跳过重绘与布局绘制。
 *
 * 隐藏态用 `visibility: hidden` + `content-visibility: hidden`（不写 `inert`：
 * Blink 的 `inert` 是继承样式位，翻一次会强制重算整个隐藏子树几千个节点的样式；
 * `visibility: hidden` 本身就已从焦点序、指针命中和无障碍树里彻底屏蔽，且保留滚动位置与布局缓存）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/hubSlot
 */

import { createContext, memo, useContext } from 'react'
import type { KeptHubPage } from '../../model/hubSwitch.ts'
import css from './hubDialog.module.css'

const HubSlotActive = createContext(true)

/** 当前组件所在的工作流中心槽位是否激活可见（不在工作流中心内时恒为 `true`）。 */
export function useHubSlotActive(): boolean {
  return useContext(HubSlotActive)
}

/**
 * 常驻槽位内容屏障：隐藏期间跳过 React 子树重渲染（同 `WorkflowSwitcher` 的 `SwitcherMenu`），
 * 避免切换其他页签或宿主会话列表刷新时对看不见的列表做无用功。
 */
const KeepSlot = memo(
  function KeepSlot(props: { active: boolean; children: React.ReactNode }): React.JSX.Element {
    return <>{props.children}</>
  },
  (prev, next) => !prev.active && !next.active,
)

export function HubSlot(props: {
  page: KeptHubPage
  active: boolean
  dir?: 'forward' | 'backward'
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={css.slot}
      data-active={props.active ? 'true' : 'false'}
      data-dir={props.active ? props.dir : undefined}
      data-hub-page={props.page}
      aria-hidden={props.active ? undefined : true}
    >
      <HubSlotActive.Provider value={props.active}>
        <KeepSlot active={props.active}>{props.children}</KeepSlot>
      </HubSlotActive.Provider>
    </div>
  )
}
