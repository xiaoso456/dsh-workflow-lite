/**
 * dsh-workflow-lite — 步骤属性面板里的「执行设置」：这一步跑起来时怎么办的一组选项。
 *
 * 「微停」：这一步做完先停下，等用户看过产出再往下走。开着写 `pauseAfter: true`，
 * 关掉把这一项去掉（缺省不写盘，老文件逐字节不变）。一行开关（{@link SwitchRow}）。
 * 执行者：派出去做这一步的子代理、队员用哪个预设、模型、思考强度（{@link ExecutorRows}），设了就由插件派发。
 * 细节和冲突按项写进小标题后面的「?」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/RunSettingsField
 */

import type { ExecutionMode, NodeData } from '../../../shared/types.ts'
import { useAgentCatalog } from '../../app/agents.ts'
import type { HostAccess } from '../../app/host.ts'
import type { T } from '../../i18n.ts'
import type { Edit } from '../../model/editor.ts'
import { HelpList } from '../kit/HelpTip.tsx'
import { FieldHead } from '../panel/FieldHead.tsx'
import ins from '../panel/panel.module.css'
import { SwitchRow } from '../panel/SwitchRow.tsx'
import { ExecutorRows } from './ExecutorFields.tsx'

export function RunSettingsField(props: {
  t: T
  /** 步骤 id（改的是这一份 `data`）。 */
  id: string
  data: NodeData
  /** 工作流的执行方式（执行者设置只在派得出执行者的两种方式下生效）。 */
  mode: ExecutionMode | undefined
  /** 读能选的预设、模型。 */
  host: HostAccess
  onEdit(edit: Edit): void
}): React.JSX.Element {
  const { t } = props
  const catalog = useAgentCatalog(props.host.agents)
  const patch = (change: Pick<NodeData, 'preset' | 'model'>): void =>
    props.onEdit({ type: 'patchNode', id: props.id, patch: change })
  return (
    <section className={ins.field} data-testid="wl-ins-run-settings">
      <FieldHead
        title={t('ins.runSettings')}
        helpTestId="wl-ins-run-settings-help"
        help={
          <HelpList
            t={t}
            keys={[
              'ins.pauseAfterHelp',
              'ins.pauseAfterConflict',
              'ins.executorHelp',
              'ins.executorHelpMode',
            ]}
          />
        }
      />
      <SwitchRow
        on={props.data.pauseAfter === true}
        title={t('ins.pauseAfter')}
        desc={t('ins.pauseAfterDesc')}
        testId="wl-pause-after"
        onToggle={(on) =>
          props.onEdit({
            type: 'patchNode',
            id: props.id,
            patch: { pauseAfter: on ? true : undefined },
          })
        }
      />
      <ExecutorRows
        t={t}
        data={props.data}
        mode={props.mode}
        catalog={catalog}
        onPreset={(preset) => patch({ preset })}
        onModel={(model) => patch({ model })}
      />
    </section>
  )
}
