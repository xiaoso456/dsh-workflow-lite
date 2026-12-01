/**
 * dsh-workflow-lite — 线格式：`follow/*`（跟随 SpecRune 任务的派生图的暂停 / 继续）。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/wire/follow
 */

/** 派生图上只有两个动作：暂停正在跑的一轮、发一句「继续」进去。 */
export type FollowAction = 'pause' | 'resume'

export interface FollowControlRequest {
  action: FollowAction
  /** 派生图的图名（`graph/list` 里的那一项）。 */
  workflow: string
  /** 哪个会话（没有实例记录时用它；有实例时以实例记录的会话为准）。 */
  session?: string
}

export interface FollowControlResponse {
  action: FollowAction
  /** 继续时发进去的那句话（暂停时是给人看的结果）。 */
  message: string
}
