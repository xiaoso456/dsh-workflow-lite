/**
 * dsh-workflow-lite — 上次读远端的情况（{@link ReadStatus}）怎么记、怎么列：「发现」的来源和导入后记住的来源同一套。
 *
 * - 读到了：记下读的时间和读到的时间，清掉上次的原因，换上这次和镜像的关系；
 * - 没读到：记下读的时间、原因和是不是没连通；上次读到的时间（和内容）照留，和镜像的关系去掉。
 *
 * @module @xiaoso/dsh-workflow-lite/host/remote/readStatus
 */

import type { MirrorUse, ReadStatus } from '../../shared/wire/remote.ts'
import { isUnreachable } from './download.ts'

/** 读到了（改的就是 `target`，回它方便接着写）。`mirror`：这次和镜像的关系，没经镜像不给。 */
export function markRead<S extends ReadStatus>(
  target: S,
  now: number,
  mirror: MirrorUse | undefined,
): S {
  target.checkedAt = now
  target.okAt = now
  delete target.error
  delete target.unreachable
  if (mirror === undefined) delete target.mirror
  else target.mirror = mirror
  return target
}

/** 没读到（改的就是 `target`，回它方便接着写）。 */
export function markFailed<S extends ReadStatus>(
  target: S,
  now: number,
  error: { message: string; detail?: Record<string, unknown> },
): S {
  target.checkedAt = now
  target.error = error.message
  delete target.mirror
  if (isUnreachable(error)) target.unreachable = true
  else delete target.unreachable
  return target
}

/** 列出来时带上的那几项（没有的不给）。 */
export function readStatusOf(status: ReadStatus): ReadStatus {
  return {
    ...(status.checkedAt === undefined ? {} : { checkedAt: status.checkedAt }),
    ...(status.okAt === undefined ? {} : { okAt: status.okAt }),
    ...(status.error === undefined ? {} : { error: status.error }),
    ...(status.unreachable === true ? { unreachable: true as const } : {}),
    ...(status.mirror === undefined ? {} : { mirror: status.mirror }),
  }
}
