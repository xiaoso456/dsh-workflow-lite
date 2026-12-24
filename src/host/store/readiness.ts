/**
 * dsh-workflow-lite — 数据目录准备好了没有：建目录、升级旧数据，做成之前谁都不能读写工作流。
 *
 * 准备工作要读盘，读盘会失败。失败只该挡住用到数据的那次调用，不该让插件启动不了：
 * 所以路由、工具照常注册，用到数据的入口（画布 RPC、工具、触发器的每一轮）先来这里问一声。
 * 没准备好就不放行：旧图还没补上 ID 时让人改图，会和升级记录对不上。
 * @module @xiaoso/dsh-workflow-lite/host/store/readiness
 */

import { ioError, type Outcome, ok } from './repoResult.ts'

/** 问一声数据能不能用：能用回 `ok`，不能用回原因。不抛。 */
export type DataReady = () => Promise<Outcome<null>>

/**
 * 做成一次之后一直回 `ok`；正在做时一起等同一次；上次没做成，下一个来问的重新做。
 * @param prepare - 准备数据目录（可以重复做）；失败可以回 `Outcome`，也可以抛。
 * @param warn - 记日志；连着几次原因一样只记一次。
 */
export function createDataReady(
  prepare: () => Promise<Outcome<unknown>>,
  warn: (message: string) => void,
): DataReady {
  let current: Promise<Outcome<null>> | undefined
  let warned: string | undefined

  const attempt = async (): Promise<Outcome<null>> => {
    let outcome: Outcome<unknown>
    try {
      outcome = await prepare()
    } catch (error) {
      outcome = ioError('准备工作流数据', error)
    }
    if (outcome.ok) return ok(null)
    current = undefined
    if (outcome.error.message !== warned) {
      warned = outcome.error.message
      warn(`工作流数据还不能用，下次用到时重试：${warned}`)
    }
    return outcome
  }

  return () => {
    current ??= attempt()
    return current
  }
}
