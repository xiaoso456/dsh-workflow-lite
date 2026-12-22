/**
 * dsh-workflow-lite — 下拉菜单的里面：（可选的）搜索框 + 一列选项。下拉选择（{@link Select}）、
 * 展示卡的各轮产出菜单（{@link HistoryBar}）与别处点开挑一项的按钮（命令模板）共用，长得、用起来都一样。
 *
 * - 带搜索框时焦点落在框里，打字即筛，命中的字高亮（支持空格多词：名字、说明、分组、右侧元信息与补充词都搜）；
 *   下键进列表，Enter 选第一个命中的（不能选的跳过）。
 * - 选项可以带一行说明（名字下面一行灰字）或右侧元信息（如时间）。
 * - 有 `value` 是单选（选中项带底色和钩）；有 `checked` 是多选（勾着的带底色和钩，点一下勾上 / 去掉，菜单不收）；
 *   都没有是一列动作（点了就做，不记哪个选过）。
 * - 带 `create` 时，搜索框里的字不是已有的一项就在列表末尾多一项「新建……」（打标签：搜不到就新建一个）。
 *
 * 挂在 Popover 或 useFloat 里，收起后卸掉：搜索的字随之清空，下次打开从头来。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/SelectMenu
 */

import { Fragment, useRef, useState } from 'react'
import type { T } from '../../i18n.ts'
import { matchesWords, searchWords } from '../../model/search.ts'
import { cx } from './cx.ts'
import { Highlight } from './Highlight.tsx'
import { Icon } from './Icon.tsx'
import css from './select.module.css'
import ui from './ui.module.css'
import { useRadioMenu } from './useRadioMenu.ts'

export interface MenuOption<V extends string> {
  value: V
  label: string
  /** 名字下面一行灰字。 */
  desc?: string
  /** 写在项右边、勾选前面的灰字（如时间，参与搜索与高亮）。 */
  meta?: string
  /** 写在项右边的数（标签：几个工作流在用）。 */
  count?: number
  /** 名字前面的记号（标签：带颜色的标签图标、历史版状态点）。 */
  lead?: React.ReactNode
  /** 分组名（模型：服务商）：相邻的同组项上面写一次组名，搜索也认它。 */
  group?: string
  /** 收起时触发块上名字后面写的灰字；缺省用 {@link desc}。 */
  valueDesc?: string
  /** 额外参与搜索、但不直接展示的文字（如判定词「通过 / 打回」）。 */
  searchText?: string
  /** 不能选（灰着，点了没反应）；为什么不能选写在 `meta` 里。选完就变灰的那项还接得住焦点，键盘、Esc 照常。 */
  disabled?: boolean
  /** 没在搜索时显示在项上面的一小行提示（如省略旧版说明）。 */
  before?: React.ReactNode
  /** 这一项按钮自己的样式类名与附加 `data-*` 属性。 */
  itemClassName?: string
  itemAttrs?: Readonly<Record<`data-${string}`, string | boolean | undefined>>
}

/** 搜索框里的字不是已有的一项时，末尾多出来的那一项。 */
export interface MenuCreate {
  /** 那一项上写什么（「新建标签「周报」」）。 */
  label(text: string): string
  /** 这个字已经是一项了（不再给「新建」）。 */
  exists(text: string): boolean
  onCreate(text: string): void
}

