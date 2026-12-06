/**
 * dsh-workflow-lite — 「选择 MCP 服务」：从这个 DSH 配好的服务里挑。
 *
 * 一行一台服务：勾选框；名字，下一行是连接状态（`model/mcpStatus.ts`）；右边是跑在哪（本地 / 远程 / 插件提供）。
 * **停用的照常列出、灰着**（还能选上——可以之后再启用），执行时它的工具不会出现；
 * 列不出来（这台 DSH 看不出 MCP 配置、一台都没有）或没列全（只列出了在跑的）时，
 * 列表下面一行说明，带「手写名字」的出口（`onManual`）。服务一般就几个，弹窗高度随内容。
 * `single`：编辑一项时换它的服务——点一行就选定、直接关掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/resources/McpPicker
 */

import { useEffect, useMemo, useState } from 'react'
import type { McpCatalog, McpServer } from '../../../shared/mcp/catalog.ts'
import type { HostAccess } from '../../app/host.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { mcpStatusView, mcpWhere } from '../../model/mcpStatus.ts'
import { normalizeNeedle } from '../../model/switcherSearch.ts'
import { errorMessage } from '../../rpc.ts'
import parts from '../files/dirParts.module.css'
import { cx } from '../kit/cx.ts'
import { Highlight } from '../kit/Highlight.tsx'
import { Icon } from '../kit/Icon.tsx'
import { Modal } from '../kit/Modal.tsx'
import overlay from '../kit/overlay.module.css'
import { filterMcpServers } from '../kit/resourceUi.ts'
import ui from '../kit/ui.module.css'
import { CheckBox } from '../motion/marks.tsx'
import { McpStatus } from './McpStatus.tsx'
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
  const [catalog, setCatalog] = useState<McpCatalog | null>(null)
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
  const note = catalogNote(catalog, error)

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
      className={cx(css.sheet, skill.skillSheet)}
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
        </div>

        <ul
          className={cx(picker.list, skill.skillList)}
          data-testid="wl-mcp-list"
          data-loading={catalog === null && error === null}
        >
          {error !== null && <li className={picker.error}>{error}</li>}
          {catalog?.available === true && all.length > 0 && shown.length === 0 && (
            <li className={picker.empty}>{t('pick.noMatch')}</li>
          )}
          {shown.map((entry) => (
            <McpRow
              key={entry.name}
              t={t}
              entry={entry}
              needle={normalizeNeedle(filter)}
              added={props.existing.includes(entry.name)}
              on={picked.includes(entry.name)}
              single={props.single === true}
              onChoose={() => choose(entry.name)}
            />
          ))}
          {note !== null && (
            <li className={css.note} data-testid="wl-mcp-note">
              <span className={css.noteText}>{note.text === null ? '' : t(note.text)}</span>
              {props.onManual !== undefined && (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, css.manual)}
                  data-testid="wl-mcp-manual"
                  onClick={props.onManual}
                >
                  <Icon name="pencil" size={12} />
                  {t('mcp.manual')}
                </button>
              )}
            </li>
          )}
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

/**
 * 列表下面那一行：读不到、一台都没有、没列全时说一句，带手写的出口；`null` 是不要这一行。
 * 读出错时错误已经显示在上面，这一行只留出口（`text` 为 `null`）。
 */
function catalogNote(
  catalog: McpCatalog | null,
  error: string | null,
): { text: LocaleKey | null } | null {
  if (error !== null) return { text: null }
  if (catalog === null) return null
  if (!catalog.available) return { text: 'mcp.unavailable' }
  // 只列出了在跑的（这台 DSH 的配置没读全）：没列出来的不一定没配。
  if (!catalog.complete) return { text: 'mcp.partial' }
  return catalog.servers.length === 0 ? { text: 'mcp.none' } : null
}

/**
 * 一行：勾选区（勾选框 + 名字 + 连接状态）是一个按钮；右边是跑在哪。
 * 停用的整行灰着，但仍可点（可以之后再启用，「检查」会提示）。
 */
function McpRow(props: {
  t: T
  entry: McpServer
  /** 筛选框里的字（已归一，高亮匹配处）。 */
  needle: string
  added: boolean
  on: boolean
  single: boolean
  onChoose(): void
}): React.JSX.Element {
  const { t, entry } = props
  const checked = props.on || props.added
  const status = mcpStatusView(t, entry)
  const where = mcpWhere(t, entry)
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
          </span>
          {status !== null && (
            <McpStatus view={status} className={css.status} testId="wl-mcp-state" />
          )}
        </span>
      </button>
      {where !== null && (
        <span className={css.where} data-wl-tip={where.tip}>
          {where.text}
        </span>
      )}
    </li>
  )
}
