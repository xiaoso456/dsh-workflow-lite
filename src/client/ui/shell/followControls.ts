/**
 * dsh-workflow-lite — 派生图顶栏的暂停 / 继续：什么时候显示、哪个能点。
 *
 * 纯函数（不碰 React）：画布顶栏按它决定按钮的显示与禁用，测试直接调（项目没有 React 渲染测试）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/followControls
 */

import type { LocaleKey } from '../../i18n.ts'

/** 派生图顶栏的暂停 / 继续。 */
export interface FollowControl {
  onPause(): void
  onResume(): void
  /** 实例所属会话的 agent 在跑；`undefined` = 没有实例会话（不知道状态）。 */
  running?: boolean
  /** 任务已完成 / 已归档：不显示暂停 / 继续，走只读提示。 */
  completed?: boolean
}

/** 顶栏显示暂停 / 继续：只在派生图、且任务没完成时（完成态走只读提示）。 */
export function followModeOn(
  blocked: LocaleKey | null,
  follow: FollowControl | undefined,
): boolean {
  return blocked === 'launch.followOnly' && follow !== undefined && follow.completed !== true
}

/** 两个按钮能不能点：运行中只有暂停、空闲只有继续、没有实例会话两个都不点。 */
export function followButtonEnabled(running: boolean | undefined): {
  pause: boolean
  resume: boolean
} {
  return { pause: running === true, resume: running === false }
}
