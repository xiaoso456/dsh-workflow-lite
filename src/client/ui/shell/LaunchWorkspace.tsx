/**
 * dsh-workflow-lite — 侧边栏页面「执行」选择最上面的「工作区」：选一个最近有动静的工作区，或在主机上另选一个文件夹。
 *
 * 选「其他文件夹…」时由外面收起「执行」的选择、打开 `WorkspaceFolderPicker`（两层不同时开着），选好再展开回来。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/shell/LaunchWorkspace
 */

import type { HostAccess } from '../../app/host.ts'
import type { RunWorkspace } from '../../app/runWorkspace.ts'
import { sameDir } from '../../app/sessions.ts'
import type { T } from '../../i18n.ts'
import { folderName } from '../../model/hostPath.ts'
import { shortTime } from '../../model/time.ts'
import { Select, type SelectOption } from '../kit/Select.tsx'
import { HostPicker } from '../resources/HostPicker.tsx'
import css from './launchWorkspace.module.css'

/** 「其他文件夹…」那一项的值（路径不会以冒号开头）。 */
const OTHER = ':pick'

export function WorkspaceRow(props: {
  t: T
  workspace: RunWorkspace
  /** 选了「其他文件夹…」。 */
  onOther(): void
}): React.JSX.Element {
  const { t, workspace } = props
  return (
    <div className={css.row}>
      <span className={css.label}>{t('launch.workspace')}</span>
      <Select<string>
        t={t}
        search
        className={css.select}
        label={t('launch.workspace')}
        value={workspace.cwd ?? ''}
        placeholder={t('launch.workspaceNone')}
        options={workspaceOptions(t, workspace)}
        testId="wl-run-workspace"
        onChange={(value) => {
          if (value === OTHER) props.onOther()
          else workspace.choose(value)
        }}
      />
    </div>
  )
}

/** 在主机上另选一个文件夹当工作区（从现在选的那个开始翻）。 */
export function WorkspaceFolderPicker(props: {
  t: T
  host: HostAccess
  workspace: RunWorkspace
  /** 选好了（已经记下）。 */
  onPicked(): void
  onClose(): void
}): React.JSX.Element {
  const { workspace } = props
  return (
    <HostPicker
      t={props.t}
      host={props.host}
      mode="folder"
      single
      {...(workspace.cwd === undefined ? {} : { start: workspace.cwd })}
      onPick={(paths) => {
        const path = paths[0]
        if (path === undefined) {
          props.onClose()
          return
        }
        workspace.choose(path)
        props.onPicked()
      }}
      onClose={props.onClose}
    />
  )
}

/** 下拉的项：最近有动静的工作区（名字 + 路径 + 时间）；另选过的文件夹不在其中时排最前；末尾是「其他文件夹…」。 */
function workspaceOptions(t: T, workspace: RunWorkspace): SelectOption<string>[] {
  const value = workspace.cwd
  // 记着的路径和会话里的写法（大小写、斜杠）可能不一样：认作同一个文件夹时用记着的那个写法，选中项才对得上。
  const options: SelectOption<string>[] = workspace.choices.map((choice) => ({
    value: value !== undefined && sameDir(choice.path, value) ? value : choice.path,
    label: choice.name,
    desc: choice.path,
    meta: shortTime(choice.updatedAt),
  }))
  if (value !== undefined && !options.some((option) => option.value === value)) {
    options.unshift({ value, label: folderName(value), desc: value })
  }
  options.push({ value: OTHER, label: t('launch.workspaceOther') })
  return options
}
