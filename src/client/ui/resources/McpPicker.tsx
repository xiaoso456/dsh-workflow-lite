/**
 * dsh-workflow-lite — 「选择 MCP 服务」：从这个 DSH 配好的服务里挑。
 *
 * 一行一台服务：左边是勾选区（勾选框、名字、工具名前缀），右边是传输方式与启用状态。
 * **停用的照常列出、灰着**（还能选上——可以之后再启用），执行时它的工具不会出现；
 * 列不出来（读不到 loader / 工具表、一台都没有）时给一个「手写一个名字」的出口（`onManual`）。
 * `single`：编辑一项时换它的服务——点一行就选定、直接关掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/resources/McpPicker
 */

import { useEffect, useMemo, useState } from 'react'
import type { HostMcpResponse, HostMcpServer } from '../../../shared/wire/host.ts'
import type { HostAccess } from '../../app/host.ts'
import type { T } from '../../i18n.ts'
import { errorMessage } from '../../rpc.ts'
import parts from '../files/dirParts.module.css'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Modal } from '../kit/Modal.tsx'
import overlay from '../kit/overlay.module.css'
import { filterMcpServers } from '../kit/resourceUi.ts'
import ui from '../kit/ui.module.css'
import { CheckBox } from '../motion/marks.tsx'
import css from './mcpPicker.module.css'
import picker from './picker.module.css'
import skill from './skillPicker.module.css'

