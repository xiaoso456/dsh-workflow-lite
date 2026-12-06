/**
 * dsh-workflow-lite — 工作流中心页签槽位：把激活态广播给子树，支持「进场 / 退场 / 驻留 / 隐藏」四态平滑交接。
 *
 * - 激活或进场（`active` / `entering`）：正常占位并处于上层，接受交互；
 * - 退场（`leaving`）：旧页暂留底层滑出淡去（不重绘、不接指针、不占测试锚点），播完切回 `hidden`；
 * - 隐藏（`hidden`）：`visibility: hidden` + `content-visibility: hidden`（不写 `inert`，
 *   避免 Blink 继承样式位触发隐藏子树全量重算；`visibility: hidden` 原生屏蔽焦点、指针与无障碍树，并保留滚动位置）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/hubSlot
 */

import { createContext, memo, useContext } from 'react'
import type { HubPage, HubSlideDir, HubSlotPhase } from '../../model/hubSwitch.ts'
import css from './hubDialog.module.css'

const HubSlotActive = createContext(true)

/** 当前组件所在的工作流中心槽位是否激活可见（不在工作流中心内时恒为 `true`）。 */
export function useHubSlotActive(): boolean {
  return useContext(HubSlotActive)
}

/**
 * 常驻槽位内容屏障：
 * - 退场滑出（`leaving`）：完全冻结子树，零 React 重渲染，保证旧页在合成器上丝滑退场；
 * - 落回隐藏（`leaving → hidden`）：放行一次，让页面停掉轮询并卸掉测试锚点（此时容器已 `content-visibility: hidden`）；
 * - 持续隐藏（`hidden → hidden`）：跳过所有重渲染；
 * - 激活可见（`active` / `entering`）：`children` 引用未变时跳过重渲染。
 */
const KeepSlot = memo(
  function KeepSlot(props: { phase: HubSlotPhase; children: React.ReactNode }): React.JSX.Element {
    return <>{props.children}</>
  },
  (prev, next) =>
    next.phase === 'leaving' ||
    (prev.phase === 'hidden' && next.phase === 'hidden') ||
    (prev.phase !== 'hidden' && next.phase !== 'hidden' && prev.children === next.children),
)

export function HubSlot(props: {
  page: HubPage
  phase: HubSlotPhase
  dir?: HubSlideDir
  children: React.ReactNode
}): React.JSX.Element {
  const interactive = props.phase === 'active' || props.phase === 'entering'
  const visible = props.phase !== 'hidden'
  const animated = props.phase === 'entering' || props.phase === 'leaving'
  return (
    <div
      className={css.slot}
      data-active={interactive ? 'true' : 'false'}
      data-phase={props.phase}
      data-dir={animated ? props.dir : undefined}
      data-hub-page={props.page}
      aria-hidden={interactive ? undefined : true}
    >
      {/* 退场期间保持 `true`，避免旧页列表里的 `ListThumb` 在滑出首帧重绘；落回 `hidden` 时再转 `false`。 */}
      <HubSlotActive.Provider value={visible}>
        <KeepSlot phase={props.phase}>{props.children}</KeepSlot>
      </HubSlotActive.Provider>
    </div>
  )
}
