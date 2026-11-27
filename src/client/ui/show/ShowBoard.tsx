/**
 * dsh-workflow-lite — 展台上的一块看板：框外一行标题（写它的步骤、文件名、生成中），框里是编辑时同一份展示内容，
 * 整体等比放大（排版不变）。
 *
 * 单击进入交互（网页能点、长文能滚），Esc 或点别处退出；双击放大查看。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowBoard
 */

import { useState } from 'react'
import type { ResourceItem, ResourceNode, StepNode } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import { fileBaseName } from '../../model/fileKind.ts'
import type { ShowBoard as Board } from '../../model/showLayout.ts'
import { HistorySlotContext } from '../display/displayEnv.ts'
import { DisplayBody } from '../display/ResourceDisplay.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { KIND_ICON } from '../kit/resourceUi.ts'
import { lookOf, StepMark } from '../kit/StepMark.tsx'
import css from './show.module.css'
import { labelOf, nodeTitle } from './showText.ts'

export function ShowBoard(props: {
  t: T
  board: Board
  node: ResourceNode
  item: ResourceItem
  writer: StepNode | null
  writing: boolean
  lit: boolean
  live: boolean
  /** 位置与大小（进场时带着从编辑位置过来的位移）。 */
  style: React.CSSProperties
  onHover(on: boolean): void
  onClick(): void
  onOpen(): void
}): React.JSX.Element {
  const { t, board, item } = props
  const [status, setStatus] = useState<HTMLElement | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const name = item.kind === 'text' ? nodeTitle(props.node, null) : fileBaseName(item.value)
  return (
    <div
      className={css.board}
      style={props.style}
      data-lit={props.lit}
      data-live={props.live || undefined}
      data-testid="wl-show-board"
      data-box={board.id}
      data-id={board.id}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
    >
      <div className={css.caption}>
        {props.writer !== null && (
          <>
            <StepMark
              look={lookOf(props.writer.id, props.writer.data)}
              size={12}
              className={css.captionMark}
            />
            <span className={css.captionStep}>
              {labelOf(props.writer.id, props.writer.data.label)}
            </span>
            <span className={css.captionSep}>·</span>
          </>
        )}
        <span className={css.captionFile}>
          <Icon name={KIND_ICON[item.kind]} size={12} />
          <span className={css.captionName}>{name}</span>
        </span>
        <span ref={setStatus} className={css.captionStatus} />
        <span ref={setSlot} className={css.captionSlot} />
        {props.writing && <span className={css.writing}>{t('display.live')}</span>}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 单击进入交互、双击放大，键盘走速看卡与查看框 */}
      <div
        className={cx(css.frame, props.live && 'nowheel nodrag nopan')}
        style={{ height: board.h - (board.frameY - board.y) }}
        data-wl-tip={props.live ? t('show.board.live') : t('show.board.tip')}
        onClick={(event) => {
          event.stopPropagation()
          if (!props.live) props.onClick()
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          props.onOpen()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !props.live) props.onOpen()
        }}
      >
        <div className={css.frameInner} style={{ transform: `scale(${board.scale})` }}>
          <HistorySlotContext.Provider value={{ status, slot, rail: null }}>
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
    </div>
  )
}