export function McpPicker(props: {
  t: T
  host: HostAccess
  /** 资源里已经有的服务。 */
  existing: readonly string[]
  /** 只选一个：点一行就交出去。 */
  single?: boolean
  /** 列不出来时「手写一个名字」；不给就没有这个出口。 */
  onManual?: () => void
  onPick(names: string[]): void
  onClose(): void
}): React.JSX.Element {
  const { t } = props
  const [catalog, setCatalog] = useState<HostMcpResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<string[]>([])

  useEffect(() => {
    let alive = true
    void props.host.mcpServers().then(
      (next) => {
        if (alive) setCatalog(next)
      },
      (reason: unknown) => {
        if (alive) setError(errorMessage(reason))
      },
    )
    return () => {
      alive = false
    }
  }, [props.host])

  const all = useMemo(() => catalog?.servers ?? [], [catalog])
  const shown = useMemo(() => filterMcpServers(all, filter), [all, filter])
  const nothing =
    error !== null || catalog?.available === false || (catalog !== null && all.length === 0)

  /** 点一行：单选就交出去，多选就切换勾选。 */
  const choose = (name: string): void => {
    if (props.single === true) {
      props.onPick([name])
      return
    }
    setPicked((current) =>
      current.includes(name) ? current.filter((other) => other !== name) : [...current, name],
    )
  }

  return (
    <Modal
      label={t('mcp.title')}
      testId="wl-mcp-picker"
      className={cx(picker.sheet, skill.skillSheet)}
      onDismiss={props.onClose}
    >
      <div className={overlay.sheetForm}>
        <header className={overlay.sheetHead}>
          <span className={cx(overlay.sheetIcon, css.mcpHeadIcon)}>
            <Icon name="wrench" size={16} />
          </span>
          <div className={overlay.sheetTitles}>
            <p className={overlay.sheetTitle}>{t('mcp.title')}</p>
            <p className={overlay.sheetSub}>{t('mcp.sub')}</p>
          </div>
          <button
            type="button"
            className={cx(ui.btn, ui.icon, ui.small)}
            aria-label={t('common.close')}
            onClick={props.onClose}
          >
            <Icon name="x" size={15} />
          </button>
        </header>

        <div className={parts.tools}>
          <span className={parts.filterBox}>
            <Icon name="search" size={13} />
            <input
              className={parts.filter}
              value={filter}
              placeholder={t('mcp.filter')}
              aria-label={t('mcp.filter')}
              data-testid="wl-mcp-filter"
              // biome-ignore lint/a11y/noAutofocus: 打开就是为了找一台服务
              autoFocus
              onChange={(event) => setFilter(event.currentTarget.value)}
            />
          </span>
          {all.length > 0 && (
            <span className={picker.count}>
              {filter.trim() === ''
                ? t('mcp.count').replace('{n}', String(all.length))
                : t('mcp.countOf')
                    .replace('{n}', String(shown.length))
                    .replace('{total}', String(all.length))}
            </span>
          )}
        </div>

        <ul
          className={cx(picker.list, skill.skillList)}
          data-testid="wl-mcp-list"
          data-loading={catalog === null && error === null}
        >
          {error !== null && <li className={picker.error}>{error}</li>}
          {catalog?.available === false && <li className={picker.empty}>{t('mcp.unavailable')}</li>}
          {catalog?.available === true && shown.length === 0 && (
            <li className={picker.empty}>
              {filter.trim() === '' ? t('mcp.none') : t('pick.noMatch')}
            </li>
          )}
          {nothing && props.onManual !== undefined && (
            <li className={skill.skillManual}>
              <button
                type="button"
                className={cx(ui.btn, ui.small, ui.soft)}
                data-testid="wl-mcp-manual"
                onClick={props.onManual}
              >
                <Icon name="pencil" size={12} />
                {t('mcp.manual')}
              </button>
            </li>
          )}
          {shown.map((entry) => (
            <McpRow
              key={entry.name}
              t={t}
              entry={entry}
              needle={filter.trim()}
              added={props.existing.includes(entry.name)}
              on={picked.includes(entry.name)}
              single={props.single === true}
              onChoose={() => choose(entry.name)}
            />
          ))}
        </ul>

        {props.single !== true && (
          <footer className={overlay.sheetFoot}>
            <span className={picker.count}>
              {picked.length === 0 ? '' : t('pick.count').replace('{n}', String(picked.length))}
            </span>
            <span className={ui.grow} />
            <button type="button" className={cx(ui.btn, ui.small)} onClick={props.onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={cx(ui.btn, ui.small, ui.primary)}
              disabled={picked.length === 0}
              data-testid="wl-mcp-ok"
              onClick={() => props.onPick(picked)}
            >
              <Icon name="plus" size={13} />
              {t('pick.add')}
            </button>
          </footer>
        )}
      </div>
    </Modal>
  )
}

/** 把文字里匹配筛选词的地方（不分大小写）标出来；没有筛选词就原样。 */
function Highlight(props: { text: string; needle: string }): React.JSX.Element {
  const { text, needle } = props
  const at = needle === '' ? -1 : text.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark className={skill.skillMark}>{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  )
}

/**
 * 一行：勾选区（勾选框 + 名字 + 工具名前缀）是一个按钮；右边是传输方式与启用状态。
 * 停用的整行灰着，但仍可点（可以之后再启用，校验会提示）。
 */
function McpRow(props: {
  t: T
  entry: HostMcpServer
  /** 筛选框里的字（高亮匹配处）。 */
  needle: string
  added: boolean
  on: boolean
  single: boolean
  onChoose(): void
}): React.JSX.Element {
  const { t, entry } = props
  const checked = props.on || props.added
  return (
    <li
      className={cx(skill.skillRow, css.row, ui.fillOn)}
      data-on={props.on}
      data-added={props.added}
      data-enabled={entry.enabled}
      data-testid="wl-mcp-row"
      data-name={entry.name}
    >
      <button
        type="button"
        className={skill.skillPick}
        {...(props.single ? {} : { role: 'checkbox', 'aria-checked': checked })}
        disabled={props.added}
        onClick={props.onChoose}
      >
        {!props.single && <CheckBox on={checked} />}
        <span className={skill.skillText}>
          <span className={skill.skillName}>
            <span>
              <Highlight text={entry.name} needle={props.needle} />
            </span>
            {props.added && <span className={skill.skillTag}>{t('mcp.added')}</span>}
          </span>
          <span className={skill.skillDesc}>
            {entry.enabled ? t('mcp.tools').replace('{name}', entry.name) : t('res.mcpDisabled')}
          </span>
        </span>
      </button>
      <span className={skill.skillSide}>
        {entry.transport !== undefined && (
          <span className={css.transport}>
            {entry.transport === 'stdio' ? t('mcp.stdio') : t('mcp.http')}
          </span>
        )}
        <span className={css.state} data-enabled={entry.enabled} data-testid="wl-mcp-state">
          {t(entry.enabled ? 'mcp.enabled' : 'mcp.disabled')}
        </span>
      </span>
    </li>
  )
}
