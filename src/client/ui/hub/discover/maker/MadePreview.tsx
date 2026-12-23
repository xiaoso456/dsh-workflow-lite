/**
 * dsh-workflow-lite — 自己做的来源标题栏上的「预览」：看 `wflite.json` 全文，能复制。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/MadePreview
 */

import { useMemo, useState } from 'react'
import { SOURCE_FILE, sourceText } from '../../../../../shared/source.ts'
import type { SourceView } from '../../../../../shared/wire/remote.ts'
import type { T } from '../../../../i18n.ts'
import { indexOf } from '../../../../model/sourceDraft.ts'
import { DocViewer } from '../../../files/DocViewer.tsx'
import { cx } from '../../../kit/cx.ts'
import { Icon } from '../../../kit/Icon.tsx'
import overlay from '../../../kit/overlay.module.css'
import ui from '../../../kit/ui.module.css'

export function MadePreview(props: { t: T; source: SourceView }): React.JSX.Element {
  const { t, source } = props
  const [open, setOpen] = useState(false)
  const text = useMemo(() => (open ? sourceText(indexOf(source)) : ''), [open, source])
  return (
    <>
      <button
        type="button"
        className={cx(ui.btn, ui.small, ui.fade)}
        data-testid="wl-mk-preview"
        onClick={() => setOpen(true)}
      >
        <Icon name="eye" size={14} />
        {t('mk.preview')}
      </button>
      {open && (
        <DocViewer
          t={t}
          name={SOURCE_FILE}
          badge={
            <span className={overlay.sheetIcon}>
              <Icon name="file" size={16} />
            </span>
          }
          meta={t('src.entries').replace('{n}', String(source.entries.length))}
          body={{ kind: 'text', text, format: 'plain' }}
          copyPath={text}
          copyLabel={t('mk.copy')}
          openPath={null}
          desktop={undefined}
          testId="wl-mk-doc"
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
