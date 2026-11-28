/**
 * dsh-workflow-lite — 读取中的占位（全插件通用）：画出内容大致的版式，整块慢慢明暗地呼吸，读完换成真内容。
 *
 * 晚 200ms 才淡入：读得快的还没出来就已经换成内容了，不闪一下。
 * 形状按要来的内容挑，读完内容落在同一处，视线不跳：
 * - `list`：一行一个小块 + 两行字（工作流、实例列表）；
 * - `form`：标题 + 一排排输入框（设置、存储页、步骤面板）；
 * - `doc`：一行标题 + 几行字（文档、计划、日志、表格）；
 * - `rows`：一行一条（文件夹）；
 * - `grid`：一排排格子（图片墙）；
 * - `block`：一整块（图片、网页）。
 *
 * `fill` 铺满外面那一层（展示区、内容预览：外层定好了大小）。带 `aria-busy`：外面据此判断还在不在读。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/Skeleton
 */

import { cx } from './cx.ts'
import css from './skeleton.module.css'

export type SkeletonShape = 'list' | 'form' | 'doc' | 'rows' | 'grid' | 'block'

/** 每行字的宽度（百分比），错落着放才像字。 */
const LINES = [72, 54, 66, 48, 60, 40]
/** 文档：标题下面的几行（0 是段落之间的空行）。 */
const DOC = [92, 86, 95, 64, 0, 88, 78, 52]
/** 文件夹：一行一条。 */
const ROWS = [58, 72, 44, 66, 52, 78]

const DEFAULT_ROWS: Record<SkeletonShape, number> = {
  list: 5,
  form: 4,
  doc: DOC.length,
  rows: ROWS.length,
  grid: 6,
  block: 1,
}

export function Skeleton(props: {
  /** 读的是什么（读屏念出来）；不给就只标「在读」。 */
  label?: string
  shape?: SkeletonShape
  rows?: number
  fill?: boolean
  className?: string
}): React.JSX.Element {
  const shape = props.shape ?? 'list'
  const rows = props.rows ?? DEFAULT_ROWS[shape]
  return (
    <div
      className={cx(css.skeleton, props.fill === true && css.fill, props.className)}
      role="status"
      aria-label={props.label}
      aria-busy="true"
      data-shape={shape}
    >
      <div className={css.breathe}>{shapeOf(shape, rows)}</div>
    </div>
  )
}

function shapeOf(shape: SkeletonShape, rows: number): React.ReactNode {
  const range = Array.from({ length: rows }, (_row, index) => index)
  switch (shape) {
    case 'list':
    case 'form':
      return range.map((index) => (
        <div key={index} className={css.row}>
          {shape === 'list' && <span className={css.dot} />}
          <span className={css.lines}>
            <span className={css.bar} style={{ width: `${LINES[index % LINES.length]}%` }} />
            <span
              className={css.bar}
              style={{ width: `${(LINES[(index + 2) % LINES.length] ?? 50) * 0.7}%` }}
            />
          </span>
        </div>
      ))
    case 'doc':
      return (
        <>
          <span className={css.title} />
          {range.slice(1).map((index) => {
            const width = DOC[(index - 1) % DOC.length] ?? 60
            return width === 0 ? (
              <span key={index} className={css.gap} />
            ) : (
              <span key={index} className={css.bar} style={{ width: `${width}%` }} />
            )
          })}
        </>
      )
    case 'rows':
      return range.map((index) => (
        <span key={index} className={css.bar} style={{ width: `${ROWS[index % ROWS.length]}%` }} />
      ))
    case 'grid':
      return range.map((index) => <span key={index} className={css.tile} />)
    case 'block':
      return <span className={css.block} />
  }
}
