/**
 * dsh-workflow-lite — 展示画布上停在步骤上下的一条（提问、资料、记忆）：图标按种类着色，名字、回答。
 * 「全流程」的不在条上标，整组框在一起（框画在 ShowScene）。
 * 资源组拆开时一项一条，图标、名字取那一项的。
 * 实例里还没生成的文件、这台 DSH 上眼下用不上的 MCP 服务淡一些（后者悬停说为什么）。
 *
 * 宽度随内容：布局按 {@link dockWidthOf} 估出来的宽度码排（不量 DOM），所以估宽要和这里画出来的一一对应——
 * 改了内边距、图标、字号，两边一起改。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowDockBox
 */

import { memo } from 'react'
import type { MemoryEntry } from '../../../shared/memoryLib.ts'
import { isResource } from '../../../shared/model.ts'
import type { InputAnswer, WorkflowDocument, WorkflowNode } from '../../../shared/types.ts'
import type { McpStatusView } from '../../model/mcpStatus.ts'
import type { DockWidth, ShowDock } from '../../model/showLayout.ts'
import { textWidth } from '../../model/textWidth.ts'
import tints from '../faces/kindTint.module.css'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { itemText, KIND_ICON } from '../kit/resourceUi.ts'
import css from './show.module.css'
import { type EnterOffset, NO_HOVER, placed, type ShowHover } from './showHover.ts'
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
  /** 估宽的余量：宁宽勿窄。 */
  slack: 4,
} as const

/**
 * 一条显示什么：图标、种类（定颜色）、名字、回答。`piece` 是拆开时的第几项（`null` = 整个资源）。
 * 悬停卡片的标题行也用它。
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
  doc: WorkflowDocument,
  memories: readonly MemoryEntry[] | null | undefined,
  answers: Readonly<Record<string, InputAnswer>> | undefined,
): DockWidth {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  return ({ node: id, item }) => {
    const node = byId.get(id)
    if (node === undefined) return 0
    // 种类只影响图标，宽度一样：按资料算就行。
    const face = dockFace('resource', node, memories, answers?.[id], item)
    let w = BOX.chrome + BOX.icon + BOX.gap + textWidth(face.title, BOX.font) * BOX.bold
    if (face.answer !== '') w += BOX.gap + textWidth(face.answer, BOX.font)
    return Math.ceil(w + BOX.slack)
  }
}

export const DockBox = memo(function DockBox(props: {
  dock: ShowDock
  node: WorkflowNode | undefined
  memories: readonly MemoryEntry[] | null | undefined
  answer: InputAnswer | undefined
  made: readonly (boolean | null)[] | undefined
  /** 这一条是 MCP 服务时它的状态（只看色调和文字，传原始值好让 memo 生效）；不是或说不准就不给。 */
  mcpTone?: McpStatusView['tone'] | undefined
  mcpText?: string | undefined
  lit: boolean
  /** 短卡开着的是它。 */
  peek: boolean
  from: EnterOffset | undefined
  onHover(hover: ShowHover): void
  onOpen(id: string): void
}): React.JSX.Element | null {
  const { dock, node } = props
  if (node === undefined) return null
  const face = dockFace(dock.kind, node, props.memories, props.answer, dock.item)
  // 实例里写的文件还没生成时淡一些（拆开的看自己那一项）。
  const made = dock.item === null ? props.made : props.made?.slice(dock.item, dock.item + 1)
  const pending = dock.side === 'below' && made !== undefined && made.every((one) => one !== true)
  const unusable = props.mcpTone !== undefined && props.mcpTone !== 'ok'
  return (
    <div
      role="button"
      tabIndex={-1}
      className={cx(css.box, css.dock, tints.tint)}
      style={placed(dock, props.from)}
      data-side={dock.side}
      data-kind={face.item ?? dock.kind}
      data-lit={props.lit}
      data-peek={props.peek}
      data-pending={pending || unusable || undefined}
      data-wl-tip={unusable ? props.mcpText : undefined}
      data-glide={props.from !== undefined ? '' : undefined}
      data-testid="wl-show-dock"
      data-box={dock.node}
      data-id={dock.id}
      data-node={dock.node}
      onPointerEnter={() => props.onHover({ ...NO_HOVER, dock: dock.id })}
      onPointerLeave={() => props.onHover(NO_HOVER)}
      onClick={(event) => {
        event.stopPropagation()
        props.onOpen(dock.id)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') props.onOpen(dock.id)
      }}
    >
      <span className={css.dockIcon}>
        <Icon name={face.icon} size={12} />
      </span>
      <span className={css.dockText}>{face.title}</span>
      {face.answer !== '' && <span className={css.dockAnswer}>{face.answer}</span>}
    </div>
  )
})
