/**
 * dsh-workflow-lite — 展示画布上停在步骤上下的一条（提问、资料、记忆）：图标按种类着色，名字、回答、「全流程」。
 * 资源组拆开时一项一条，图标、名字取那一项的。
 *
 * 宽度随内容：布局按 {@link dockWidthOf} 估出来的宽度码排（不量 DOM），所以估宽要和这里画出来的一一对应——
 * 改了内边距、图标、字号，两边一起改。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowDockBox
 */

import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource } from '../../../shared/model.ts'
import type { InputAnswer, WorkflowDocument, WorkflowNode } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import type { DockWidth, ShowDock } from '../../model/showLayout.ts'
import { textWidth } from '../../model/textWidth.ts'
import tints from '../faces/kindTint.module.css'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { itemText, KIND_ICON } from '../kit/resourceUi.ts'
import css from './show.module.css'
import { answerText, nodeTitle } from './showText.ts'

/** 和 show.module.css 里 `.dock` 一套的尺寸。 */
const BOX = {
  /** 左右边框 + 左右内边距。 */
  chrome: 2 + 7 + 10,
  icon: 12,
  gap: 6,
  font: 12,
  /** 名字比正文略粗。 */
  bold: 1.04,
  tagFont: 11,
  tagPad: 12,
  /** 估宽的余量：宁宽勿窄。 */
  slack: 4,
} as const

/**
 * 一条显示什么：图标、种类（定颜色）、名字、回答。`piece` 是拆开时的第几项（`null` = 整个资源）。
 * 速看卡的标题行也用它。
 */
export function dockFace(
  kind: ShowDock['kind'],
  node: WorkflowNode,
  memories: readonly MemoryEntry[] | null | undefined,
  answer: InputAnswer | undefined,
  piece: number | null = null,
): { icon: IconName; item: string | undefined; title: string; answer: string } {
  let icon: IconName = 'file'
  let item: string | undefined
  let title = nodeTitle(node, memories)
  if (kind === 'input') icon = 'ask'
  else if (kind === 'memory') icon = 'memory'
  else if (isResource(node)) {
    const one = node.data.items[piece ?? 0]
    item = one?.kind
    icon = one === undefined ? 'file' : KIND_ICON[one.kind]
    if (piece !== null && one !== undefined) title = itemText(one) || title
  }
  return { icon, item, title, answer: answerText(answer) }
}

/** 每个停靠条大约要多宽（给布局码排用）。 */
export function dockWidthOf(
  t: T,
  doc: WorkflowDocument,
  memories: readonly MemoryEntry[] | null | undefined,
  answers: Readonly<Record<string, InputAnswer>> | undefined,
): DockWidth {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  const tag = textWidth(t('show.wide'), BOX.tagFont)
  return ({ node: id, item, wide }) => {
    const node = byId.get(id)
    if (node === undefined) return 0
    // 种类只影响图标，宽度一样：按资料算就行。
    const face = dockFace('resource', node, memories, answers?.[id], item)
    let w = BOX.chrome + BOX.icon + BOX.gap + textWidth(face.title, BOX.font) * BOX.bold
    if (face.answer !== '') w += BOX.gap + textWidth(face.answer, BOX.font)
    if (wide) w += BOX.gap + BOX.tagPad + tag
    return Math.ceil(w + BOX.slack)
  }
}

export function DockBox(props: {
  t: T
  dock: ShowDock
  node: WorkflowNode | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answer: InputAnswer | undefined
  made: readonly (boolean | null)[] | undefined
  lit: boolean
  /** 速看卡开着的是它。 */
  peek: boolean
  style: React.CSSProperties
  onHover(on: boolean): void
  onOpen(anchor: HTMLElement): void
}): React.JSX.Element | null {
  const { t, dock, node } = props
  if (node === undefined) return null
  const face = dockFace(dock.kind, node, props.memories, props.answer, dock.item)
  // 实例里写的文件还没生成时淡一些（拆开的看自己那一项）。
  const made = dock.item === null ? props.made : props.made?.slice(dock.item, dock.item + 1)
  const pending = dock.side === 'below' && made !== undefined && made.every((one) => one !== true)
  return (
    <div
      role="button"
      tabIndex={-1}
      className={cx(css.box, css.dock, tints.tint)}
      style={props.style}
      data-side={dock.side}
      data-kind={face.item ?? dock.kind}
      data-lit={props.lit}
      data-selected={props.peek}
      data-pending={pending || undefined}
      data-wl-tip={face.answer === '' ? face.title : `${face.title} · ${face.answer}`}
      data-testid="wl-show-dock"
      data-box={dock.node}
      data-id={dock.id}
      data-node={dock.node}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
      onClick={(event) => {
        event.stopPropagation()
        props.onOpen(event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') props.onOpen(event.currentTarget)
      }}
    >
      <span className={css.dockIcon}>
        <Icon name={face.icon} size={12} />
      </span>
      <span className={css.dockText}>{face.title}</span>
      {face.answer !== '' && <span className={css.dockAnswer}>{face.answer}</span>}
      {dock.wide && <span className={css.wide}>{t('show.wide')}</span>}
    </div>
  )
}