export function SelectMenu<V extends string>(props: {
  open: boolean
  label: string
  options: readonly MenuOption<V>[]
  /** 单选时选中的那一项；一列动作时不给。 */
  value?: V
  /** 多选时勾着的那几项（和 `value` 二选一）。 */
  checked?: ReadonlySet<V>
  /** 搜不到时可以新建（要搜索框）。 */
  create?: MenuCreate
  /** 搜索框的占位字（缺省「搜索」）。 */
  placeholder?: string
  /** 一项都没有、也没在搜时的那句话（缺省「没有匹配项」）。 */
  emptyText?: string
  /** 带不带搜索框（要 `t`）。 */
  searchable: boolean
  /** 带搜索框时是否自动聚焦（由 `useFloat` 的 `initialFocus` 接管时传 `false`）。 */
  autoFocus?: boolean
  t?: T
  /** 每一项是 `${testId}-${value}`（或由 `itemTestId` 定制），搜索框是 `${testId}-search`（或 `searchTestId`）。 */
  testId?: string
  searchTestId?: string
  itemTestId?: string | ((value: V) => string)
  emptyTestId?: string
  /** 列表最高多少（见 Select 的 `menuPlace` / `LIST_MAX`）。 */
  listMax: number
  /** 悬停或键盘焦点落在一项上（指针离开整张列表时传 `undefined`）。 */
  onHover?: (value: V | undefined) => void
  onPick(value: V): void
}): React.JSX.Element {
  const { t, onHover } = props
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const searchable = props.searchable && t !== undefined
  const radio = props.value !== undefined
  const checked = props.checked
  const words = searchable ? searchWords(query) : []
  const typed = query.trim()
  const create =
    searchable && props.create !== undefined && typed !== '' && !props.create.exists(typed)
      ? props.create
      : undefined
  const make = (): void => {
    if (create === undefined) return
    create.onCreate(typed)
    setQuery('')
  }
  const shown =
    words.length === 0
      ? props.options
      : props.options.filter((option) =>
          matchesWords(words, [
            option.label,
            option.desc,
            option.group,
            option.meta,
            option.searchText,
          ]),
        )
  const onKeyDown = useRadioMenu(props.open, list, !searchable)
  const searchId =
    props.searchTestId ?? (props.testId === undefined ? undefined : `${props.testId}-search`)
  const testIdOf = (value: V): string | undefined => {
    if (typeof props.itemTestId === 'function') return props.itemTestId(value)
    if (props.itemTestId !== undefined) return props.itemTestId
    return props.testId === undefined ? undefined : `${props.testId}-${value}`
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 搜索框和列表共用一套上下键
    <div className={css.menu} onKeyDown={onKeyDown}>
      {searchable && (
        <div className={cx(ui.menuSearch, css.search)}>
          <Icon name="search" size={14} />
          <input
            className={ui.menuSearchInput}
            value={query}
            placeholder={props.placeholder ?? t('common.search')}
            aria-label={props.placeholder ?? t('common.search')}
            data-testid={searchId}
            // biome-ignore lint/a11y/noAutofocus: 打开带搜索框的下拉多半是为了找一项
            autoFocus={props.autoFocus !== false}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              const first = shown.find((option) => option.disabled !== true)
              if (first !== undefined) props.onPick(first.value)
              else make()
            }}
          />
        </div>
      )}
      <div
        ref={list}
        role="menu"
        aria-label={props.label}
        className={css.list}
        style={{ maxHeight: props.listMax }}
        onPointerLeave={onHover === undefined ? undefined : () => onHover(undefined)}
      >
        {shown.map((option, index) => {
          const on = checked?.has(option.value) ?? option.value === props.value
          const head =
            option.group !== undefined && option.group !== shown[index - 1]?.group
              ? option.group
              : undefined
          return (
            <Fragment key={option.value}>
              {head !== undefined && (
                <p className={css.group} role="presentation">
                  {head}
                </p>
              )}
              {words.length === 0 && option.before}
              <button
                type="button"
                {...(checked !== undefined
                  ? { role: 'menuitemcheckbox', 'aria-checked': on }
                  : radio
                    ? { role: 'menuitemradio', 'aria-checked': on }
                    : { role: 'menuitem' })}
                className={cx(
                  ui.menuItem,
                  option.desc !== undefined && css.twoLine,
                  option.itemClassName,
                )}
                aria-disabled={option.disabled}
                data-active={(radio || checked !== undefined) && on}
                {...option.itemAttrs}
                data-testid={testIdOf(option.value)}
                onPointerEnter={onHover === undefined ? undefined : () => onHover(option.value)}
                onFocus={onHover === undefined ? undefined : () => onHover(option.value)}
                onClick={option.disabled === true ? undefined : () => props.onPick(option.value)}
              >
                {option.lead}
                <span className={css.text}>
                  <span className={cx(ui.menuLabel, option.desc !== undefined && css.name)}>
                    <Highlight text={option.label} needle={words} />
                  </span>
                  {option.desc !== undefined && (
                    <span className={css.desc}>
                      <Highlight text={option.desc} needle={words} />
                    </span>
                  )}
                </span>
                {option.meta !== undefined && (
                  <span className={css.meta}>
                    <Highlight text={option.meta} needle={words} />
                  </span>
                )}
                {option.count !== undefined && <span className={css.count}>{option.count}</span>}
                {(radio || checked !== undefined) && (
                  <span className={css.check} aria-hidden="true">
                    <Icon name="check" size={13} />
                  </span>
                )}
              </button>
            </Fragment>
          )
        })}
        {create !== undefined && (
          <button
            type="button"
            role="menuitem"
            className={cx(ui.menuItem, css.create)}
            data-testid={props.testId === undefined ? undefined : `${props.testId}-create`}
            onClick={make}
          >
            <Icon name="plus" size={14} />
            <span className={ui.menuLabel}>{create.label(typed)}</span>
          </button>
        )}
        {shown.length === 0 && create === undefined && t !== undefined && (
          <p className={ui.menuEmpty} data-testid={props.emptyTestId}>
            {typed === '' && props.emptyText !== undefined ? props.emptyText : t('common.noMatch')}
          </p>
        )}
      </div>
    </div>
  )
}
