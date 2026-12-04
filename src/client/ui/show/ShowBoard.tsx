/**
 * dsh-workflow-lite — 展台上的一块看板：和编辑画布的展示卡同一副样子（纸面、标题行、展示区、外观），
 * 展示区里是同一份展示内容，整体等比放大（排版不变）；标题行不放大。
 *
 * 单击进入交互（网页能点、长文能滚），Esc 或点别处退出；双击或标题行的「打开」放大查看。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowBoard
 */

import { memo, useMemo, useState } from 'react'
import type { ResourceItem, ResourceNode, StepNode } from '../../../shared/types.ts'
import { useDisplayLook } from '../../app/displayLook.ts'
import type { T } from '../../i18n.ts'
import { tabExt } from '../../model/fileKind.ts'
import type { ShowBoard as Board } from '../../model/showLayout.ts'
import { DisplayHead } from '../display/DisplayHead.tsx'
import dcss from '../display/display.module.css'
import { HistorySlotContext } from '../display/displayEnv.ts'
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
        data-hide-title={board.display.hideTitle || undefined}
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
          </span>
        </DisplayHead>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 单击进入交互、双击放大，键盘走短卡与查看框 */}
        <div
          className={cx(dcss.window, props.live && 'nowheel nodrag nopan')}
          data-testid="wl-show-board-window"
          style={{ width: board.w, height: board.h - (board.frameY - board.y) }}
          data-wl-tip={props.live ? t('show.board.live') : t('show.board.tip')}
          onClick={(event) => {
            event.stopPropagation()
            if (!props.live) props.onClick(board.id)
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            props.onOpen(board.id, board.display.item)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !props.live) props.onOpen(board.id, board.display.item)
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
