/**
 * dsh-workflow-lite — 主机侧有界并发辅助：批量读磁盘文件时并行推进、同时不把文件句柄一次打满。
 *
 * @module @xiaoso/dsh-workflow-lite/host/store/concurrency
 */

/** 同时读几个文件（几百份文件时串行太慢，一下全开又可能撞上打开文件数的上限）。 */
export const READ_AHEAD = 16

/** 按 `items` 的次序给出结果，同时最多 `limit` 个在跑。 */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await run(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
