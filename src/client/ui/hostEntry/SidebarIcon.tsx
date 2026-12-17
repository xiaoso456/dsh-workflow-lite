/**
 * dsh-workflow-lite — DSH 左侧边栏「工作流」那一行的图标（行本身、名字、选中态都是宿主画的）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hostEntry/SidebarIcon
 */

import { Icon } from '../kit/Icon.tsx'

export function SidebarIcon(props: { size: number }): React.JSX.Element {
  return <Icon name="hub" size={props.size} />
}
