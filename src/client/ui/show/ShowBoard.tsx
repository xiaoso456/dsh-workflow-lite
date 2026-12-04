/**
 * dsh-workflow-lite — 展台上的一块看板：和编辑画布的展示卡同一副样子（纸面、标题行、展示区、外观），
 * 展示区里是同一份展示内容，整体等比放大（排版不变）；标题行不放大。
 *
 * 单击进入交互（网页能点、长文能滚），Esc 或点别处退出；双击或标题行的「打开」放大查看。
 * 还没内容（草图、读不了的说明）时这些都不接：没有「打开」、点了不进交互；有内容但打不开（模板里的文件）时只能交互。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowBoard
 */

import { memo, useContext, useMemo, useState } from 'react'
import type { ResourceItem, ResourceNode, StepNode } from '../../../shared/types.ts'
import { useDisplayLook } from '../../app/displayLook.ts'
import type { T } from '../../i18n.ts'
import { tabExt } from '../../model/fileKind.ts'
import type { ShowBoard as Board } from '../../model/showLayout.ts'
import { DisplayHead } from '../display/DisplayHead.tsx'
import dcss from '../display/display.module.css'
import { DisplayContext, displayContent, HistorySlotContext } from '../display/displayEnv.ts'
import { DisplayBody } from '../display/ResourceDisplay.tsx'
import paper from '../faces/paper.module.css'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { resourceTint } from '../resources/ResourcePresets.tsx'
import css from './show.module.css'
import { type EnterOffset, NO_HOVER, placed, type ShowHover } from './showHover.ts'
import { labelOf, nodeTitle } from './showText.ts'

export const ShowBoard = memo(function ShowBoard(props: {
  t: T
  board: Board
  node: ResourceNode
  item: ResourceItem
  writer: StepNode | null
  writing: boolean
  /** 实例里现行文件在不在（模板、不是文件时为 `null`）。 */
  made: boolean | null
  lit: boolean
  live: boolean
  /** 进场时从编辑位置过来的位移。 */
  from: EnterOffset | undefined
  onHover(hover: ShowHover): void
  onClick(id: string): void
  onOpen(id: string, item: number): void
}): React.JSX.Element {
  const { t, board, item } = props
  const [status, setStatus] = useState<HTMLElement | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [rail, setRail] = useState<HTMLElement | null>(null)
  const history = useMemo(() => ({ status, slot, rail }), [status, slot, rail])
  const fallbackLook = useDisplayLook()
  const look = board.display.look ?? fallbackLook
  const open = t('display.open')
  const env = useContext(DisplayContext)
  const { filled, canOpen } = displayContent(env, board.id, board.display.item, item, props.made)
  const windowTip = props.live
    ? t('show.board.live')
    : !filled
      ? undefined
      : canOpen
        ? t('show.board.tip')
        : t('show.board.tipInteract')
  // 写它的步骤不占标题行（连线已经连着），悬停标题行时提示。
  const tip = props.writer === null ? '' : labelOf(props.writer.id, props.writer.data.label)
  return (
    <div
      className={css.board}
      style={placed(board, props.from)}
      data-lit={props.lit}
      data-live={props.live || undefined}
      data-glide={props.from !== undefined ? '' : undefined}
      data-testid="wl-show-board"
      data-box={board.id}
      data-id={board.id}
      onPointerEnter={() => props.onHover({ ...NO_HOVER, board: board.id })}
      onPointerLeave={() => props.onHover(NO_HOVER)}
    >
      <div
        className={cx(paper.paper, dcss.card, css.boardCard)}
        data-display={board.display.kind}
        data-board-look={look === 'card' ? undefined : look}
        // 和编辑画布一样：草图、读不了的说明藏了标题就认不出是哪张。
        data-hide-title={(board.display.hideTitle && filled) || undefined}
        data-empty={!filled || undefined}
        data-focused={props.lit}
        data-selected={props.live}
        data-interactive={props.live || undefined}
      >
        <DisplayHead
          kind={item.kind}
          ext={item.kind === 'file' ? tabExt(item.value) : ''}
          tint={resourceTint(props.node.data)}
          title={nodeTitle(props.node, null)}
          tip={tip}
          liveText={t('display.interacting')}
          onStatus={setStatus}
          onSlot={setSlot}
        >
          <span className={dcss.actions}>
            {canOpen && (
              <button
                type="button"
                className={dcss.action}
                data-wl-tip={open}
                aria-label={open}
                data-testid="wl-show-board-open"
                onClick={(event) => {
                  event.stopPropagation()
                  props.onOpen(board.id, board.display.item)
                }}
              >
                <Icon name="expand" size={13} />
              </button>
            )}
          </span>
        </DisplayHead>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 单击进入交互、双击放大，键盘走短卡与查看框 */}
        <div
          className={cx(dcss.window, props.live && 'nowheel nodrag nopan')}
          data-testid="wl-show-board-window"
          style={{ width: board.w, height: board.h - (board.frameY - board.y) }}
          data-wl-tip={windowTip}
          onClick={(event) => {
            event.stopPropagation()
            if (!props.live && filled) props.onClick(board.id)
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            if (canOpen) props.onOpen(board.id, board.display.item)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !props.live && canOpen)
              props.onOpen(board.id, board.display.item)
          }}
        >
          <div className={css.frameInner} style={{ transform: `scale(${board.scale})` }}>
            <HistorySlotContext.Provider value={history}>
              <DisplayBody
                node={board.id}
                item={item}
                display={board.display}
                interactive={props.live}
                writing={props.writing}
              />
            </HistorySlotContext.Provider>
          </div>
        </div>
        <span ref={setRail} className={dcss.historyRail} />
      </div>
    </div>
  )
})
