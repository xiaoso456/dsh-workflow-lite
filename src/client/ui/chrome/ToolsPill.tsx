/**
 * dsh-workflow-lite — 顶栏右边改图的那颗药丸（撤销、重做、整理……末尾是「检查」）：模板编辑与实例视图共用。
 *
 * 展示模式里改图的按钮用不上，「检查」还要看：药丸收成只剩「检查」那一颗。「检查」贴着右边不动，
 * 左边那段往它身上收（底面由 {@link useGlide} 用 scaleX 收拢，按钮朝右滑一点淡出）；切回编辑再从它那儿展开。
 * 没有「检查」（空图）时整颗淡出，和原来一样。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/chrome/ToolsPill
 */

import type { ReactNode } from 'react'
import { cx } from '../kit/cx.ts'
import ui from '../kit/ui.module.css'
import { useGlide } from '../motion/exits.tsx'
import css from './topbar.module.css'

/** 底面收拢前等多久：和 `.toolsBody` 收起时的淡出（110ms）配好，淡到一半边才开始走。 */
const FOLD_HOLD_MS = 60

export function ToolsPill(props: {
  /** 展示模式：只留「检查」。 */
  showing: boolean
  /** 「检查」按钮；没有（空图）时是 `null`。 */
  issues: ReactNode | null
  testId?: string
  /** 改图的那几颗按钮（不含末尾的分隔线和「检查」）。 */
  children: ReactNode
}): React.JSX.Element {
  // 收拢稍等一下再起步：按钮先淡掉（见 .toolsBody），底面的边再扫过去，按钮不会露在药丸外面。
  const glide = useGlide(FOLD_HOLD_MS, 'right')
  const folded = props.showing
  const gone = folded && props.issues === null
  return (
    <div
      ref={glide}
      className={cx(css.pill, css.glide, css.tools)}
      data-testid={props.testId}
      data-gone={gone}
      aria-hidden={gone}
      {...(gone ? { inert: '' } : {})}
    >
      <span
        className={cx(css.surface, css.toolsSurface)}
        data-glide-surface=""
        aria-hidden="true"
      />
      <div
        className={css.toolsBody}
        data-folded={folded}
        aria-hidden={folded}
        {...(folded ? { inert: '' } : {})}
      >
        {props.children}
        {props.issues !== null && <span className={ui.divider} />}
      </div>
      {props.issues}
    </div>
  )
}
