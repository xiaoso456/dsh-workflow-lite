/**
 * dsh-workflow-lite — 步骤属性面板里的「执行设置」：这一步跑起来时怎么办的一组选项。
 *
 * 眼下只有「微停」一项：这一步做完先停下，等用户看过产出再往下走。开着写 `pauseAfter: true`，
 * 关掉把这一项去掉（缺省不写盘，老文件逐字节不变）。以后步骤级的选项接着往这一组里排，
 * 每项一行开关（{@link SwitchRow}），细节和冲突按项写进小标题后面的「?」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/RunSettingsField
 */

import type { NodeData } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { Edit } from '../../model/editor.ts'
import { HelpList } from '../kit/HelpTip.tsx'
import { FieldHead } from '../panel/FieldHead.tsx'
import ins from '../panel/panel.module.css'
import { SwitchRow } from '../panel/SwitchRow.tsx'

export function RunSettingsField(props: {
  t: T
  /** 步骤 id（改的是这一份 `data`）。 */
  id: string
  data: NodeData
  onEdit(edit: Edit): void
}): React.JSX.Element {
  const { t } = props
  return (
    <section className={ins.field} data-testid="wl-ins-run-settings">
      <FieldHead
        title={t('ins.runSettings')}
        helpTestId="wl-ins-run-settings-help"
        help={<HelpList t={t} keys={['ins.pauseAfterHelp', 'ins.pauseAfterConflict']} />}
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
    </section>
  )
}
