/**
 * dsh-workflow-lite — 来源里的一条工作流：样子见 {@link EntryFace}，后面一颗按它对本机什么状态换的按钮（{@link EntryButton}）。
 *
 * 自己做的来源（给了 `edit`）多了能改：点这一行、点铅笔在模态框里改，✕ 问一句再去掉。
 * 两种来源的行是同一个元素，换来换去只多出、少掉末尾那两颗。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/SourceEntry
 */

import { useEffect, useRef } from 'react'
import type { SourceEntryView } from '../../../../shared/wire/remote.ts'
import type { T } from '../../../i18n.ts'
import { useConfirm } from '../../kit/Confirm.tsx'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import { useRowSlide } from '../../motion/exits.tsx'
import { type EntryActions, EntryButton } from './EntryButton.tsx'
import { EntryFace, EntryVersion } from './EntryFace.tsx'
import css from './sourceEntries.module.css'

export interface EntryEdit {
  onOpen(): void
  onRemove(): void
}

export function SourceEntry(
  props: EntryActions & {
    t: T
    entry: SourceEntryView
    /** 第二行写什么。 */
    second: string
    /** 自己做的来源才能改。 */
    edit?: EntryEdit | undefined
    /** 刚加的：出现时滚进视野。 */
    fresh: boolean
    onTag(tag: string): void
  },
): React.JSX.Element {
  const { t, entry, edit, fresh } = props
  const item = useRef<HTMLDivElement>(null)
  const slide = useRowSlide()
  useEffect(() => {
    if (fresh) item.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [fresh])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点整行只是鼠标的捷径，键盘走行尾的铅笔
    // biome-ignore lint/a11y/useKeyWithClickEvents: 同上
    <div
      ref={(node) => {
        item.current = node
        slide(node)
      }}
      className={css.entry}
      data-editable={edit !== undefined}
      data-testid={`wl-src-entry-${entry.id}`}
      onClick={(event) => {
        // 行里自己的按钮（标签、导入）管自己的；确认卡挂在行外面，点它冒上来的也不算。
        const { target, currentTarget } = event
        if (!(target instanceof Element) || !currentTarget.contains(target)) return
        if (target.closest('button') === null) edit?.onOpen()
      }}
    >
      <EntryFace t={t} entry={entry} second={props.second} onTag={props.onTag} />
      <EntryVersion t={t} entry={entry} />
      <EntryButton {...props} />
      {edit !== undefined && <EntryTools t={t} entry={entry} edit={edit} />}
    </div>
  )
}

function EntryTools(props: { t: T; entry: SourceEntryView; edit: EntryEdit }): React.JSX.Element {
  const { t, entry, edit } = props
  const confirm = useConfirm<HTMLButtonElement>()
  const tool = cx(ui.btn, ui.icon, ui.small, ui.inRow)
  return (
    <span className={cx(css.tools, ui.fade)}>
      <button
        type="button"
        className={tool}
        aria-label={`${t('mk.editEntry')}：${entry.name}`}
        data-wl-tip={t('mk.editEntry')}
        data-testid="wl-mk-entry-pencil"
        onClick={edit.onOpen}
      >
        <Icon name="pencil" size={13} />
      </button>
      <button
        ref={confirm.anchorRef}
        type="button"
        className={cx(tool, ui.dangerQuiet)}
        aria-label={`${t('mk.remove')}：${entry.name}`}
        aria-expanded={confirm.open}
        data-wl-tip={confirm.open ? undefined : t('mk.remove')}
        data-testid="wl-mk-entry-remove"
        onClick={confirm.toggle}
      >
        <Icon name="x" size={14} />
      </button>
      {confirm.render({
        t,
        title: t('mk.removeTitle').replace('{name}', entry.name),
        desc: t('mk.removeDesc'),
        confirmText: t('mk.remove'),
        testId: 'wl-mk-entry-remove-confirm',
        onConfirm: edit.onRemove,
      })}
    </span>
  )
}
