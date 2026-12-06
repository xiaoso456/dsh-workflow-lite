/**
 * dsh-workflow-lite — 工具返回值里的时刻：一律写成本机时间的「YYYY-MM-DD HH:mm:ss」，模型照着念给用户。
 * @module @xiaoso/dsh-workflow-lite/host/tool/stamp
 */

/** 本机时间的「YYYY-MM-DD HH:mm:ss」。 */
export function stamp(ms: number): string {
  const date = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
