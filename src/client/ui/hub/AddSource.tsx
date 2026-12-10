/**
 * dsh-workflow-lite — 「发现」页右栏：添加来源。和导入同一套入口（{@link ImportEntry}），只收链接。
 *
 * 粘贴源清单或仓库地址，回车、点「添加」或在空框里 Ctrl+V 粘进来就读；读的时候下面一步转圈，
 * 读不到在长条下面说原因；还没读时虚线框里列出能加的两种地址。加好了交给外面选中它。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/AddSource
 */

import { useState } from 'react'
import type { SourceView } from '../../../shared/wire/remote.ts'
import type { T } from '../../i18n.ts'
import { linkHint } from '../../model/incoming.ts'
import { hostOf } from '../../model/sources.ts'
import { errorMessage } from '../../rpc.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import ui from '../kit/ui.module.css'
import { Presence } from '../motion/exits.tsx'
import hub from './hub.module.css'
import { EntryHead, ImportEntry, ReadableKinds, ReadSteps } from './ImportEntry.tsx'
import entryCss from './importEntry.module.css'
import { Callout } from './PackRow.tsx'
import pack from './pack.module.css'

export function AddSource(props: {
  t: T
  add(url: string): Promise<SourceView>
  /** 「返回」：一个来源都没有时没有（这一栏就是这一页的全部）。 */
  onBack: (() => void) | null
  onAdded(source: SourceView): void
}): React.JSX.Element {
  const { t } = props
  const [text, setText] = useState('')
  const [reading, setReading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async (url: string): Promise<void> => {
    const link = url.trim()
    if (link === '') return
    if (linkHint(link) === 'invalid') {
      setError(t('imp.notLink'))
      return
    }
    setReading(link)
    setError(null)
    try {
      const added = await props.add(link)
      setText('')
      props.onAdded(added)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setReading(null)
    }
  }

  return (
    <div
      className={cx(hub.wfDetail, hub.paneIn, pack.page, entryCss.page)}
      data-testid="wl-disc-add-pane"
    >
      <EntryHead icon="library" color="teal" title={t('disc.addSource')} sub={t('disc.addSub')}>
        {props.onBack !== null && (
          <button
            type="button"
            className={cx(ui.btn, ui.small)}
            disabled={reading !== null}
            data-testid="wl-disc-add-back"
            onClick={props.onBack}
          >
            <Icon name="chevronLeft" size={14} />
            {t('disc.addBack')}
          </button>
        )}
      </EntryHead>
      <ImportEntry
        t={t}
        text={text}
        file={null}
        busy={reading !== null}
        files={false}
        placeholder={t('disc.addPlaceholder')}
        action={t('disc.add')}
        hint={t('disc.pasteHint')}
        testId="wl-disc-add"
        onText={(next) => {
          setText(next)
          setError(null)
        }}
        onRead={() => void submit(text)}
        onIncoming={(incoming) => {
          if ('link' in incoming) void submit(incoming.link)
        }}
        onClear={() => setText('')}
      />
      <Presence show={error !== null}>
        {error !== null && (
          <Callout tone="error" testId="wl-disc-add-error">
            {error}
          </Callout>
        )}
      </Presence>
      {reading !== null ? (
        <ReadSteps
          steps={[{ key: 'read', label: t('disc.adding'), detail: hostOf(reading), done: false }]}
        />
      ) : (
        <ReadableKinds
          t={t}
          title={t('disc.canAdd')}
          kinds={['index', 'repo']}
          over={false}
          testId="wl-disc-kinds"
        />
      )}
    </div>
  )
}
