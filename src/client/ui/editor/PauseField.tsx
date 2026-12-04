/**
 * dsh-workflow-lite — 属性面板里的微停开关：这一步做完先停下，等用户看过产出再往下走。
 *
 * 只有开 / 关两态：开着写 \`true\`，关掉把这一项去掉（缺省不写盘，老文件逐字节不变）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/PauseField
 */

import type { NodeData } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { Edit } from '../../model/editor.ts'
import { cx } from '../kit/cx.ts'
import ui from '../kit/ui.module.css'
import { Checkbox } from '../motion/marks.tsx'
import ins from '../panel/panel.module.css'
import css from './pauseField.module.css'

export function PauseField(props: {
  t: T
  /** 步骤 id（改的是这一份 `data`）。 */
  id: string
  data: NodeData
  onEdit(edit: Edit): void
}): React.JSX.Element {
  const on = props.data.pauseAfter === true
  return (
    <section className={ins.field} data-testid="wl-ins-pause-after">
      <label className={cx(css.row, ui.fillOn)} data-on={on}>
        <Checkbox
          className={css.check}
          checked={on}
          data-testid="wl-pause-after"
          onChange={(event) =>
            props.onEdit({
              type: 'patchNode',
              id: props.id,
              patch: { pauseAfter: event.currentTarget.checked ? true : undefined },
            })
          }
        />
        <span className={ins.pickText}>
          <span className={ins.detailTitle}>{props.t('ins.pauseAfter')}</span>
        </span>
      </label>
      <p className={ins.help}>{props.t('ins.pauseAfterHint')}</p>
    </section>
  )
}
