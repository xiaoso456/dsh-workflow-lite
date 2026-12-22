/**
 * dsh-workflow-lite — 「从本机选」：带搜索的下拉，点一个就按它填好一条加进清单，菜单留着接着挑。
 *
 * 只是快速填：版本取存下的最新一版，地址是导出的包的文件名；不打包、不导出。
 * 已经在清单里的、没存过版本的灰着。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/LocalPicker
 */

import { useRef } from 'react'
import type { WorkflowEntry } from '../../../../../shared/types.ts'
import type { T } from '../../../../i18n.ts'
import { type DraftEntry, localEntry } from '../../../../model/sourceDraft.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../../rpc.ts'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import { SelectMenu } from '../../../kit/SelectMenu.tsx'
import ui from '../../../kit/ui.module.css'
import { FLOAT_EXIT_MS, useFloat } from '../../../kit/useFloat.tsx'
import css from './made.module.css'

const MENU_W = 268
const LIST_MAX = 232

export function LocalPicker(props: {
  t: T
  rpc: WorkflowLiteRpc
  workflows: readonly WorkflowEntry[]
  /** 清单里已经有的。 */
  entries: readonly { id: string; name: string }[]
  className: string | undefined
  onAdd(entry: DraftEntry): Promise<unknown>
  onError(text: string): void
}): React.JSX.Element {
  const { t, rpc } = props
  const menu = useFloat<HTMLButtonElement>({
    openMs: 0,
    closeMs: 0,
    width: MENU_W,
    align: 'end',
    exitMs: FLOAT_EXIT_MS,
    initialFocus: 'input',
  })
  const open = menu.state !== 'off'
  /** 正在加的那个：连点两下不加两条。 */
  const reading = useRef<string | null>(null)

  const listed = (workflow: WorkflowEntry): boolean =>
    props.entries.some((entry) => entry.id === workflow.workflowId || entry.name === workflow.name)

  const pick = async (name: string): Promise<void> => {
    const workflow = props.workflows.find((item) => item.name === name)
    if (workflow === undefined || reading.current === name) return
    reading.current = name
    try {
      const { versions } = await rpc.call('graph/versions', { name })
      const version = Math.max(...versions.map((item) => item.n))
      if (!Number.isFinite(version)) return
      await props.onAdd(
        localEntry({ id: workflow.workflowId, name, version, tags: workflow.tags ?? [] }),
      )
    } catch (caught) {
      props.onError(errorMessage(caught))
    } finally {
      reading.current = null
    }
  }

  return (
    <>
      <button
        ref={menu.anchorRef}
        type="button"
        className={props.className}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="wl-mk-local"
        onClick={() => menu.setState(open ? 'off' : 'pinned')}
        onKeyDown={menu.onKeyDown}
      >
        <Icon name="hub" size={14} />
        {t('mk.fromLocal')}
      </button>
      {menu.render({
        className: cx(ui.confirmPop, css.picker),
        role: 'dialog',
        label: t('mk.fromLocal'),
        testId: 'wl-mk-local-menu',
        children: (
          <SelectMenu<string>
            open={open}
            label={t('mk.fromLocal')}
            options={props.workflows.map((workflow) => {
              const has = listed(workflow)
              const count = workflow.versions ?? 0
              return {
                value: workflow.name,
                label: workflow.name,
                disabled: has || count === 0,
                meta: has
                  ? t('mk.localHas')
                  : count === 0
                    ? t('mk.localNoVersion')
                    : t('pack.versionCount').replace('{n}', String(count)),
              }
            })}
            searchable
            t={t}
            testId="wl-mk-local-item"
            listMax={LIST_MAX}
            placeholder={t('mk.localSearch')}
            emptyText={t('mk.localNone')}
            onPick={(name) => void pick(name)}
          />
        ),
      })}
    </>
  )
}
