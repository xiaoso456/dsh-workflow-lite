/**
 * dsh-workflow-lite 测试用：取一个按用例一定在的值（`find`、`Map.get`、`at(-1)`、可空字段）。
 * 取不到就当场失败，不往下走到「读不了 undefined 的属性」才报。
 *
 * @module @xiaoso/dsh-workflow-lite/tests/support/need
 */

/**
 * 断言值存在并收窄类型。
 * @param value 要取的值。
 * @returns 去掉 `null` / `undefined` 之后的值。
 */
export function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error(`测试里应当存在的值是 ${value}`)
  return value
}
