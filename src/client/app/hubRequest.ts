/**
 * dsh-workflow-lite — 从别的页面（插件详情）请侧边栏的「工作流」页面打开工作流中心的「设置」。
 *
 * 页面可能还没挂上：先记下来，它挂上时取走；已经挂着就当场收到。一次请求只用一次。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/hubRequest
 */

export interface HubRequest {
  /** 请求打开「设置」。 */
  settings(): void
  /**
   * 页面收请求：等着的那次当场给，之后的来一次给一次。
   * @returns 停止接收。
   */
  receive(open: () => void): () => void
}

export function createHubRequest(): HubRequest {
  let pending = false
  let receiver: (() => void) | null = null
  return {
    settings() {
      if (receiver === null) pending = true
      else receiver()
    },
    receive(open) {
      receiver = open
      if (pending) {
        pending = false
        open()
      }
      return () => {
        if (receiver === open) receiver = null
      }
    },
  }
}
