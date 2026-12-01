/**
 * dsh-workflow-lite — 顶栏「执行」组的 props 组装。
 *
 * 抽成纯函数（不碰 React）有两个理由：`TopBar` 里逐个字段传给 `<Launch>` 漏过 `follow`
 * （R1-8），改成整组透传就不会再漏；这一层也能直接单测（项目没有 React 渲染测试）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/launchProps
 */

import type { LaunchProps } from './Launch.tsx'

/** `<Launch>` 里由 `launch` 这一组提供的那部分（`t` / `empty` / `onPreview` 由 TopBar 单独给）。 */
export type LaunchControlProps = Pick<
  LaunchProps,
  | 'blocked'
  | 'starting'
  | 'session'
  | 'rows'
  | 'canCreate'
  | 'newChoice'
  | 'agents'
  | 'onRun'
  | 'follow'
>

/**
 * 原样交出 `launch` 这一组：新增字段自动跟着走，不需要在 `TopBar` 再抄一遍。
 * 返回新对象，避免调用方就地改 props。
 */
export function launchControlProps(launch: LaunchControlProps): LaunchControlProps {
  return { ...launch }
}
